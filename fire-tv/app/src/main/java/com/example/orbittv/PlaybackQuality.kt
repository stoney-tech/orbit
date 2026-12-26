package com.example.orbittv

import android.content.SharedPreferences
import org.json.JSONObject
import java.util.Locale

internal enum class PlaybackQuality(val label: String, val maximum: Int?) {
    AUTO("Auto — Highest available", null),
    UHD("2160p maximum", 2160),
    FHD("1080p maximum", 1080),
    HD("720p maximum", 720),
    SD("576p maximum", 576);

    fun permits(height: Int?) = maximum == null || height != null && height <= maximum

    fun save(settings: SharedPreferences) = settings.edit().putString(KEY, name).apply()

    companion object {
        private const val KEY = "video-source-quality"
        fun load(settings: SharedPreferences) = entries.firstOrNull { it.name == settings.getString(KEY, null) } ?: AUTO
    }
}

private val qualityTag = Regex("""\b(?:sd|480p|576p|720p|1080[pi]|1440p|2160p|4320p|4k|8k)\b""", RegexOption.IGNORE_CASE)

internal fun resolutionTag(name: String): String? {
    val filename = name.substringAfterLast('/').substringAfterLast('\\').replace('_', ' ')
    val tags = qualityTag.findAll(filename).map {
        when (val tag = it.value.lowercase(Locale.ROOT)) {
            "4k" -> "2160p"
            "8k" -> "4320p"
            "sd" -> "SD"
            else -> tag
        }
    }.distinct().toList()
    return tags.singleOrNull()
}

internal fun sourceHeight(label: String?) = when (label) {
    "SD" -> 480
    null -> null
    else -> label.dropLast(1).toIntOrNull()
}

internal const val orionResultLimit = 20

/** Orion's stream search reports listing metadata, independent of TorBox readiness. */
internal data class OrionListingEvidence(val seeders: Long?, val updatedEpochSeconds: Long?, val isPack: Boolean?) {
    companion object {
        fun read(row: JSONObject) = OrionListingEvidence(
            row.optJSONObject("stream").reportedCount("seeds"),
            row.optJSONObject("time").reportedCount("updated")?.takeIf { it in 1..253_402_300_799L },
            row.optJSONObject("file")?.opt("pack") as? Boolean,
        )
    }
}

internal data class OrionPageEvidence(val details: List<String>, val incomplete: Boolean) {
    companion object {
        fun read(data: JSONObject, returned: Int): OrionPageEvidence {
            val total = data.optJSONObject("count").reportedCount("total")
            val daily = data.optJSONObject("requests")?.optJSONObject("daily")
            val remaining = daily.reportedCount("remaining")
            val limit = daily.reportedCount("limit")
            val incomplete = returned > orionResultLimit || if (total == null) returned >= orionResultLimit else total > returned
            val details = mutableListOf("Orion · first page, video quality descending · ${boundedCount(returned)} returned · limit $orionResultLimit")
            fun display(value: Long) = if (value > 9_999) "9999+" else value.toString()
            if (total != null) details += "Orion · ${display(total)} total reported by the service"
            if (remaining != null) details += if (limit != null && remaining <= limit) {
                "Orion · ${display(remaining)} of ${display(limit)} daily units remaining in this response"
            } else "Orion · ${display(remaining)} daily units remaining in this response"
            if (incomplete) details += "Orion · the first page did not establish complete coverage. No additional page was requested."
            return OrionPageEvidence(details, incomplete)
        }
    }
}

internal data class OrionSearch(val sources: List<DiscoveredSource>, val details: List<String>, val incomplete: Boolean)

private fun JSONObject?.reportedCount(name: String): Long? = when (val value = this?.opt(name)) {
    is Int -> value.toLong().takeIf { it >= 0 }
    is Long -> value.takeIf { it >= 0 }
    else -> null
}

internal fun orionQualityLabel(value: String) = when (value.lowercase(Locale.ROOT)) {
    "hd8k", "8k", "4320p" -> "4320p"
    "hd4k", "4k", "2160p" -> "2160p"
    "hd1080", "1080p" -> "1080p"
    "hd720", "720p" -> "720p"
    "sd480", "480p" -> "480p"
    "sd", "scr", "cam" -> value.uppercase(Locale.ROOT)
    else -> null
}
