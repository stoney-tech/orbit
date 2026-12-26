package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitScopeTest {
    @Test fun xboxAndFallingLinesKeepTheirExactControlsInDisplayOrder() {
        val xbox = listOf("Movement speed", "Audio sensitivity", "Brightness")
        val lines = listOf("Movement speed", "Audio sensitivity", "Audio smoothing", "Bass responsiveness",
            "Line thickness", "Brightness", "Glow intensity")
        for (tv in listOf(false, true)) {
            assertEquals(xbox, VisualAdjustment.available(MusicVisual.XBOX, tv).map { it.label })
            assertEquals(xbox, VisualAdjustment.available(MusicVisual.TUBES, tv).map { it.label })
            assertEquals(lines, VisualAdjustment.available(MusicVisual.LINES, tv).map { it.label })
        }
    }

    @Test fun automaticGainLiftsQuietInputButNeverAttenuates() {
        assertEquals(3f, OrbitScopeCore.scopeAgcGain(0f), .0001f)
        assertEquals(3f, OrbitScopeCore.scopeAgcGain(.1f), .0001f)
        assertEquals(2f, OrbitScopeCore.scopeAgcGain(.3f), .0001f)
        assertEquals(1f, OrbitScopeCore.scopeAgcGain(.9f), .0001f)
        // The envelope rises within a few frames and falls over about a second, so a loud hit is not pumped.
        assertTrue(OrbitScopeCore.scopeAgcRise(1f / 60f) > .2f)
        assertTrue(OrbitScopeCore.scopeAgcFall(1f / 60f) < .02f)
    }

    @Test fun nebulaIsGoneAndSavedChoicesMoveToTheOscilloscope() {
        assertEquals(listOf(MusicVisual.XBOX, MusicVisual.SCOPE, MusicVisual.LINES, MusicVisual.TUBES, MusicVisual.PLASMA_TERRAIN, MusicVisual.OBSIDIAN, MusicVisual.PRISM, MusicVisual.PHOSPHOR), MusicVisual.available(television = false))
        assertEquals(listOf(MusicVisual.XBOX, MusicVisual.LINES, MusicVisual.SCOPE, MusicVisual.TUBES, MusicVisual.PLASMA_TERRAIN, MusicVisual.OBSIDIAN, MusicVisual.PRISM, MusicVisual.PHOSPHOR), MusicVisual.available(television = true))
        for (television in listOf(false, true)) for (saved in listOf("Nebula", "nebula", "NEBULA", "Oscilloscope", "scope")) {
            assertEquals(MusicVisual.SCOPE, MusicVisual.saved(saved, television))
        }
        assertEquals(160, VisualAdjustment.THICKNESS.default(MusicVisual.SCOPE))
        assertEquals(VisualAdjustment.entries.filterNot { it == VisualAdjustment.SPEED || it == VisualAdjustment.BASS },
            VisualAdjustment.available(MusicVisual.SCOPE, television = false))
        // The TV no longer has the particle scope's "Pixel density" and "Particle speed" controls.
        assertEquals(VisualAdjustment.available(MusicVisual.SCOPE, television = false),
            VisualAdjustment.available(MusicVisual.SCOPE, television = true))
    }

    @Test fun ambientBackdropOnlyRedrawsWhenSomethingMoves() {
        assertNull(OrbitMotionView.ambientFrameDelay(drifting = false, cycling = false, speed = 1f, low = false))
        assertEquals(120L, OrbitMotionView.ambientFrameDelay(drifting = false, cycling = true, speed = 1f, low = false))
        assertEquals(50L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = 1f, low = false))
        assertEquals(80L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = 1f, low = true))
        assertEquals(200L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = .25f, low = false))
        assertEquals(120L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = true, speed = .25f, low = false))
        assertEquals(50L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = 2f, low = false))
        assertEquals(58L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = 1f, low = false, television = true))
        assertEquals(116L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = .5f, low = false, television = true))
        assertEquals(80L, OrbitMotionView.ambientFrameDelay(drifting = true, cycling = false, speed = 2f, low = true))
    }
}
