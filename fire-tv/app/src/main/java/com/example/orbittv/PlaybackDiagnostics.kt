package com.example.orbittv

import android.os.SystemClock
import java.util.UUID

/** Volatile diagnostics. Callers only supply stage labels, public media IDs and response metadata. */
internal class PlaybackTrace(target: VideoIdentity? = null) {
    private val started = SystemClock.elapsedRealtime()
    private val lines = ArrayDeque<String>()
    private var videoStarted = false
    private val id = UUID.randomUUID().toString().take(8)
    @Volatile var fireTvRangeMetrics: FireTvRangeMetrics? = null
    @Volatile private var failedRangeStart: Long? = null
    @Volatile var rangeFailure: OpenFailure? = null
        private set
    val unresolvedRangeReadFailure get() = failedRangeStart != null

    init {
        val imdb = target?.imdb?.takeIf(imdbPattern::matches)
        stage("Lookup started IMDb=${imdb ?: "unknown"} TMDB=${target?.tmdb ?: "unknown"} " +
            "season=${target?.season ?: "-"} episode=${target?.episode ?: "-"}")
    }

    @Synchronized fun stage(event: String) {
        if (lines.size >= 40) lines.removeFirst()
        lines.addLast("${SystemClock.elapsedRealtime() - started} ms · $event")
    }

    @Synchronized fun videoOutput(width: Int, height: Int) {
        if (videoStarted) return
        videoStarted = true
        stage("mpv video output active · ${width}x$height")
    }

    @Synchronized fun report() = "Orbit playback $id\n" + lines.joinToString("\n")

    @Synchronized fun rangeReadFailed(start: Long, reason: OpenFailure = OpenFailure.TRANSPORT) {
        rangeFailure = reason
        if (failedRangeStart == null) stage("Media descriptor read failed after recovery")
        failedRangeStart = start
    }

    @Synchronized fun rangeReadRecovered(start: Long) {
        if (failedRangeStart == start) {
            failedRangeStart = null
            rangeFailure = null
        }
    }
}

internal object PlaybackDiagnostics {
    @Volatile var latest: PlaybackTrace? = null
        private set

    fun begin(target: VideoIdentity? = null) = PlaybackTrace(target).also { latest = it }
}
