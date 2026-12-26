package com.example.orbittv

import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Uri
import kotlin.math.abs

// These are picker entries. PlaybackLookup resolves ambiguity before opening an episode.
internal fun TitleIdentity.matchesPlaybackFile(other: TitleIdentity) =
    playMatch(other)?.let { it == PlayMatch.VERIFIED || episode != null } == true

internal fun compatibleTimeline(previous: Long, current: Long) =
    previous > 0 && current > 0 && abs(previous - current) <= minOf(2000L, previous / 50)

internal data class CaptionStyle(
    val size: Int = 18,
    val color: Int = Color.WHITE,
    val opacity: Int = 60,
    val delayTenths: Int = 0,
    val position: Int = 95,
) {
    val background get() = (opacity * 255 + 50) / 100 shl 24

    fun save(settings: SharedPreferences) {
        settings.edit().putInt("caption-size", size).putInt("caption-color", color)
            .putInt("caption-background", background).putInt("caption-delay", delayTenths)
            .putInt("caption-position", position).apply()
    }

    companion object {
        fun load(settings: SharedPreferences) = CaptionStyle(
            settings.getInt("caption-size", 18).coerceIn(12, 48),
            settings.getInt("caption-color", Color.WHITE) or Color.BLACK,
            (Color.alpha(settings.getInt("caption-background", 0x99000000.toInt())) * 100 + 127) / 255,
            settings.getInt("caption-delay", 0).coerceIn(-100, 100),
            settings.getInt("caption-position", 95).coerceIn(10, 95),
        )
    }
}

internal data class PlayerEpisode(
    val identity: VideoIdentity,
    val title: String,
    val entry: MediaEntry?,
    val metadata: CatalogueEpisode?,
) {
    val currentNumber get() = requireNotNull(identity.episode)
    val playable get() = metadata?.released != false || entry != null
}

internal data class PlayerSource(val entry: MediaEntry, val label: String, val detail: String = "",
                                 val cachedReference: Boolean = false)

internal class PlayerMedia(private val context: Context, var movie: Movie) {
    private val library = OrbitLibrary(context)
    private val downloads = OrbitDownloads(context)
    val currentSource get() = movie.sourceKey ?: movie.resumeSource ?: movie.videoUrl.orEmpty()
    val identity = movie.identity ?: library.entries().firstOrNull { it.uri == currentSource }?.playbackIdentity()
    private val catalogue get() = identity?.takeIf { it.season != null }?.let { show ->
        show.tmdb?.let { CatalogueItem(it, true, show.title, "", show.year, null) }
    }

    fun seasons(): List<Int> {
        val show = identity ?: return emptyList()
        return (show.seasons + seriesEntries().mapNotNull { it.playbackIdentity()?.season } +
            listOfNotNull(show.season)).distinct().sorted()
    }

    fun episodes(season: Int, metadata: List<CatalogueEpisode> = emptyList()): List<PlayerEpisode> {
        val show = identity ?: return emptyList()
        val files = seriesEntries().filter { it.playbackIdentity()?.season == season }
            .groupBy { it.playbackIdentity()?.episode }
        val details = metadata.associateBy(CatalogueEpisode::number)
        val numbers = (files.keys.filterNotNull() + details.keys +
            listOfNotNull(show.episode.takeIf { show.season == season })).distinct().sorted()
        return numbers.map { number ->
            val info = details[number]
            val entry = files[number]?.let { choices ->
                choices.firstOrNull { it.uri == currentSource }
                    ?: choices.firstOrNull { TorBoxRef.parse(it.uri) == null } ?: choices.firstOrNull()
            }
            val known = info?.title?.takeIf(String::isNotBlank) ?: entry?.videoIdentity?.episodeTitle
                ?: show.episodeTitle.takeIf { show.season == season && show.episode == number }
            PlayerEpisode(show.copy(season = season, episode = number, episodeTitle = known), known ?: "Episode $number",
                entry, info)
        }
    }

    private fun seriesEntries(): List<MediaEntry> {
        val show = identity?.takeIf { it.season != null && it.episode != null } ?: return emptyList()
        return library.entries().filter { entry ->
            val candidate = entry.playbackIdentity()
            !entry.music && candidate?.season != null && candidate.episode != null &&
                (show.tmdb == null || candidate.tmdb == null || show.tmdb == candidate.tmdb) &&
                show.match.copy(season = candidate.season, episode = candidate.episode).matchesPlaybackFile(candidate.match)
        }
    }

    fun canLoadMetadata() = catalogue != null

    fun seasonMetadata(season: Int, scope: RequestScope): List<CatalogueEpisode> {
        val item = catalogue ?: return emptyList()
        val provider = DirectProviders(context, scope)
        if (!provider.configured(Provider.TMDB)) throw ProviderFailure("Connect TMDB to load episode artwork and details.")
        return provider.catalogueEpisodes(item, season)
    }

