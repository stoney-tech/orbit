package com.example.orbittv

internal object FireTvFailureRecovery {
    data class Fallback(val entry: MediaEntry, val movie: Movie)

    fun fallback(
        current: Movie, source: String, allowed: Boolean, started: Boolean,
        timedOutBeforeUnpause: Boolean, speed: Double, options: () -> List<PlayerSource>,
    ): Fallback? {
        if (!allowed || current.startupFallbackTried ||
            (started && !(BuildConfig.FIRE_TV && timedOutBeforeUnpause))) return null
        // Only use an already verified alternative. Never submit a cached reference here.
        val entry = options().firstOrNull { !it.cachedReference && it.entry.uri != source }?.entry ?: return null
        return Fallback(entry, current.copy(sourceKey = entry.uri, resumeSource = entry.uri,
            releaseName = entry.originalName, startupFallbackTried = true,
            handoff = VideoHandoff(0L, 0L, current.handoff?.paused == true, speed)))
    }

    class SourceSwitch(
        private val current: Movie, private val previous: String, private val selected: String, failed: Boolean,
    ) {
        val recovering = BuildConfig.FIRE_TV && failed

        fun resolved(opened: OpenedVideo): Movie {
            val name = current.releaseName.orEmpty()
            val alternatives = listOf(PlaybackSourceOption(previous, name, resolutionTag(name))) +
                current.sourceOptions.filter { it.locator != selected }
            return current.copy(videoUrl = opened.uri, sourceKey = opened.entry.uri,
                releaseName = opened.entry.originalName, sourceOptions = alternatives.distinctBy { it.locator }.take(20),
                resumeSource = current.resumeSource ?: previous, startupFallbackTried = true)
        }

        fun handoff(
            movie: Movie, position: Long, duration: Long, speed: Double,
            failed: Boolean, wanted: Boolean, running: Boolean,
        ) = VideoHandoff(if (movie.sourceKey == previous) position else 0L, duration,
            sourceSwitchPaused(failed, wanted, running), speed)
    }

    fun retryHandoff(
        current: Movie, prepared: Boolean, markerSeekInProgress: Boolean,
        position: Long, duration: Long, speed: Double,
    ) = if (prepared && (BuildConfig.FIRE_TV || !markerSeekInProgress))
        VideoHandoff(position, duration, paused = false, speed) else current.handoff

    fun chooseFileCancelRecovery(fallbackError: String?, switch: SourceSwitch?, currentError: String?): String? =
        fallbackError ?: if (switch?.recovering == true)
            currentError?.takeIf { it.isNotBlank() } ?: "Orbit could not open this source."
        else null

    // Automatic fallback reports the original failure. A failed manual replacement can be retried.
    fun recoveryMessage(fallbackError: String?, switch: SourceSwitch?, error: Throwable): String? =
        fallbackError ?: if (switch?.recovering == true)
            (error as? ProviderFailure)?.message ?: "Orbit could not open this source."
        else null
}
