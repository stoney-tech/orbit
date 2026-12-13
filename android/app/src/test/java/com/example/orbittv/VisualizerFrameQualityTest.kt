package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Test

class VisualizerFrameQualityTest {
    @Test fun sustainedSlowFramesDegradeAndStableSixtyHertzRecovers() {
        val quality = VisualizerFrameQuality(2)
        fun xbox(frame: Float) = quality.update(MusicVisual.XBOX, VisualQuality.AUTO, frame)
        repeat(12) { assertEquals(2, xbox(.032f)) }
        repeat(60) { xbox(.032f) }
        assertEquals(1, xbox(1f / 60f))
        repeat(170) { assertEquals(1, xbox(1f / 60f)) }
        repeat(100) { xbox(1f / 60f) }
        assertEquals(2, xbox(1f / 60f))
    }

    @Test fun pausedFramesAndManualQualityKeepTheirSettings() {
        val quality = VisualizerFrameQuality(1)
        repeat(300) { assertEquals(1, quality.update(MusicVisual.NEBULA, VisualQuality.AUTO, 0f)) }
        repeat(100) {
            assertEquals(VisualQuality.entries.lastIndex - 1,
                quality.update(MusicVisual.LINES, VisualQuality.entries.last(), .06f))
        }
        assertEquals(1, quality.update(MusicVisual.LINES, VisualQuality.AUTO, 1f / 60f))
    }
}
