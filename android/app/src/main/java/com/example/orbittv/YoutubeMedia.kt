package com.example.orbittv

import java.net.URI
import java.net.URLDecoder

internal val youtubeVideoId = Regex("[A-Za-z0-9_-]{11}")
private val youtubeListId = Regex("[A-Za-z0-9_-]{10,100}")
internal val youtubeAudioFormats = listOf("mp3", "m4a", "flac", "wav", "original")
internal val youtubeVideoHeights = listOf("360", "480", "720", "1080", "1440", "2160", "best")

internal fun youtubeTarget(value: String): String? {
    val raw = value.trim()
    if (raw.length !in 2..2048 || raw.any(Char::isISOControl)) return null
    if (!raw.contains("://")) return raw.takeIf { it.length <= 160 }?.let { "ytsearch10:$it" }
    val url = runCatching { URI(raw) }.getOrNull() ?: return null
    if (url.scheme != "https" || url.userInfo != null || url.port !in listOf(-1, 443)) return null
    val host = url.host?.lowercase() ?: return null
    if (host !in setOf("youtu.be", "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com")) return null
    fun query(name: String): String? = url.rawQuery?.split('&')?.firstOrNull {
        it.substringBefore('=') == name
    }?.let { runCatching { URLDecoder.decode(it.substringAfter('=', ""), Charsets.UTF_8.name()) }.getOrNull() }
    if (url.path == "/playlist" && host != "youtu.be") {
        return query("list")?.takeIf(youtubeListId::matches)
            ?.let { "https://www.youtube.com/playlist?list=$it" }
    }
    val id = when {
        host == "youtu.be" -> url.path.removePrefix("/")
        url.path == "/watch" -> query("v")
        else -> Regex("^/(?:shorts|live|embed)/([^/]+)$").matchEntire(url.path)?.groupValues?.get(1)
    }
    return id?.takeIf(youtubeVideoId::matches)?.let(::youtubeWatch)
}

internal fun youtubeWatch(id: String) = "https://www.youtube.com/watch?v=$id"

internal data class YoutubeDownloadRef(val id: String, val music: Boolean) {
    override fun toString() = "orbit-youtube://${if (music) "audio" else "video"}/$id"

    companion object {
        fun parse(value: String): YoutubeDownloadRef? {
            val match = Regex("orbit-youtube://(audio|video)/([A-Za-z0-9_-]{11})").matchEntire(value) ?: return null
            return YoutubeDownloadRef(match.groupValues[2], match.groupValues[1] == "audio")
        }
    }
}

/** Rebuild the Netscape file with YouTube domains only. */
internal fun youtubeCookieFile(input: String): String? {
    if (input.length > 131072) return null
    val rows = input.lineSequence().map { it.trimEnd('\r') }.filter {
        it.isNotBlank() && (!it.startsWith('#') || it.startsWith("#HttpOnly_"))
    }.mapNotNull { line ->
        val fields = line.split('\t')
        val domain = fields.firstOrNull()?.removePrefix("#HttpOnly_")?.trimStart('.')?.lowercase()
        if (fields.size != 7 || domain == null || (domain != "youtube.com" && !domain.endsWith(".youtube.com")) ||
            fields[1] !in listOf("TRUE", "FALSE") || !fields[2].startsWith('/') ||
            fields[3] !in listOf("TRUE", "FALSE") || fields[4].toLongOrNull() == null ||
            fields[5].isBlank() || fields.any { it.any(Char::isISOControl) }) null else line
    }.toList()
    return rows.takeIf { it.isNotEmpty() }?.joinToString("\n", "# Netscape HTTP Cookie File\n", "\n")
}

internal fun youtubeNeedsLogin(message: String): Boolean {
    val error = message.lowercase()
    if (listOf("not a bot", "age-restricted", "confirm your age", "drm", "geo-restricted", "your country").any(error::contains)) return false
    return listOf("private video", "login required", "sign in to view", "sign in to watch", "members-only").any(error::contains)
}

internal fun youtubeFailure(message: String, authenticated: Boolean = false): ProviderFailure {
    val error = message.lowercase()
    return when {
        "not a bot" in error -> ProviderFailure("YouTube blocked this request with an automated-traffic check.")
        "age-restricted" in error || "confirm your age" in error -> ProviderFailure("YouTube requires age verification for this media.")
        "drm" in error -> ProviderFailure("This media is protected by DRM.")
        "429" in error || "rate limit" in error -> ProviderFailure("YouTube rate limited the request. Try again later.")
        youtubeNeedsLogin(error) -> ProviderFailure(if (authenticated) "The imported YouTube session has expired or cannot access this media." else
            "This media requires an eligible YouTube account. Import your own cookies in Connections.")
        ("unable to download video data" in error || "http error" in error) && "403" in error ->
            ProviderFailure("YouTube rejected the selected media delivery URL. Try another available format.")
        "certificate verify failed" in error || "ssl certificate" in error ->
            ProviderFailure("YouTube's HTTPS certificate could not be verified. Check the device clock and network.")
        "no supported javascript runtime" in error || "challenge solving failed" in error ->
            ProviderFailure("YouTube's extractor requires a compatible JavaScript runtime. Test the runtime in Settings → Providers.")
        "ffmpeg" in error || "ffprobe" in error || "postprocessing" in error -> ProviderFailure("FFmpeg could not process this media.")
        "requested format" in error -> ProviderFailure("That format is unavailable for this title.")
        "timed out" in error || "unable to download webpage" in error -> ProviderFailure("YouTube could not be reached. Check the connection.", true)
        "unavailable" in error || "not available" in error -> ProviderFailure("YouTube reports that this media is unavailable.")
        else -> ProviderFailure("yt-dlp could not complete the request.")
    }
}
