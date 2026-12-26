package com.example.orbittv

import android.content.ContentResolver
import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.WeakHashMap

internal data class MediaEntry(
    val uri: String,
    val title: String,
    val music: Boolean,
    val artist: String = "",
    val album: String = "",
    val seriesKey: String? = null,
    val originalName: String = "",
    val videoIdentity: VideoIdentity? = null,
) {
    val id = mediaKey(uri)

    fun video() = Movie(title = title, videoUrl = uri)

    // A missing identity is a valid result. Each data-class copy starts unparsed.
    private object UNPARSED
    @Transient private val identityLock = Any()
    @Transient @Volatile private var cachedIdentity: Any? = UNPARSED

    fun playbackIdentity(): VideoIdentity? {
        videoIdentity?.let { return it }
        val cached = cachedIdentity
        if (cached !== UNPARSED) return cached as VideoIdentity?
        return synchronized(identityLock) {
            if (cachedIdentity === UNPARSED) cachedIdentity = parsePlaybackIdentity()
            cachedIdentity as VideoIdentity?
        }
    }

    private fun parsePlaybackIdentity(): VideoIdentity? {
        val parsed = fileIdentity(originalName) ?: fileIdentity(title) ?: return null
        val imdb = parsed.imdb ?: seriesKey?.substringBefore(':')?.takeIf(imdbPattern::matches)
        return VideoIdentity(parsed.title, parsed.year, parsed.season, parsed.episode, imdb)
    }
}

internal data class MusicPlaylist(val id: String, val name: String, val tracks: List<String>)

internal enum class ContinuationLookup { HIT, REPLACE, BYPASS }

internal fun continuationLookup(
    previousLibrary: List<MediaEntry>,
    previousRequested: List<MediaEntry>,
    stored: List<MediaEntry>,
    requested: List<MediaEntry>,
    cacheRail: Boolean,
) = when {
    previousLibrary === stored && previousRequested == requested -> ContinuationLookup.HIT
    cacheRail -> ContinuationLookup.REPLACE
    else -> ContinuationLookup.BYPASS
}

internal class OrbitLibrary(private val context: Context) {
    val preferences = context.getSharedPreferences("orbit_settings", Context.MODE_PRIVATE)
    private val library = context.getSharedPreferences("orbit_library", Context.MODE_PRIVATE)
    private val video = context.getSharedPreferences("video_positions", Context.MODE_PRIVATE)
    private val watching by lazy { WatchingSync.get(context) }
    private val decoded = synchronized(snapshots) { snapshots.getOrPut(library, ::DecodedLibrary) }
    private val continuations = object : ContinuationIndex() {
        override fun storedEntries() = entries()
        override fun progress(entry: MediaEntry) = this@OrbitLibrary.progress(entry)
        override fun updated(entry: MediaEntry) = this@OrbitLibrary.updated(entry)
        override fun readCutoff(alias: String) = library.getLong("hide:$alias", -1)
        override fun writeCutoff(aliases: Set<String>, through: Long) {
            library.edit().apply {
                aliases.forEach { putLong("hide:$it", through) }
            }.apply()
        }
    }

    fun entries(): List<MediaEntry> {
        val saved = library.getString("items", "[]") ?: "[]"
        decoded.entries?.let { (json, entries) -> if (saved == json) return entries }
        val items = runCatching { JSONArray(saved) }.getOrElse { JSONArray() }
        val entries = (0 until items.length()).mapNotNull { index ->
            items.optJSONObject(index)?.let {
                MediaEntry(
                    it.optString("uri"), it.optString("title"), it.optBoolean("music"),
                    it.optString("artist"), it.optString("album"),
                    it.optString("seriesKey").takeIf(String::isNotBlank), it.optString("originalName"),
                    it.optJSONObject("videoIdentity")?.toVideoIdentity()
                ).takeIf { entry -> entry.uri.isNotBlank() && entry.title.isNotBlank() }
            }
        }
        decoded.entries = saved to entries
        return entries
    }

