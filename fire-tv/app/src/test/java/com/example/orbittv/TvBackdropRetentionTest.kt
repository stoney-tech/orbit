package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class TvBackdropRetentionTest {
    private var discards = 0
    private var invalidations = 0
    private val cache = TvBackdropRetention({ discards++ }, { invalidations++ })

    private fun frame(
        hardware: Boolean = true, fullscreen: Boolean = false, displayList: Boolean = true,
        width: Int = 1920, height: Int = 1080, style: TvAmbientStyle = TvAmbientStyle.AURORA,
        base: Int = 1, primary: Int? = null, secondary: Int? = null, accent: Int = 2,
        intensity: Float = 1f, phase: Double = 0.0, moving: Boolean = false
    ) = cache.pass(fullscreen, moving, hardware, displayList, width, height, style, base, primary,
        secondary, accent, intensity, phase)

    @Test fun preservesAmbientScopeAndOrbRequests() {
        assertEquals(58L, OrbitMotionView.ambientFrameDelay(true, false, 1f, false, true))
        assertEquals(116L, OrbitMotionView.ambientFrameDelay(true, false, .5f, false, true))
        assertEquals(42L, OrbitMotionView.scopeDelay(true, true, true))
        assertEquals(33L, OrbitMotionView.scopeDelay(true, true, false))
        assertEquals(90L, OrbitMotionView.scopeDelay(false, true, true))
        assertEquals(90L, OrbitMotionView.scopeDelay(true, false, false))
        assertEquals(32L, OrbitMotionView.orbDelay(true, 32L))
        assertEquals(60L, OrbitMotionView.orbDelay(true, 60L))
        assertNull(OrbitMotionView.orbDelay(false, 32L)) // Next animation frame.
    }

    @Test fun fullscreenSkipsBothPathsAndExitRecordsAgain() {
        assertEquals(BackdropPass.RECORD, frame())
        repeat(3) {
            assertEquals(BackdropPass.SKIP, frame(fullscreen = true))
            assertEquals(BackdropPass.SKIP, frame(hardware = false, fullscreen = true))
        }
        assertEquals(BackdropPass.RECORD, frame())
    }

    @Test fun zeroSpeedReusesUntilTheDisplayListIsLost() {
        assertEquals(BackdropPass.RECORD, frame())
        var phase = 0.0
        repeat(120) {
            phase = OrbitMotionView.nextBackdropPhase(phase, .016f, 0f, true)
            assertEquals(BackdropPass.REPLAY, frame(phase = phase))
        }
        assertEquals(BackdropPass.RECORD, frame(phase = phase, displayList = false))
    }

    @Test fun animatedBackdropAlwaysDrawsDirectly() {
        repeat(600) { i ->
            assertEquals(BackdropPass.DIRECT, frame(phase = i / 60.0, moving = true))
        }
    }

    @Test fun stationaryBackdropRecordsOncePerAccent() {
        for (color in 1..3) {
            assertEquals(BackdropPass.RECORD, frame(phase = 2.5, accent = color))
            repeat(120) { assertEquals(BackdropPass.REPLAY, frame(phase = 2.5, accent = color)) }
        }
    }

    @Test fun switchingMotionCannotReplayAnOldStationaryFrame() {
        assertEquals(BackdropPass.DIRECT, frame(phase = 1.0, moving = true))
        assertEquals(BackdropPass.RECORD, frame(phase = 1.0))
        assertEquals(BackdropPass.REPLAY, frame(phase = 1.0))
        // The first tick after resuming can have zero elapsed time.
        assertEquals(BackdropPass.DIRECT, frame(phase = 1.0, moving = true))
        assertEquals(BackdropPass.RECORD, frame(phase = 1.0))
        assertEquals(BackdropPass.DIRECT, frame(phase = 1.1, moving = true))
        assertEquals(BackdropPass.SKIP, frame(fullscreen = true, moving = true))
    }

    @Test fun everyRendererInputInvalidatesTheRecording() {
        fun change(next: () -> BackdropPass) {
            frame()
            assertEquals(BackdropPass.RECORD, next())
            assertEquals(BackdropPass.REPLAY, next())
        }
        change { frame(width = 1280) }
        change { frame(height = 720) }
        change { frame(style = TvAmbientStyle.STATIC_GRADIENT) }
        change { frame(base = 3) }
        change { frame(primary = 2) } // Same RGB, no longer follows accent.
        change { frame(secondary = 4) }
        change { frame(accent = 5) }
        change { frame(intensity = .99f) }
        change { frame(phase = 1.0) }
    }

    @Test fun reducedMotionPowerSaverAndVideoFreezeThePhase() {
        val moving = OrbitMotionView.ambientMotionAllowed(true, false, false)
        assertEquals(2.625, OrbitMotionView.nextBackdropPhase(2.5, .125f, 1f, moving), 0.0)
        frame(phase = 2.5)
        for (allowed in listOf(
            OrbitMotionView.ambientMotionAllowed(false, false, false),
            OrbitMotionView.ambientMotionAllowed(true, true, false),
            OrbitMotionView.ambientMotionAllowed(true, false, true)
        )) {
            cache.invalidate()
            val phase = OrbitMotionView.nextBackdropPhase(2.5, .125f, 1f, allowed)
            assertEquals(2.5, phase, 0.0)
            assertEquals(BackdropPass.RECORD, frame(phase = phase))
            assertEquals(BackdropPass.REPLAY, frame(phase = phase))
        }
    }

    @Test fun lateArtworkRequestsAnImmediateRedrawEvenWithFrozenTime() {
        frame()
        cache.artworkReady()
        assertEquals(1, invalidations)
        assertEquals(BackdropPass.RECORD, frame())
        assertEquals(BackdropPass.REPLAY, frame())
    }

    @Test fun screenOffAndDetachCancelAndReleaseBeforeResume() {
        var cancellations = 0
        repeat(2) {
            assertEquals(BackdropPass.RECORD, frame())
            cache.stop { cancellations++ }
        }
        assertEquals(2, cancellations)
        assertEquals(2, discards)
        assertEquals(BackdropPass.RECORD, frame())
    }

    @Test fun softwareAlwaysDrawsDirectly() {
        frame()
        repeat(3) { assertEquals(BackdropPass.DIRECT, frame(hardware = false)) }
    }
}
