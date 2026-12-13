package com.example.orbittv

import android.content.SharedPreferences
import java.util.Locale

internal enum class VideoAudioMode(val key: String, val label: String) {
    AUTOMATIC("automatic", "Automatic audio output"),
    DECODED("decoded", "Compatible decoded output"),
    PASSTHROUGH("passthrough", "Passthrough when supported"),
}

internal data class VideoAudioPreferences(
    val output: VideoAudioMode = VideoAudioMode.AUTOMATIC,
    val preferAtmos: Boolean = false,
    val language: String = "",
    val preferAudioDescription: Boolean = false,
) {
    companion object {
        fun load(settings: SharedPreferences) = VideoAudioPreferences(
            output = VideoAudioMode.entries.firstOrNull { it.key == settings.getString("video-audio-output", "") }
                ?: VideoAudioMode.AUTOMATIC,
            preferAtmos = settings.getBoolean("video-prefer-atmos", false),
            language = settings.getString("video-audio-language", "").orEmpty(),
            preferAudioDescription = settings.getBoolean("video-prefer-audio-description", false),
        )
    }
}

internal enum class VideoAudioFormat(val label: String, val bitstream: String?, val atmos: Boolean = false) {
    DIGITAL("Dolby Digital", "ac3"),
    DIGITAL_PLUS("Dolby Digital Plus", "eac3"),
    DIGITAL_PLUS_ATMOS("Dolby Atmos (Dolby Digital Plus / JOC)", "eac3", true),
    TRUEHD("Dolby TrueHD", "truehd"),
    TRUEHD_ATMOS("Dolby Atmos (Dolby TrueHD)", "truehd", true),
    OTHER("", null),
    ;

    companion object {
        // This profile comes from libavcodec, through mpv's track-list, never from a release title.
        fun fromMpv(codec: String, profile: String): VideoAudioFormat = when (codec.lowercase(Locale.ROOT)) {
            "ac3" -> DIGITAL
            "eac3" -> if (profile.equals("Dolby Digital Plus + Dolby Atmos", true)) DIGITAL_PLUS_ATMOS else DIGITAL_PLUS
            "truehd" -> if (profile.equals("Dolby TrueHD + Dolby Atmos", true)) TRUEHD_ATMOS else TRUEHD
            else -> OTHER
        }
    }
}

internal data class VideoAudioTrack(
    val id: Int,
    val codec: String,
    val profile: String = "",
    val language: String = "",
    val described: Boolean = false,
    val commentary: Boolean = false,
    val selected: Boolean = false,
    val sampleRate: Int = 0,
    val channels: Int = 0,
) {
    val format = VideoAudioFormat.fromMpv(codec, profile)
    val description: String? = format.label.ifEmpty {
        codec.takeIf { it.matches(Regex("[a-zA-Z0-9_]{1,24}")) }?.uppercase(Locale.ROOT)
    }
}

internal data class VideoAudioDetails(
    val sourceAudio: String? = null,
    val output: String = "Pending",
    val backend: String? = null,
    val route: String? = null,
    val encoded: Boolean = false,
    val note: String? = null,
    val requestedMode: VideoAudioMode = VideoAudioMode.AUTOMATIC,
    val decoder: String? = null,
)

internal data class VideoAudioSelection(val track: VideoAudioTrack?, val bitstream: String)

internal fun decideVideoAudio(
    tracks: List<VideoAudioTrack>,
    preferences: VideoAudioPreferences,
    manualTrack: Boolean,
    normalSpeed: Boolean,
    supported: (VideoAudioTrack) -> Boolean,
): VideoAudioSelection {
    val current = tracks.firstOrNull { it.selected }
    val mayEncode = normalSpeed && preferences.output != VideoAudioMode.DECODED
    fun wantsBitstream(track: VideoAudioTrack) = mayEncode && track.format.bitstream != null &&
        (preferences.output == VideoAudioMode.PASSTHROUGH || preferences.preferAtmos && track.format.atmos)

    val chosen = if (manualTrack || current == null) current else {
        val requested = audioLanguage(preferences.language)
        val currentLanguage = audioLanguage(current.language)
        val language = requested ?: currentLanguage
        val languageMatches = if (language == null) listOf(current) else
            tracks.filter { !it.commentary && audioLanguage(it.language) == language }.ifEmpty { listOf(current) }
        val desiredDescription = preferences.preferAudioDescription || current.described && currentLanguage == language
        val eligible = languageMatches.filter { it.described == desiredDescription }.ifEmpty { languageMatches }
        val preferred = eligible.firstOrNull { it.id == current.id } ?: eligible.first()
        val atmos = if (preferences.preferAtmos && mayEncode) eligible.firstOrNull { it.format.atmos && supported(it) } else null
        when {
            current.commentary && requested == null -> current
            atmos != null && !(preferred.format.atmos && supported(preferred)) -> atmos
            else -> preferred
        }
    }
    return VideoAudioSelection(chosen, chosen?.takeIf { wantsBitstream(it) && supported(it) }?.format?.bitstream.orEmpty())
}

private fun audioLanguage(value: String): String? {
    val tag = value.trim().replace('_', '-')
    if (tag.isEmpty() || tag.equals("und", true)) return null
    val locale = Locale.forLanguageTag(tag)
    return runCatching { locale.isO3Language }.getOrNull()?.takeIf { it.isNotBlank() } ?: locale.language.takeIf { it.isNotBlank() }
}

internal fun observedAudioOutput(format: String, channels: Int, backend: String?): Pair<String, Boolean> {
    if (backend.isNullOrBlank() || backend == "null" || format.isBlank()) return "Pending" to false
    if (format in setOf("spdif-ac3", "spdif-eac3", "spdif-truehd")) return "Encoded passthrough" to true
    if (!format.matches(Regex("(u8|s16|s32|s64|float|double)p?"))) return "Unknown format" to false
    return when (channels) {
        1 -> "Mono"
        2 -> "Stereo"
        in 3..32 -> "$channels-channel PCM"
        else -> "Decoded PCM"
    } to false
}
