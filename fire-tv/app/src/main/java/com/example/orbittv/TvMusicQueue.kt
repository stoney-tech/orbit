package com.example.orbittv

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal data class TvMusicQueueState(
    val entries: List<MediaEntry>,
    val index: Int,
    val position: Int,
    val duration: Int,
)

internal class TvMusicQueue(context: Context) {
    private val preferences = context.getSharedPreferences("orbit_tv_music_queue", Context.MODE_PRIVATE)

    fun hasSaved(): Boolean = preferences.contains("queue")

    fun read(): TvMusicQueueState? {
        val saved = preferences.getString("queue", null) ?: return null
        return runCatching {
            val json = JSONObject(saved)
            val rows = json.getJSONArray("entries")
            if (rows.length() !in 1..maxItems) return null
            val entries = (0 until rows.length()).map { index ->
                val row = rows.getJSONObject(index)
                val uri = row.getString("uri").takeIf(::restorable) ?: return null
                val title = row.getString("title").takeIf(String::isNotBlank) ?: return null
                MediaEntry(uri, title, true, row.optString("artist"), row.optString("album"),
                    originalName = row.optString("name"))
            }
            val index = json.getInt("index").takeIf { it in entries.indices } ?: return null
            TvMusicQueueState(entries, index, json.optInt("position").coerceAtLeast(0),
                json.optInt("duration").coerceAtLeast(0))
        }.getOrNull()
    }

    fun save(state: TvMusicQueueState) {
        val active = state.entries.getOrNull(state.index)
        if (active == null || !restorable(active.uri)) {
            preferences.edit().remove("queue").apply()
            return
        }
        val start = (state.index - maxItems / 2).coerceAtLeast(0)
        val end = minOf(start + maxItems, state.entries.size)
        val rows = JSONArray()
        var index = 0
        for (originalIndex in start until end) {
            val entry = state.entries[originalIndex]
            if (!entry.music || !restorable(entry.uri)) continue
            if (originalIndex == state.index) index = rows.length()
            rows.put(JSONObject().put("uri", entry.uri).put("title", entry.title.take(240))
                .put("artist", entry.artist.take(240)).put("album", entry.album.take(240))
                .put("name", entry.originalName.take(240)))
        }
        val value = JSONObject().put("entries", rows).put("index", index)
            .put("position", state.position).put("duration", state.duration).toString()
        preferences.edit().putString("queue", value).apply()
    }

    private fun restorable(value: String): Boolean {
        if (value.length > 2048) return false
        val uri = Uri.parse(value)
        if (uri.userInfo != null || uri.query != null || uri.fragment != null) return false
        return when (uri.scheme) {
            "content" -> uri.authority?.isNotBlank() == true
            "file" -> uri.authority.isNullOrBlank()
            "orbit-music" -> uri.authority?.let(::musicHash) == true &&
                uri.pathSegments.singleOrNull()?.let(musicTrackId::matches) == true
            else -> false
        }
    }

    private companion object {
        const val maxItems = 8_000
    }
}
