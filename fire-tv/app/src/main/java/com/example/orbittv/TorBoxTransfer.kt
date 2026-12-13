package com.example.orbittv

import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.util.concurrent.CancellationException

internal class TorBoxTransfer(
    private val providers: DirectProviders,
    private val scope: RequestScope,
    private val ref: TorBoxRef,
    verifyFile: Boolean = true,
    status: (String) -> Unit = {},
    private val fireTvMetrics: FireTvRangeMetrics? = null,
) {
    private var linkReceivedAt = 0L
    private var phase = ProbePhase.OPEN
    private val playbackRanges = fireTvMetrics?.let { PlaybackRanges() }
    private var address = run {
        scope.playbackTrace?.stage(if (fireTvMetrics != null) "Resolving exact TorBox file"
            else "Resolving file · ${ref.group.path} item=${ref.download} file=${ref.file}")
        status("Resolving the TorBox file link…")
        resolveLink(verifyFile)
    }
    private var previousSize: Long? = null
    private var previousTag: String? = null

    val size: Long = run {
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
                    throw ProviderFailure("TorBox returned an invalid media response for this file.")
                }
                if (probe != null) scope.check()
                scope.playbackTrace?.stage("Media prefix verified · byte ranges supported")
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

    private fun resolveLink(verify: Boolean): CdnAddress = providers.source(ref, verify).also {
        if (fireTvMetrics != null) linkReceivedAt = System.nanoTime()
    }

    fun read(offset: Long, length: Int, buffer: ByteArray): Int {
        if (offset >= size) return 0
        val count = minOf(length.toLong(), size - offset).toInt()
        if (count <= 0) return 0
        val state = playbackRanges
        if (state == null) {
            receiveRange(offset, count, buffer)
            return count
        }

        require(buffer.size >= count)
        val started = System.nanoTime()
        fireTvMetrics?.startRead(count)
        var verified = 0
        try {
            scope.check()
            receivePlaybackRange(state, offset, count, buffer)
            verified = count
            return verified
        } catch (failure: IOException) {
            state.resetSequence()
            scope.playbackTrace?.stage("Media range read failed · ${phase.label} · ${failure.javaClass.simpleName}")
            throw failure
        } catch (cancel: CancellationException) {
            state.resetSequence()
            throw cancel
        } finally {
            fireTvMetrics?.finishRead(verified, System.nanoTime() - started)
        }
    }

    /** The descriptor is released. Keep the locator usable for a later open of the same stream. */
    fun clearReadAhead() {
        playbackRanges?.resetSequence()
        playbackRanges?.window = null
    }

    private fun receivePlaybackRange(state: PlaybackRanges, offset: Long, count: Int, buffer: ByteArray) {
        if (offset != state.nextOffset) state.resetSequence()
        val window = state.window
        if (window != null && offset >= state.windowStart && offset + count <= state.windowEnd) {
            val index = (offset - state.windowStart).toInt()
            window.copyInto(buffer, startIndex = index, endIndex = index + count)
            fireTvMetrics?.recordLookAheadRead(count)
        } else {
            state.windowEnd = 0L
            val target = minOf(PLAYBACK_WINDOW_BYTES.toLong(), size - offset).toInt()
            if (state.coalescingEnabled && state.adjacentBlocks >= 2 && count == PLAYBACK_BLOCK_BYTES && target > count) {
                val lookAhead = window ?: ByteArray(PLAYBACK_WINDOW_BYTES).also { state.window = it }
                try {
                    receiveRange(offset, target, lookAhead, coalescing = true)
                    scope.check()
                    lookAhead.copyInto(buffer, endIndex = count)
                    state.windowStart = offset
                    state.windowEnd = offset + target
                    fireTvMetrics?.recordVerifiedNetworkRead(target)
                } catch (_: LargerRangeRejected) {
                    receiveOriginalRange(offset, count, buffer)
                    scope.check()
                    state.coalescingEnabled = false
                    state.window = null
                    fireTvMetrics?.recordVerifiedNetworkRead(count)
                    scope.playbackTrace?.stage("Media range · verified original size after the larger request was rejected")
                }
            } else {
                receiveRange(offset, count, buffer)
                scope.check()
                fireTvMetrics?.recordVerifiedNetworkRead(count)
            }
        }
        state.nextOffset = offset + count
        state.adjacentBlocks = if (count == PLAYBACK_BLOCK_BYTES) minOf(2, state.adjacentBlocks + 1) else 0
    }

    private fun receiveRange(offset: Long, count: Int, buffer: ByteArray, coalescing: Boolean = false) {
        request(offset, offset + count - 1, coalescing = coalescing) { input, _ ->
            if (input.readUpTo(buffer, 0, count) != count) throw IOException("Incomplete range")
        }
    }

    private fun receiveOriginalRange(offset: Long, count: Int, buffer: ByteArray) {
        try {
            fetch(offset, offset + count - 1, probe = null, coalescing = false) { input, _ ->
                if (input.readUpTo(buffer, 0, count) != count) throw IOException("Incomplete range")
            }
        } catch (failure: IOException) {
            scope.check()
            scope.playbackTrace?.stage("Media original range failed · ${phase.label} · ${failure.javaClass.simpleName}")
            val problem = when (failure) {
                is ProviderFailure -> failure
                is Expired -> if (failure.status == 401 || failure.status == 403) {
                    ProviderFailure("TorBox media storage denied access to the original range.", problem = ProviderProblem.ACCESS)
                } else {
                    ProviderFailure("The original range is unavailable in TorBox media storage.", problem = ProviderProblem.FILE)
                }
                else -> providerNetworkError("TorBox media storage", failure)
            }
            // This size fallback is the only attempt at the original range for this read.
            throw ProviderFailure(problem.message.orEmpty(), problem = problem.problem)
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
                (probe != null || playbackRanges?.canRenew() == true)
            if (expired == null && !connectionFailed) throw failure
            scope.check()
            phase = ProbePhase.RENEW
            playbackRanges?.lastLinkRenewal = System.nanoTime()
            if (probe == null && connectionFailed) {
                scope.playbackTrace?.stage("Media range link renewal · ConnectException before headers")
            }
            probe?.renewing(expired?.status)
            address = resolveLink(verify = false)
            try {
                return fetch(offset, end, probe, coalescing, read)
            } catch (renewed: Expired) {
                if (probe == null) throw ProviderFailure("TorBox could not renew access to this file.")
                if (renewed.status == 401 || renewed.status == 403) {
                    throw ProviderFailure("TorBox media storage denied access after renewing the file link.",
                        problem = ProviderProblem.ACCESS)
                }
                throw ProviderFailure("The file is unavailable in TorBox media storage after renewing its link.",
                    problem = ProviderProblem.FILE)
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
                    validateStatus(code)
                    val window = validatedRange(connection, offset, end)
                    phase = ProbePhase.BODY
                    if (timing == null) connection.inputStream.use { read(it, window) }
                    else {
                        timing.readBody(connection) { read(it, window) }
                    }
                }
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
            throw ProviderFailure("TorBox returned an invalid byte range. This file cannot be read safely.")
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
        val contentLength = connection.getHeaderField("Content-Length")?.toLongOrNull()
        if (contentLength != null && contentLength != window.last - window.first + 1) {
            throw ProviderFailure("TorBox returned an incomplete byte range.")
        }
        previousSize = window.total
        previousTag = tag
        return window
    }

    private fun validateStatus(code: Int) {
        if (code == HttpURLConnection.HTTP_PARTIAL) return
        throw when (code) {
            401, 403, 404, 410 -> Expired(code)
            429 -> ProviderFailure("TorBox rate limit reached. Try again later.", true)
            in 500..599 -> ProviderFailure("TorBox file storage is temporarily unavailable.", true)
            200 -> ProviderFailure("This TorBox source does not support byte-range playback or downloads.",
                problem = if (fireTvMetrics != null) ProviderProblem.INCOMPATIBLE else ProviderProblem.SERVER)
            416 -> if (fireTvMetrics != null) ProviderFailure("TorBox media storage rejected the file's byte range.",
                problem = ProviderProblem.FILE) else ProviderFailure("TorBox could not open this file.")
            else -> ProviderFailure("TorBox could not open this file.")
        }
    }

    // A known strong validator protects resumable downloads against changes at the same path.
    val validator get() = previousTag

    private enum class ProbePhase(val label: String) {
        OPEN("opening connection"), HEADERS("waiting for headers"), VALIDATE("validating headers"),
        BODY("reading body"), RENEW("renewing link"),
    }

    private class PlaybackRanges {
        var nextOffset = -1L
        var adjacentBlocks = 0
        var window: ByteArray? = null
        var windowStart = 0L
        var windowEnd = 0L
        var coalescingEnabled = true
        var lastLinkRenewal: Long? = null

        fun canRenew() = lastLinkRenewal?.let { System.nanoTime() - it >= CONNECT_RENEWAL_COOLDOWN_NS } ?: true

        fun resetSequence() {
            nextOffset = -1L
            adjacentBlocks = 0
            windowEnd = 0L
        }
    }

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
        const val PLAYBACK_BLOCK_BYTES = 512 * 1024
        const val PLAYBACK_WINDOW_BYTES = 4 * PLAYBACK_BLOCK_BYTES
        const val CONNECT_RENEWAL_COOLDOWN_NS = 60_000_000_000L
    }
}

/** Detect JSON, HTML, XML and playlists even when a server labels them as binary. */
internal fun isTorBoxMediaPrefix(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val start = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart()
    return !start.startsWith('{') && !start.startsWith('[') && !start.startsWith('<') &&
        !start.startsWith("#EXTM3U", ignoreCase = true)
}