    fun add(items: List<MediaEntry>) = synchronized(entriesLock) {
        val unique = (entries() + items).groupBy { it.uri }.values.map { records ->
            val item = records.last()
            item.copy(seriesKey = item.seriesKey ?: records.first().seriesKey,
                originalName = item.originalName.ifBlank { records.first().originalName },
                videoIdentity = item.videoIdentity ?: records.first().videoIdentity)
        }
        val saved = JSONArray()
        for (entry in unique) {
            saved.put(JSONObject().put("uri", entry.uri).put("title", entry.title)
                .put("music", entry.music).put("artist", entry.artist).put("album", entry.album)
                .put("seriesKey", entry.seriesKey.orEmpty()).put("originalName", entry.originalName)
                .put("videoIdentity", entry.videoIdentity?.toJson()))
        }
        val serialized = saved.toString()
        library.edit().putString("items", serialized).apply()
        decoded.entries = serialized to unique
    }

    fun playlists(): List<MusicPlaylist> {
        val saved = library.getString("playlists", "[]") ?: "[]"
        decoded.playlists?.let { (json, playlists) -> if (json == saved) return playlists }
        val value = runCatching { JSONArray(saved) }.getOrElse { JSONArray() }
        val playlists = (0 until value.length()).mapNotNull { index ->
            val row = value.optJSONObject(index) ?: return@mapNotNull null
            val id = row.optString("id").takeIf(String::isNotBlank) ?: return@mapNotNull null
            val name = row.optString("name").takeIf(String::isNotBlank) ?: return@mapNotNull null
            val tracks = row.optJSONArray("tracks") ?: JSONArray()
            MusicPlaylist(id, name, (0 until tracks.length()).map(tracks::optString).filter(String::isNotBlank).distinct())
        }
        decoded.playlists = saved to playlists
        return playlists
    }

    fun createPlaylist(name: String, trackId: String?) = synchronized(entriesLock) {
        val playlist = MusicPlaylist(UUID.randomUUID().toString(), name.trim(), listOfNotNull(trackId))
        savePlaylists(playlists() + playlist)
        playlist
    }

    fun importDownloadedPlaylist(playlist: MusicPlaylist) = synchronized(entriesLock) {
        val current = playlists()
        if (current.none { it.id == playlist.id }) savePlaylists(current + playlist)
    }

    fun changePlaylist(id: String, update: (MusicPlaylist) -> MusicPlaylist?) = synchronized(entriesLock) {
        savePlaylists(playlists().mapNotNull { if (it.id == id) update(it) else it })
    }

    private fun savePlaylists(items: List<MusicPlaylist>) {
        val rows = JSONArray()
        for (playlist in items) {
            rows.put(JSONObject().put("id", playlist.id).put("name", playlist.name)
                .put("tracks", JSONArray(playlist.tracks)))
        }
        library.edit().putString("playlists", rows.toString()).apply()
    }

    fun selected(list: String, entry: MediaEntry): Boolean {
        val record = if (list == "watchlist" && !entry.music)
            watching.record(WatchIdentity.of(entry.playbackIdentity(), list = true)) else null
        return record?.let { it.status == "saved" } ?: (entry.uri in library.getStringSet(list, emptySet()).orEmpty())
    }

    fun toggle(list: String, entry: MediaEntry): Boolean {
        val next = library.getStringSet(list, emptySet()).orEmpty().toMutableSet()
        val selected = !selected(list, entry)
        if (selected) next.add(entry.uri) else next.remove(entry.uri)
        library.edit().putStringSet(list, next).apply()
        if (list == "watchlist" && !entry.music) {
            watching.checkpoint(watching.start(WatchIdentity.of(entry.playbackIdentity(), list = true)),
                0, 0, if (selected) "saved" else "removed")
        }
        return selected
    }

    fun played(entry: MediaEntry) =
        library.edit().putLong("played:" + entry.id, System.currentTimeMillis()).apply()

    fun recentlyPlayed(entries: List<MediaEntry>) = entries
        .mapNotNull { entry ->
            library.getLong("played:" + entry.id, 0).takeIf { it > 0 }?.let { entry to it }
        }
        .sortedByDescending { it.second }
        .map { it.first }

    fun continueWatching(entries: List<MediaEntry>) = continuations.continueWatching(entries)

