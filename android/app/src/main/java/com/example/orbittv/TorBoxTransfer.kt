package com.example.orbittv

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection

internal class TorBoxTransfer(
    private val providers: DirectProviders,
    private val scope: RequestScope,
    private val ref: TorBoxRef,
    verifyFile: Boolean = true,
    status: (String) -> Unit = {},
) {
    private var address = run {
        scope.playbackTrace?.stage("Resolving file · ${ref.group.path} item=${ref.download} file=${ref.file}")
        status("Resolving the TorBox file link…")
        providers.source(ref, verify = verifyFile)
    }
    private var previousSize: Long? = null
    private var previousTag: String? = null

    val size: Long = run {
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

    fun read(offset: Long, length: Int, buffer: ByteArray): Int {
        if (offset >= size) return 0
        val count = minOf(length.toLong(), size - offset).toInt()
        if (count <= 0) return 0
        return request(offset, offset + count - 1) { input, _ ->
            if (input.readNBytes(buffer, 0, count) != count) throw IOException("Incomplete range")
            count
        }
    }

    fun copyFrom(offset: Long, copy: (InputStream) -> Unit) {
        if (offset < size) request(offset, size - 1) { input, _ -> copy(input) }
    }

    private class Expired : IOException()

    private fun <T> request(offset: Long, end: Long, read: (InputStream, ByteWindow) -> T): T {
        // A failed whole download transfer resumes from its on-disk checkpoint, never from the
        // original offset in this method. Only retry an expired address before handing out a body.
        try {
            return fetch(offset, end, read)
        } catch (_: Expired) {
            scope.check()
            address = providers.source(ref, verify = false)
            try {
                return fetch(offset, end, read)
            } catch (_: Expired) {
                throw ProviderFailure("TorBox could not renew access to this file.")
            }
        }
    }

    private fun <T> fetch(offset: Long, end: Long, read: (InputStream, ByteWindow) -> T): T {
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
                validateStatus(code)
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
            401, 403, 404, 410 -> Expired()
            429 -> ProviderFailure("TorBox rate limit reached. Try again later.", true)
            in 500..599 -> ProviderFailure("TorBox file storage is temporarily unavailable.", true)
            200 -> ProviderFailure("This TorBox source does not support byte-range playback or downloads.")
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