    fun localSources(target: VideoIdentity, includeActive: Boolean): List<PlayerSource> {
        val entries = library.entries().filter { entry ->
            !entry.music && (entry.uri == currentSource && includeActive ||
                entry.playbackIdentity()?.let(target::playMatch) != null)
        }
        val all = if (includeActive && entries.none { it.uri == currentSource } && currentSource.isNotBlank()) {
            entries + MediaEntry(currentSource, movie.title.orEmpty(), false, videoIdentity = target)
        } else entries
        return all.map(::source).sortedWith(compareByDescending<PlayerSource> { includeActive && it.entry.uri == currentSource }
            .thenBy { TorBoxRef.parse(it.entry.uri) != null && it.label != "Saved on device" })
    }

    fun savedSourceOptions(target: VideoIdentity): List<PlayerSource> = movie.sourceOptions.map { option ->
        val entry = MediaEntry(option.locator, target.match.display, false, originalName = option.filename,
            videoIdentity = target)
        if (option.cachedReference) PlayerSource(entry, "Cached reference",
            listOfNotNull(option.resolution, "Verify on selection").joinToString(" · "), cachedReference = true)
        else source(entry, option.resolution)
    }

    fun current(): PlayerSource {
        val entry = library.entries().firstOrNull { it.uri == currentSource } ?: MediaEntry(currentSource, movie.title.orEmpty(), false)
        return source(entry)
    }

    private fun source(entry: MediaEntry, storedResolution: String? = null): PlayerSource {
        val ref = TorBoxRef.parse(entry.uri)
        val label = when {
            ref != null && downloads.savedUri(entry.id) != null -> "Saved on device"
            ref != null -> "TorBox · ${ref.group.label}"
            Uri.parse(entry.uri).scheme == "https" -> "Direct stream"
            else -> "On this device"
        }
        val name = entry.originalName
        val resolution = resolutionTag(name)
        val format = name.substringAfterLast('.', "").takeIf { mediaFile(name) }?.uppercase(java.util.Locale.ROOT)
        val quality = resolution?.let { "$it filename tag" } ?: storedResolution?.let { "$it reported" }
        return PlayerSource(entry, label, listOfNotNull(quality, format).joinToString(" · "))
    }

    fun resolve(entry: MediaEntry, scope: RequestScope) = resolveVideo(context, entry, scope)

    fun progress(entry: MediaEntry) = library.progressFraction(entry)
    fun watched(entry: MediaEntry) = library.watched(entry)
}

// A fresh listing can reuse an ID for a changed file. Keep the same proof for every link renewal.
internal fun episodeFileCheck(entry: MediaEntry, candidate: PlaybackCandidate?): ((TorBoxFile) -> Boolean)? {
    val ref = TorBoxRef.parse(entry.uri) ?: return null
    val target = entry.playbackIdentity()?.takeIf { it.season != null && it.episode != null }?.match ?: return null
    val bytes = candidate?.bytes
    val name = entry.originalName
    // Possible candidates reach open only via explicit confirmation. A directly browsed
    // undated member can also be opened by name without promoting it to a dated edition.
    val confirmed = candidate?.match == PlayMatch.POSSIBLE ||
        (candidate == null && target.year == null && target.imdb == null && target.tmdb == null && name.isNotBlank())
    return { fresh ->
        val match = fresh.identity?.let(target::playMatch)
        fresh.ref == ref && (name.isBlank() || name == fresh.name) && (bytes == null || bytes == fresh.bytes) &&
            (match == PlayMatch.VERIFIED || confirmed && match == PlayMatch.POSSIBLE)
    }
}

internal fun resolveVideo(context: Context, entry: MediaEntry, scope: RequestScope,
                          candidate: PlaybackCandidate? = null, status: (String) -> Unit = {}): String {
    val downloads = OrbitDownloads(context)
    val settings = OrbitLibrary(context).preferences
    val saved = downloads.savedUri(entry.id)
    val ref = TorBoxRef.parse(entry.uri)
    if (saved != null) {
        if (candidate?.verifySaved == true && !candidate.matchesSaved(downloads.get(entry.id)))
            throw ProviderFailure("The saved file no longer matches this episode.", problem = ProviderProblem.FILE)
        return saved
    }
    if (ref != null) {
        if (!settings.getBoolean("mobile-streaming", true) &&
            context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered) {
            throw ProviderFailure("Mobile-data streaming is disabled. Connect through Wi-Fi or change Connections settings.")
        }
        scope.verifyPlaybackFile = episodeFileCheck(entry, candidate)
        return OrbitMediaProvider.prepare(context, scope, ref, status = status)
    }
    val uri = Uri.parse(entry.uri)
    if (uri.scheme == "https" && uri.host == "www.youtube.com" && uri.path == "/watch") {
        val id = uri.getQueryParameter("v")?.takeIf(youtubeVideoId::matches)
            ?: throw ProviderFailure("This YouTube link does not identify a video.")
        status("Resolving YouTube stream…")
        scope.check()
        val location = DeviceMusicSearch(context).publicVideoStream(id)
        scope.check()
        return location
    }
    if (uri.scheme in setOf("content", "android.resource")) {
        context.contentResolver.openFileDescriptor(uri, "r")?.close()
            ?: throw ProviderFailure("This file is no longer available on the device.")
    } else if (uri.scheme != "https") throw ProviderFailure("This source is no longer available.")
    return entry.uri
}