    fun isContinuing(entry: MediaEntry) = continuations.isContinuing(entry)

    fun hideContinueWatching(entry: MediaEntry) = continuations.hideContinueWatching(entry)

    private fun synced(entry: MediaEntry) =
        if (!entry.music && watching.active) watching.record(WatchIdentity.of(entry.playbackIdentity())) else null

    fun progress(entry: MediaEntry) = synced(entry)?.resume ?: video.getLong(entry.id, 0)

    fun resumeHandoff(entry: MediaEntry): VideoHandoff? {
        val position = progress(entry)
        if (position <= 0 || watched(entry)) return null
        val duration = synced(entry)?.duration ?: video.getLong("duration:" + entry.id, 0L)
        return VideoHandoff(position, duration, false, 1.0)
    }

    fun lastPlayingFile(entry: MediaEntry) = video.getString("source:" + entry.id, null)

    fun progressFraction(entry: MediaEntry): Float? {
        val duration = synced(entry)?.duration ?: video.getLong("duration:" + entry.id, 0)
        return if (duration > 0 && progress(entry) > 0) (progress(entry).toFloat() / duration).coerceIn(0f, 1f) else null
    }

    fun watched(entry: MediaEntry) = synced(entry)?.let { it.status == "watched" } ?:
        video.getBoolean("watched:" + entry.id, false)

    fun markWatched(entry: MediaEntry, value: Boolean) {
        val duration = synced(entry)?.duration ?: video.getLong("duration:" + entry.id, 0)
        video.edit().remove(entry.id).remove("updated:" + entry.id).putBoolean("watched:" + entry.id, value).apply()
        watching.checkpoint(watching.start(WatchIdentity.of(entry.playbackIdentity())),0,duration,if (value) "watched" else "unwatched")
    }

    private fun updated(entry: MediaEntry) = synced(entry)?.updated ?: video.getLong("updated:" + entry.id, 0)

    private class DecodedLibrary {
        @Volatile var entries: Pair<String, List<MediaEntry>>? = null
        @Volatile var playlists: Pair<String, List<MusicPlaylist>>? = null
    }

    companion object {
        private val entriesLock = Any()
        // Services and screens reopen the same preference file throughout the process.
        private val snapshots = WeakHashMap<SharedPreferences, DecodedLibrary>()
        fun displayName(resolver: ContentResolver, uri: Uri): String {
            return runCatching {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { if (it.moveToFirst()) it.getString(0) else null }
            }.getOrNull()?.substringBeforeLast('.')?.takeIf(String::isNotBlank) ?: "Untitled"
        }
    }
}

internal abstract class ContinuationIndex {
    protected abstract fun storedEntries(): List<MediaEntry>
    protected abstract fun progress(entry: MediaEntry): Long
    protected abstract fun updated(entry: MediaEntry): Long
    protected abstract fun readCutoff(alias: String): Long
    protected abstract fun writeCutoff(aliases: Set<String>, through: Long)

    @Volatile private var continuationCache: ContinuationCache? = null

    fun continueWatching(entries: List<MediaEntry>): List<MediaEntry> {
        val started = entries.filter { progress(it) > 0 }
        if (started.isEmpty()) return emptyList()
        val groups = continuationGroups(entries, cacheRail = true)
        val cutoffs = mutableMapOf<String, Long>()
        return started.mapNotNull { entry ->
            val group = groups.getValue(entry.id)
            val updatedAt = updated(entry)
            if (updatedAt <= cutoffs.getOrPut(group.key) { hiddenThrough(group) }) null else entry to updatedAt
        }.sortedByDescending { it.second }.distinctBy { groups.getValue(it.first.id).key }.map { it.first }
    }

    fun isContinuing(entry: MediaEntry) = progress(entry) > 0 &&
        updated(entry) > hiddenThrough(continuationGroups(listOf(entry), cacheRail = false).getValue(entry.id))

    fun hideContinueWatching(entry: MediaEntry) {
        val group = continuationGroups(listOf(entry), cacheRail = false).getValue(entry.id)
        val through = maxOf(group.entries.maxOf(::updated), hiddenThrough(group))
        writeCutoff(group.aliases, through)
    }

