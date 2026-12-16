package com.example.orbittv

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection

internal interface TorBoxMediaSource {
    val timeout: Int
    fun source(ref: TorBoxRef, verify: Boolean, requestScope: RequestScope): CdnAddress
    fun validateRedirect(value: String, original: CdnAddress): CdnAddress
}

internal class TorBoxTransfer(
    private val providers: TorBoxMediaSource,
    private var scope: RequestScope,
    private val ref: TorBoxRef,
    verifyFile: Boolean = true,
    status: (String) -> Unit = {},
    prepared: TorBoxTransfer? = null,
) {
    private var address: CdnAddress = prepared?.address ?: run {
        scope.playbackTrace?.stage("Resolving file · ${ref.group.path} item=${ref.download} file=${ref.file}")
        status("Resolving the TorBox file link…")
        providers.source(ref, verifyFile, scope)
    }
    private var previousSize: Long? = prepared?.size
    private var previousTag: String? = prepared?.validator

    val size: Long = prepared?.size ?: run {
        status("Validating the TorBox media response…")
        request(0, 511) { input, window ->
            val expected = (window.last + 1).toInt()
            val prefix = input.readNBytes(expected)
            if (prefix.size != expected || !isTorBoxMediaPrefix(prefix)) {
                scope.playbackTrace?.stage("Media prefix rejected")
                throw ProviderFailure("TorBox returned an invalid media response for this file.")
            }
            scope.playbackTrace?.stage("Media prefix verified · byte ranges supported")
            window.total
        }
    }

    // Each descriptor owns its mutable link, validator and retry state. Reuse the validated probe.
    fun playbackReader(cacheBlocks: Int): TorBoxReadAhead {
        val stream = TorBoxTransfer(providers, scope, ref, prepared = this)
        return TorBoxReadAhead(size, scope, cacheBlocks, stream::readRange)
    }

    private var rangeLimit = TorBoxReadAhead.RANGE

    private fun readRange(child: RequestScope, offset: Long, length: Int, emit: (ByteArray) -> Unit) {
        scope = child
        val count = minOf(rangeLimit, length)
        val large = count > 512 * 1024
        try {
            request(offset, offset + count - 1, coalescing = large) { input, _ ->
                streamChunks(input, count, emit)
            }
        } catch (_: LargerRangeRejected) {
            // Only a 416 with the original size and strong ETag permits this fallback.
            child.check()
            rangeLimit = 512 * 1024
            readOriginalRange(offset, emit)
        }
    }

    private fun readOriginalRange(offset: Long, emit: (ByteArray) -> Unit) {
        try {
            fetch(offset, offset + rangeLimit - 1, coalescing = false) { input, _ ->
                streamChunks(input, rangeLimit, emit)
            }
        } catch (failure: IOException) {
            scope.check()
            val problem = when (failure) {
                is ProviderFailure -> failure
                is Expired -> if (failure.status == 401 || failure.status == 403) {
                    ProviderFailure("TorBox media storage denied access to the original range.", problem = ProviderProblem.ACCESS)
                } else {
                    ProviderFailure("The original range is unavailable in TorBox media storage.", problem = ProviderProblem.FILE)
                }
                else -> providerNetworkError("TorBox media storage", failure)
            }
            throw ProviderFailure(problem.message.orEmpty(), problem = problem.problem)
        }
    }

    private fun streamChunks(input: InputStream, count: Int, emit: (ByteArray) -> Unit) {
        var remaining = count
        while (remaining > 0) {
            scope.check()
            val bytes = ByteArray(minOf(remaining, TorBoxReadAhead.CHUNK))
            if (input.readNBytes(bytes, 0, bytes.size) != bytes.size) throw IOException("Incomplete TorBox range")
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

    private fun <T> request(offset: Long, end: Long, coalescing: Boolean = false, read: (InputStream, ByteWindow) -> T): T {
        // A failed whole download transfer resumes from its on-disk checkpoint, never from the
        // original offset in this method. Only retry an expired address before handing out a body.
        try {
            return fetch(offset, end, coalescing, read)
        } catch (_: Expired) {
            scope.check()
            address = providers.source(ref, false, scope)
            try {
                return fetch(offset, end, coalescing, read)
            } catch (_: Expired) {
                throw ProviderFailure("TorBox could not renew access to this file.")
            }
        }
    }

    private fun <T> fetch(offset: Long, end: Long, coalescing: Boolean = false, read: (InputStream, ByteWindow) -> T): T {
        var target = address
        repeat(4) {
            var redirect: CdnAddress? = null
            val result = scope.open(target.uri, providers.timeout) { connection ->
                connection.setRequestProperty("Range", "bytes=$offset-$end")
                previousTag?.let { connection.setRequestProperty("If-Range", it) }
                val code = connection.responseCode
                if (offset == 0L && end == 511L) {
                    val safeType = connection.contentType.orEmpty().substringBefore(';')
                        .takeIf { it.matches(Regex("[a-zA-Z0-9.+_-]{1,40}/[a-zA-Z0-9.+_-]{1,50}")) }
                    scope.playbackTrace?.stage("Media probe HTTP $code · type=${safeType ?: "unknown"} · redirects=$it")
                }
                if (code in setOf(301, 302, 303, 307, 308)) {
                    redirect = providers.validateRedirect(connection.getHeaderField("Location").orEmpty(), target)
                    return@open null
                }
                if (coalescing && code == 416 && previousTag != null &&
                    connection.getHeaderField("ETag") == previousTag &&
                    connection.getHeaderField("Content-Range") == "bytes */$previousSize") throw LargerRangeRejected()
                validateStatus(code)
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
                connection.inputStream.use { read(it, window) }
            }
            if (redirect == null) return checkNotNull(result)
            target = checkNotNull(redirect)
        }
        throw ProviderFailure("The TorBox download link redirected too many times.")
    }

    private fun validateStatus(code: Int) {
        if (code == HttpURLConnection.HTTP_PARTIAL) return
        throw when (code) {
            401, 403, 404, 410 -> Expired(code)
            429 -> ProviderFailure("TorBox rate limit reached. Try again later.", true)
            in 500..599 -> ProviderFailure("TorBox file storage is temporarily unavailable.", true)
            200 -> ProviderFailure("This TorBox source does not support byte-range playback or downloads.", problem = ProviderProblem.INCOMPATIBLE)
            416 -> ProviderFailure("TorBox media storage rejected the file's byte range.", problem = ProviderProblem.FILE)
            else -> ProviderFailure("TorBox could not open this file.")
        }
    }

    // A known strong validator protects resumable downloads against changes at the same path.
    val validator get() = previousTag
}

/** Detect JSON, HTML, XML and playlists even when a server labels them as binary. */
internal fun isTorBoxMediaPrefix(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val start = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart()
    return !start.startsWith('{') && !start.startsWith('[') && !start.startsWith('<') &&
        !start.startsWith("#EXTM3U", ignoreCase = true)
}
