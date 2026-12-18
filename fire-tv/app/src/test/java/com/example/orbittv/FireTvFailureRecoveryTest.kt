package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class FireTvFailureRecoveryTest {
    private val recovery = FireTvFailureRecovery
    private val current = Movie(sourceKey = "old", releaseName = "Film.1080p",
        handoff = VideoHandoff(300L, 5000L, paused = true, speed = 1.25),
        sourceOptions = listOf("old", "first", "second", "second").map { PlaybackSourceOption(it, it, null) })
    private fun source(key: String, cached: Boolean = false) =
        PlayerSource(MediaEntry(key, "Film", false, originalName = key), key, cachedReference = cached)
    private val options = listOf(source("cached", true), source("old"), source("first"), source("second"))

    private fun fail(movie: Movie = current, started: Boolean = false, timeout: Boolean = false,
                     allowed: Boolean = true, sources: List<PlayerSource> = options) =
        recovery.fallback(movie, "old", allowed, started, timeout, 1.25) { sources }

    @Test fun startupUsesFirstVerifiedAlternativeOnceThenReturnsToDialogOnResolutionFailure() {
        val fallback = checkNotNull(fail())
        assertEquals("first", fallback.entry.uri)
        assertEquals("first", fallback.movie.sourceKey)
        assertEquals("first", fallback.movie.resumeSource)
        assertEquals(VideoHandoff(0L, 0L, true, 1.25), fallback.movie.handoff)
        assertTrue(fallback.movie.startupFallbackTried)
        assertNull(fail(fallback.movie))
        assertEquals("Startup failed", recovery.recoveryMessage("Startup failed", null, Exception()))
    }

    @Test fun restartBeforeFirstUnpauseAllowsFallbackOnlyOnFireTv() {
        val fallback = fail(current.copy(handoff = null), started = true, timeout = true)
        assertEquals(BuildConfig.FIRE_TV, fallback != null)
        if (BuildConfig.FIRE_TV) assertEquals(false, fallback?.movie?.handoff?.paused)
    }

    @Test fun ineligibleFailuresGoDirectlyToDialog() {
        assertNull(fail(sources = options.take(2)))
        assertNull(fail(current.copy(startupFallbackTried = true)))
        assertNull(fail(started = true))
        assertNull(fail(allowed = false, timeout = true))
    }

    @Test fun chooseAnotherSourceAfterFailurePreservesIntentAndDeduplicatesOptions() {
        val failed = current.copy(startupFallbackTried = true)
        assertNull(fail(failed))
        val opened = OpenedVideo(source("first").entry, "stream")
        val switch = FireTvFailureRecovery.SourceSwitch(failed, "old", "first", failed = true)
        val movie = switch.resolved(opened)
        assertEquals("stream", movie.videoUrl)
        assertEquals("old", movie.resumeSource)
        assertEquals(listOf("old", "second"), movie.sourceOptions.map { it.locator })
        assertTrue(movie.startupFallbackTried)
        for (wanted in listOf(true, false)) {
            val handoff = switch.handoff(movie, 300L, 5000L,
                1.25, failed = true, wanted = wanted, running = false)
            assertEquals(VideoHandoff(0L, 5000L, !BuildConfig.FIRE_TV || !wanted, 1.25), handoff)
        }
    }

    @Test fun sameSourceRetainsPositionAndOrdinarySwitchUsesRunningState() {
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "old", failed = false)
        val movie = switch.resolved(OpenedVideo(source("old").entry, "fresh"))
        for (running in listOf(true, false)) {
            assertEquals(VideoHandoff(300L, 5000L, !running, 1.25),
                switch.handoff(movie, 300L, 5000L, 1.25,
                    failed = false, wanted = !running, running = running))
        }
    }

    @Test fun failedManualReplacementOffersRecoveryAgainOnlyOnFireTv() {
        val failure = ProviderFailure("File unavailable")
        val ordinary = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = false)
        assertNull(recovery.recoveryMessage(null, ordinary, failure))
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = true)
        assertEquals(if (BuildConfig.FIRE_TV) "File unavailable" else null,
            recovery.recoveryMessage(null, switch, failure))
        assertEquals(if (BuildConfig.FIRE_TV) "Orbit could not open this source." else null,
            recovery.recoveryMessage(null, switch, IllegalStateException("internal details")))
    }

    @Test fun anotherChoiceCanResolveAfterManualFailureWithoutRepeatingAutomaticFallback() {
        val failed = current.copy(startupFallbackTried = true)
        val first = FireTvFailureRecovery.SourceSwitch(failed, "old", "first", failed = true)
        val dialog = recovery.recoveryMessage(null, first, ProviderFailure("Unavailable"))
        assertEquals(BuildConfig.FIRE_TV, dialog != null)
        if (dialog != null) {
            val second = FireTvFailureRecovery.SourceSwitch(failed, "old", "second", failed = true)
            val movie = second.resolved(OpenedVideo(source("second").entry, "replacement"))
            assertEquals("second", movie.sourceKey)
            assertNull(fail(movie))
        }
    }

    @Test fun cancelFileChoiceRestoresPlaybackErrorOnlyOnFireTv() {
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = true)
        assertEquals(if (BuildConfig.FIRE_TV) "Playback failed" else null,
            recovery.chooseFileCancelRecovery(null, switch, "Playback failed"))
    }

    @Test fun cancelFileChoiceUsesSafeMessageForMissingOrBlankError() {
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = true)
        for (error in listOf(null, "", "   ")) {
            assertEquals(if (BuildConfig.FIRE_TV) "Orbit could not open this source." else null,
                recovery.chooseFileCancelRecovery(null, switch, error))
        }
    }

    @Test fun cancelFileChoicePreservesAutomaticFallbackError() {
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = true)
        assertEquals("Startup failed", recovery.chooseFileCancelRecovery("Startup failed", null, null))
        assertEquals("Startup failed", recovery.chooseFileCancelRecovery("Startup failed", switch, "Later error"))
    }

    @Test fun cancelOrdinaryFileChoiceJustDismisses() {
        val switch = FireTvFailureRecovery.SourceSwitch(current, "old", "first", failed = false)
        assertNull(recovery.chooseFileCancelRecovery(null, switch, "Unrelated error"))
        assertNull(recovery.chooseFileCancelRecovery(null, null, null))
    }

    @Test fun retryUnpausesPreparedPlayerAndOtherwiseKeepsOriginalHandoff() {
        fun retry(prepared: Boolean, seeking: Boolean) =
            recovery.retryHandoff(current, prepared, seeking, 600L, 5000L, 1.5)
        val resumed = VideoHandoff(600L, 5000L, false, 1.5)
        assertEquals(resumed, retry(true, false))
        assertEquals(if (BuildConfig.FIRE_TV) resumed else current.handoff, retry(true, true))
        assertSame(current.handoff, retry(false, false))
        assertSame(current.handoff, retry(false, true))
    }
}
