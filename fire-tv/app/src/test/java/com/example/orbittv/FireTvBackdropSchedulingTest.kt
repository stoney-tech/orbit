package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FireTvBackdropSchedulingTest {
    @Test fun parkedTvCanvasLeavesTheBackgroundTimerRunning() {
        for (mode in listOf(MusicVisual.SCOPE, MusicVisual.LINES)) {
            assertTrue(OrbitMotionView.needsAmbientTimer(true, true, true, mode, false))
            assertFalse(OrbitMotionView.needsAmbientTimer(true, true, false, mode, false))
            assertFalse(OrbitMotionView.needsAmbientTimer(false, true, true, mode, false))
        }
        assertEquals(58L, OrbitMotionView.ambientFrameDelay(true, false, 1f, false, television = true))
        assertNull(OrbitMotionView.ambientFrameDelay(false, false, 1f, false, television = true))
    }

    @Test fun existingFrameSourcesDoNotGetDuplicateTimers() {
        assertFalse(OrbitMotionView.needsAmbientTimer(true, true, true, MusicVisual.XBOX, false))
        assertFalse(OrbitMotionView.needsAmbientTimer(true, false, false, MusicVisual.SCOPE, true))
        assertTrue(OrbitMotionView.needsAmbientTimer(true, false, false, MusicVisual.SCOPE, false))
    }
}
