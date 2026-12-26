package com.example.orbittv

import android.content.Intent
import androidx.core.content.IntentCompat
import java.io.Serializable

internal const val playbackMovieExtra = "Movie"

internal fun Intent.orbitPlaybackMovie(): Movie? =
    IntentCompat.getSerializableExtra(this, playbackMovieExtra, Movie::class.java)

/**
 * Movie class represents video entity with title, description, image thumbs and video url.
 */
data class Movie(
    var id: Long = 0,
    var title: String? = null,
    var description: String? = null,
    var backgroundImageUrl: String? = null,
    var cardImageUrl: String? = null,
    var videoUrl: String? = null,
    var studio: String? = null,
    var resumeSource: String? = null,
    val identity: VideoIdentity? = null,
    val handoff: VideoHandoff? = null,
    val sourceKey: String? = null,
    val pluginPlayback: OrbitPluginPlayback? = null,
    val releaseName: String? = null,
    val sourceOptions: List<PlaybackSourceOption> = emptyList(),
    val startupFallbackTried: Boolean = false,
    val episodeFiles: List<EpisodeFile> = emptyList(),
) : Serializable {

    override fun toString(): String = "Movie(id=$id, title=$title)"

    companion object {
        internal const val serialVersionUID = 727566175075960653L
    }
}

data class PlaybackSourceOption(
    val locator: String,
    val filename: String,
    val resolution: String?,
    val cachedReference: Boolean = false,
) : Serializable

data class VideoIdentity(
    val title: String,
    val year: Int? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val imdb: String? = null,
    val tmdb: Long? = null,
    val episodeTitle: String? = null,
    val seasons: List<Int> = emptyList(),
) : Serializable {
    internal val match get() = TitleIdentity(title, year, season, episode, imdb, tmdb)
}

data class VideoHandoff(
    val position: Long,
    val duration: Long,
    val paused: Boolean,
    val speed: Double,
    val audioLanguage: String? = null,
    val captionLanguage: String? = null,
    val externalCaption: String? = null,
) : Serializable