    data class ContinuationGroup(val key: String, val entries: List<MediaEntry>) {
        val aliases = setOf(key) + entries.map { it.seriesKey ?: it.id }
    }

    private data class ContinuationCache(
        val library: List<MediaEntry>,
        val requested: List<MediaEntry>,
        val groups: Map<String, ContinuationGroup>,
    )

    fun continuationGroups(requested: List<MediaEntry>, cacheRail: Boolean): Map<String, ContinuationGroup> {
        val stored = storedEntries()
        val previous = continuationCache
        if (previous != null &&
            continuationLookup(previous.library, previous.requested, stored, requested, cacheRail) == ContinuationLookup.HIT
        ) return previous.groups
        val items = (stored.filterNot(MediaEntry::music) + requested).associateBy(MediaEntry::id).values.toList()
        val keys = continueWatchingKeys(items)
        val groups = items.groupBy { keys.getValue(it.id) }.flatMap { (key, members) ->
            val group = ContinuationGroup(key, members)
            members.map { it.id to group }
        }.toMap()
        if (cacheRail) continuationCache = ContinuationCache(stored, requested, groups)
        return groups
    }

    private fun hiddenThrough(group: ContinuationGroup) =
        group.aliases.maxOf(::readCutoff)
}

/** Resolve the work represented by a card while retaining every source and episode's own progress. */
internal fun continueWatchingKeys(entries: List<MediaEntry>): Map<String, String> {
    val identities = entries.associate { it.id to it.playbackIdentity() }
    fun VideoIdentity.tmdbKey() = tmdb?.let { "tmdb:$it:${if (season == null) "movie" else "show"}" }
    val linked = identities.values.filterNotNull().mapNotNull { item ->
        val tmdb = item.tmdbKey() ?: return@mapNotNull null
        item.watchKey?.takeIf { item.imdb != null }?.let { tmdb to it }
    }.groupBy({ it.first }, { it.second }).mapValues { (_, keys) -> keys.distinct().singleOrNull() }

    val explicit = entries.associate { entry ->
        val key = identities[entry.id]?.watchKey ?: entry.seriesKey
        entry.id to (linked[key] ?: key)
    }
    val titles = entries.associate { entry ->
        val identity = identities[entry.id]
        val year = identity?.year
        val title = identity?.let { lookupTitle(it.title) }.orEmpty()
        entry.id to if (year != null && title.isNotBlank()) {
            "work:${if (identity.season == null) "movie" else "show"}:$year:$title"
        } else null
    }
    val exact = entries.mapNotNull { entry ->
        val title = titles[entry.id] ?: return@mapNotNull null
        explicit[entry.id]?.let { title to it }
    }.groupBy({ it.first }, { it.second }).mapValues { (_, keys) -> keys.distinct() }

    return entries.associate { entry ->
        val title = titles[entry.id]
        val candidates = exact[title].orEmpty()
        val key = explicit[entry.id] ?: when (candidates.size) {
            0 -> title ?: entry.id
            1 -> candidates.single()
            else -> entry.id
        }
        entry.id to key
    }
}

private fun JSONObject.toVideoIdentity(): VideoIdentity? {
    val title = optString("title").takeIf(String::isNotBlank) ?: return null
    val seasons = optJSONArray("seasons")
    return VideoIdentity(title, optInt("year", -1).takeIf { it >= 1800 },
        optInt("season", -1).takeIf { it >= 0 }, optInt("episode", -1).takeIf { it > 0 },
        optString("imdb").takeIf(imdbPattern::matches), optLong("tmdb", 0).takeIf { it > 0 },
        optString("episodeTitle").takeIf(String::isNotBlank),
        if (seasons == null) emptyList() else (0 until seasons.length()).map { seasons.optInt(it, -1) }
            .filter { it >= 0 }.distinct())
}

private fun VideoIdentity.toJson() = JSONObject().put("title", title).put("year", year)
    .put("season", season).put("episode", episode).put("imdb", imdb).put("tmdb", tmdb)
    .put("episodeTitle", episodeTitle).put("seasons", JSONArray(seasons))
