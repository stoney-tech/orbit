package com.example.orbittv

import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.util.concurrent.CancellationException

internal interface TorBoxMediaSource {
    val timeout: Int
    fun source(ref: TorBoxRef, requestScope: RequestScope): CdnAddress
    fun validateRedirect(value: String, original: CdnAddress): CdnAddress
}

internal class TorBoxTransfer(
    private val providers: TorBoxMediaSource,
    private var scope: RequestScope,
    private val ref: TorBoxRef,
    status: (String) -> Unit = {},
    private val fireTvMetrics: FireTvRangeMetrics? = null,
    prepared: TorBoxTransfer? = null,
) {
    private var linkReceivedAt = 0L
    private var phase = ProbePhase.OPEN
    private var lastLinkRenewal: Long? = null
    private var address: CdnAddress = prepared?.address ?: run {
        scope.playbackTrace?.stage("Resolving exact TorBox file")
        status("Resolving the TorBox file link…")
        resolveLink()
    }
    private var previousSize: Long? = prepared?.size
    private var previousTag: String? = prepared?.validator

    val size: Long = prepared?.size ?: run {
        status("Validating the TorBox media response…")
        verifyPrefix()
    }

    private fun verifyPrefix(): Long {
        val probe = fireTvMetrics?.let { MediaProbe(scope.playbackTrace) }
        try {
            return request(0, 511, probe) { input, window ->
                val expected = (window.last + 1).toInt()
                val prefix = if (probe == null) input.readUpTo(expected) else {
                    val bytes = ByteArray(expected)
                    val first = input.read()
                    if (first == -1) byteArrayOf() else {
                        bytes[0] = first.toByte()
                        val count = 1 + input.readUpTo(bytes, 1, expected - 1)
                        if (count == expected) bytes else bytes.copyOf(count)
                    }
                }
                if (prefix.size != expected || !isTorBoxMediaPrefix(prefix)) {
                    scope.playbackTrace?.stage("Media prefix rejected")
                    throw ProviderFailure("TorBox returned an invalid media response for this file.",
                        problem = ProviderProblem.INCOMPATIBLE)
                }
                if (probe != null) scope.check()
                scope.playbackTrace?.stage(torBoxPrefixDetail)
                window.total
            }
        } catch (cancel: CancellationException) {
            probe?.failed(phase, "canceled")
            throw cancel
        } catch (failure: IOException) {
            if (probe == null) throw failure
            val problem = try {
                scope.check()
                failure as? ProviderFailure ?: if (failure is SocketTimeoutException && phase == ProbePhase.BODY) {
                    ProviderFailure("TorBox media storage timed out while reading the file.", true, ProviderProblem.TIMEOUT)
                } else providerNetworkError("TorBox media storage", failure)
            } catch (cancel: CancellationException) {
                probe.failed(phase, "canceled")
                throw cancel
            } catch (deadline: ProviderFailure) {
                deadline
            }
            probe.failed(phase, "${problem.problem} · ${failure.javaClass.simpleName}")
            throw problem
        }
    }

    private fun resolveLink(): CdnAddress = providers.source(ref, scope).also {
        if (fireTvMetrics != null) linkReceivedAt = System.nanoTime()
    }

    // Each descriptor owns its mutable link, validator and retry state. Reuse the validated probe.
    fun playbackReader(cacheBlocks: Int): TorBoxReadAhead {
        val stream = TorBoxTransfer(providers, scope, ref, prepared = this, fireTvMetrics = fireTvMetrics)
        return TorBoxReadAhead(size, scope, cacheBlocks, fireTvMetrics, stream::readRange)
    }

    private var rangeLimit = TorBoxReadAhead.RANGE

    private fun readRange(child: RequestScope, offset: Long, length: Int, emit: (ByteArray) -> Unit) {
        scope = child
        val count = minOf(rangeLimit, length)
        val large = count > 512 * 1024
        val started = System.nanoTime()
        var verified = 0
        fireTvMetrics?.startRead(count)
        try {
            request(offset, offset + count - 1, coalescing = large) { input, _ ->
                streamChunks(input, count, emit)
                verified = count
            }
        } catch (_: LargerRangeRejected) {
            // Only a 416 with the original size and strong ETag permits this fallback.
            child.check()
            rangeLimit = 512 * 1024
            readOriginalRange(offset, emit)
            verified = rangeLimit
        } finally {
            if (verified > 0) fireTvMetrics?.recordVerifiedNetworkRead(verified)
            fireTvMetrics?.finishRead(verified, System.nanoTime() - started)
        }
    }

    private fun readOriginalRange(offset: Long, emit: (ByteArray) -> Unit) {
        try {
            fetch(offset, offset + rangeLimit - 1, probe = null, coalescing = false) { input, _ ->
                streamChunks(input, rangeLimit, emit)
            }
        } catch (failure: IOException) {
            scope.check()
            val problem = when (failure) {
                is ProviderFailure -> failure
                is Expired -> if (failure.status == 401 || failure.status == 403) {
                    ProviderFailure("TorBox media storage denied access to the original range.", problem = ProviderProblem.MEDIA_DENIED)
                } else {
                    ProviderFailure("The original range is unavailable in TorBox media storage.", problem = ProviderProblem.MEDIA_UNAVAILABLE)
                }
                else -> providerNetworkError("TorBox media storage", failure)
            }
            throw ProviderFailure(problem.message.orEmpty(), problem = problem.problem, retryAfterMs = problem.retryAfterMs)
        }
    }

    private fun streamChunks(input: InputStream, count: Int, emit: (ByteArray) -> Unit) {
        var remaining = count
        while (remaining > 0) {
            scope.check()
            val bytes = ByteArray(minOf(remaining, TorBoxReadAhead.CHUNK))
            if (input.readUpTo(bytes, 0, bytes.size) != bytes.size) throw IOException("Incomplete TorBox range")
            scope.check()
            emit(bytes)
            remaining -= bytes.size
        }
    }

    fun copyFrom(offset: Long, copy: (InputStream) -> Unit) {
        if (offset < size) request(offset, size - 1) { input, _ -> copy(input) }
    }

    private class Expired(val status: Int) : IOException()
    private class LargerRangeRejected : IOException()

    private fun <T> request(offset: Long, end: Long, probe: MediaProbe? = null, coalescing: Boolean = false,
                            read: (InputStream, ByteWindow) -> T): T {
        // A redirect chain and the one same-file renewal must both be bounded. Never renew after exposing a body.
        try {
            return fetch(offset, end, probe, coalescing, read)
        } catch (failure: IOException) {
            val expired = failure as? Expired
            val beforeHeaders = phase == ProbePhase.OPEN || phase == ProbePhase.HEADERS
            val connectionFailed = failure is ConnectException && beforeHeaders &&
                (probe != null || (fireTvMetrics != null && canRenew()))
            if (expired == null && !connectionFailed) throw failure
            scope.check()
            phase = ProbePhase.RENEW
            lastLinkRenewal = System.nanoTime()
            if (probe == null && connectionFailed) {
                scope.playbackTrace?.stage("Media range link renewal · ConnectException before headers")
            }
            probe?.renewing(expired?.status)
            address = resolveLink()
            try {
                return fetch(offset, end, probe, coalescing, read)
            } catch (renewed: Expired) {
                // A rejected URL can be expired, revoked or missing. The response alone cannot tell us which.
                if (renewed.status == 401 || renewed.status == 403) {
                    throw ProviderFailure("TorBox media storage denied access after renewing the file link.",
                        problem = ProviderProblem.MEDIA_DENIED)
                }
                throw ProviderFailure("The file is unavailable in TorBox media storage after renewing its link.",
                    problem = ProviderProblem.MEDIA_UNAVAILABLE)
            }
        }
    }

    private fun <T> fetch(offset: Long, end: Long, probe: MediaProbe?, coalescing: Boolean,
                          read: (InputStream, ByteWindow) -> T): T {
        var target = address
        repeat(4) { hop ->
            var redirect: CdnAddress? = null
            val timing = fireTvMetrics?.let(::RangeAttempt)
            phase = ProbePhase.OPEN
            probe?.starting(hop, (System.nanoTime() - linkReceivedAt) / 1_000_000, providers.timeout)
            val result = try {
                scope.open(target.uri, providers.timeout) { connection ->
                    connection.setRequestProperty("Range", "bytes=$offset-$end")
                    previousTag?.let { connection.setRequestProperty("If-Range", it) }
                    phase = ProbePhase.HEADERS
                    val code = connection.responseCode
                    phase = ProbePhase.VALIDATE
                    if (timing != null) {
                        val headersNanos = timing.elapsed()
                        timing.headersNanos = headersNanos
                        probe?.headers(connection, code, hop, headersNanos / 1_000_000)
                    } else if (offset == 0L && end == 511L) {
                        val safeType = connection.contentType.orEmpty().substringBefore(';')
                            .takeIf { it.matches(Regex("[a-zA-Z0-9.+_-]{1,40}/[a-zA-Z0-9.+_-]{1,50}")) }
                        scope.playbackTrace?.stage("Media probe HTTP $code · type=${safeType ?: "unknown"} · redirects=$hop")
                    }
                    if (code in setOf(301, 302, 303, 307, 308)) {
                        val next = providers.validateRedirect(connection.getHeaderField("Location").orEmpty(), target)
                        probe?.redirect(next.uri.host == target.uri.host)
                        redirect = next
                        return@open null
                    }
                    if (coalescing && code == 416 && unchangedUnsatisfiedRange(connection)) throw LargerRangeRejected()
                    validateStatus(code, connection)
                    val window = validatedRange(connection, offset, end)
                    phase = ProbePhase.BODY
                    if (timing == null) connection.inputStream.use { read(it, window) }
                    else {
                        timing.readBody(connection) { read(it, window) }
                    }
                }
            } catch (failure: javax.net.ssl.SSLException) {
                // Block TLS failures on every CDN request, including renewed links and descriptor reads.
                // Raw IOExceptions would otherwise enter the read-ahead worker's transient retry path.
                scope.check()
                throw providerNetworkError("TorBox media storage", failure)
            } finally {
                timing?.finish(probe)
            }
            if (redirect == null) return checkNotNull(result)
            target = checkNotNull(redirect)
        }
        throw ProviderFailure("The TorBox download link redirected too many times.")
    }

    private fun unchangedUnsatisfiedRange(connection: HttpURLConnection): Boolean {
        val tag = previousTag ?: return false
        val length = previousSize ?: return false
        return connection.getHeaderField("ETag") == tag &&
            connection.getHeaderField("Content-Range") == "bytes */$length"
    }

    private fun validatedRange(connection: HttpURLConnection, offset: Long, end: Long): ByteWindow {
        val window = ByteWindow.parse(connection.getHeaderField("Content-Range"))
        if (window == null || window.first != offset || window.last != minOf(end, window.total - 1) ||
            (previousSize != null && previousSize != window.total)) {
            throw ProviderFailure("TorBox returned an invalid byte range. This file cannot be read safely.", problem = ProviderProblem.INCOMPATIBLE)
        }
        val tag = connection.getHeaderField("ETag")?.takeIf { it.startsWith('"') && it.endsWith('"') }
        if (previousTag != null && tag != previousTag) {
            throw ProviderFailure("The TorBox file changed. Reopen it to get the current version.")
        }
        if (connection.contentEncoding?.equals("identity", true) == false) {
            throw ProviderFailure("TorBox returned an unsupported content encoding.")
        }
        val contentType = connection.contentType.orEmpty().substringBefore(';').trim().lowercase()
        if (contentType.startsWith("text/") || contentType.endsWith("/json") ||
            contentType.endsWith("+json") || contentType.endsWith("/xml") || contentType.endsWith("+xml")) {
            throw ProviderFailure("TorBox returned an error document instead of a media file.")
        }
        val contentLength = connection.getHeaderField("Content-Length")
        if (contentLength != null && contentLength.toLongOrNull() != window.last - window.first + 1) {
            throw ProviderFailure("TorBox returned an incomplete byte range.")
        }
        previousSize = window.total
        previousTag = tag
        return window
    }

    private fun validateStatus(code: Int, connection: HttpURLConnection) {
        if (code == HttpURLConnection.HTTP_PARTIAL) return
        throw when (code) {
            401, 403, 404, 410 -> Expired(code)
            429 -> ProviderFailure("TorBox rate limit reached. Try again later.", problem = ProviderProblem.RATE_LIMIT,
                retryAfterMs = retryAfterMillis(connection.getHeaderField("Retry-After")))
            in 500..599 -> {
                val delay = retryAfterMillis(connection.getHeaderField("Retry-After"))
                ProviderFailure("TorBox file storage is temporarily unavailable.", temporary = delay == null,
                    retryAfterMs = delay)
            }
            200 -> ProviderFailure("This TorBox source does not support byte-range playback or downloads.",
                problem = ProviderProblem.INCOMPATIBLE)
            416 -> ProviderFailure("TorBox media storage rejected the file's byte range.",
                problem = ProviderProblem.FILE)
            else -> ProviderFailure("TorBox could not open this file.")
        }
    }

    // A known strong validator protects resumable downloads against changes at the same path.
    val validator get() = previousTag

    private enum class ProbePhase(val label: String) {
        OPEN("opening connection"), HEADERS("waiting for headers"), VALIDATE("validating headers"),
        BODY("reading body"), RENEW("renewing link"),
    }

    private fun canRenew() = lastLinkRenewal?.let { System.nanoTime() - it >= CONNECT_RENEWAL_COOLDOWN_NS } ?: true

    private class MediaProbe(private val trace: PlaybackTrace?) {
        fun starting(hop: Int, linkAgeMs: Long, timeoutMs: Int) {
            trace?.stage("Media probe open · range=bytes=0-511 · redirects=$hop · link age=$linkAgeMs ms · socket timeout=$timeoutMs ms")
        }

        fun headers(connection: HttpURLConnection, code: Int, hop: Int, durationMs: Long) {
            if (trace == null) return
            val header = connection.getHeaderField("Content-Range")
            val window = ByteWindow.parse(header)
            val range = if (window != null) "${window.first}-${window.last}/${window.total}"
                else header?.takeIf { it.matches(Regex("bytes \\*/[0-9]{1,19}")) } ?: "unknown"
            val length = connection.getHeaderField("Content-Length")?.toLongOrNull()?.toString() ?: "unknown"
            val accepts = when (connection.getHeaderField("Accept-Ranges")?.trim()?.lowercase()) {
                "bytes" -> "bytes"
                "none" -> "none"
                null -> "unreported"
                else -> "other"
            }
            trace.stage("Media probe HTTP $code · redirects=$hop · headers=$durationMs ms · range=$range · length=$length · accepts=$accepts")
        }

        fun redirect(sameHost: Boolean) {
            trace?.stage(if (sameHost) "Media probe redirect · same host" else "Media probe redirect · trusted alternate host")
        }

        fun renewing(status: Int?) {
            trace?.stage(if (status == null) "Media probe link renewal · ConnectException before headers"
                else "Media probe link renewal · HTTP $status")
        }

        fun body(bytes: Long, firstByteMs: Long?, bodyMs: Long, totalMs: Long) {
            trace?.stage("Media probe transfer · $bytes bytes · first byte=${firstByteMs?.let { "$it ms" } ?: "unavailable"}" +
                " · body=$bodyMs ms · total=$totalMs ms")
        }

        fun failed(phase: ProbePhase, problem: String) = trace?.stage("Media probe failed · ${phase.label} · $problem")
    }

    private class RangeAttempt(private val metrics: FireTvRangeMetrics) {
        private val started = System.nanoTime()
        var headersNanos: Long? = null
        private var bodyNanos = 0L
        private var body: MeasuredBody? = null

        init { metrics.startHttp() }

        fun elapsed() = System.nanoTime() - started

        fun <T> readBody(connection: HttpURLConnection, read: (InputStream) -> T): T {
            val bodyStarted = System.nanoTime()
            try {
                return connection.inputStream.use { input ->
                    val measured = MeasuredBody(input).also { body = it }
                    read(measured)
                }
            } finally {
                bodyNanos = System.nanoTime() - bodyStarted
            }
        }

        fun finish(probe: MediaProbe?) {
            val elapsed = elapsed()
            val bytes = body?.bytes ?: 0L
            metrics.finishHttp(elapsed, headersNanos, bytes, bodyNanos)
            probe?.body(bytes, body?.firstByte?.let { (it - started) / 1_000_000 },
                bodyNanos / 1_000_000, elapsed / 1_000_000)
        }
    }

    private class MeasuredBody(input: InputStream) : FilterInputStream(input) {
        var bytes = 0L
            private set
        var firstByte: Long? = null
            private set

        override fun read() = super.read().also { if (it >= 0) received(1) }

        override fun read(buffer: ByteArray, offset: Int, length: Int) =
            super.read(buffer, offset, length).also { if (it > 0) received(it) }

        private fun received(count: Int) {
            if (bytes == 0L) firstByte = System.nanoTime()
            bytes += count
        }
    }

    private companion object {
        const val CONNECT_RENEWAL_COOLDOWN_NS = 60_000_000_000L
    }
}

internal fun retryAfterMillis(header: String?, now: Long = System.currentTimeMillis()): Long? {
    val value = header?.takeIf { it.length <= 128 }?.trim() ?: return null
    value.toLongOrNull()?.takeIf { it >= 0 }?.let { return it.coerceAtMost(Long.MAX_VALUE / 1_000) * 1_000 }
    return runCatching {
        val date = java.time.ZonedDateTime.parse(value, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME)
        (date.toInstant().toEpochMilli() - now).coerceAtLeast(0L)
    }.getOrNull()
}

/** Detect JSON, HTML, XML and playlists even when a server labels them as binary. */
internal fun isTorBoxMediaPrefix(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val start = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart()
    return !start.startsWith('{') && !start.startsWith('[') && !start.startsWith('<') &&
        !start.startsWith("#EXTM3U", ignoreCase = true)
}

internal const val torBoxPrefixDetail = "Media prefix accepted · byte ranges supported"
