package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class TerrainSurfaceBudgetTest {
    @Test fun scalesTheWindowBufferAndRetainsItsAspect() {
        val low = TerrainSurfaceBudget.windowSize(1920, 1080, 0)
        val balanced = TerrainSurfaceBudget.windowSize(1920, 1080, 1)
        val high = TerrainSurfaceBudget.windowSize(1920, 1080, 2)
        assertEquals(TerrainSurfaceBudget.BufferSize(960, 540), low)
        assertEquals(TerrainSurfaceBudget.BufferSize(1286, 723), balanced)
        assertTrue(high.width > balanced.width && high.height > balanced.height)
        assertTrue(high.width < 1920 && high.height < 1080)
        for (size in listOf(low, balanced, high)) {
            assertTrue(size.width.toLong() * size.height <= TerrainSurfaceBudget.maxPixels)
            assertEquals(1920.0 / 1080.0, size.width.toDouble() / size.height, .005)
        }
        val phone = TerrainSurfaceBudget.windowSize(720, 1280, 2)
        assertEquals(TerrainSurfaceBudget.BufferSize(612, 1088), phone)
    }

    @Test fun capsFourKUpscalingAndDoesNotScaleFeedbackTwice() {
        for (tier in 0..2) {
            val size = TerrainSurfaceBudget.windowSize(3840, 2160, tier)
            assertTrue(size.width.toLong() * size.height <= TerrainSurfaceBudget.maxPixels)
            assertEquals(3840.0 / 2160.0, size.width.toDouble() / size.height, .005)
            assertEquals((size.height * .65f).let { Math.round(it) }, TerrainSurfaceBudget.feedbackHeight(size.height))
            assertEquals(size, TerrainSurfaceBudget.windowSize(3840, 2160, tier))
        }
        assertEquals(TerrainSurfaceBudget.BufferSize(1, 1), TerrainSurfaceBudget.windowSize(1, 1, 0))
        assertEquals(1, TerrainSurfaceBudget.feedbackHeight(1))
    }

    @Test fun selectsOnlyBoundedNonMultisampledTerrainConfigurations() {
        val preferred = TerrainSurfaceBudget.ConfigBits(8, 8, 8, 8, 16, 0, 0, 0)
        assertEquals(0, preferred.rank)
        assertTrue(requireNotNull(preferred.copy(depth = 24).rank) > requireNotNull(preferred.rank))
        assertTrue(requireNotNull(preferred.copy(alpha = 0).rank) > requireNotNull(preferred.rank))
        val packed = preferred.copy(depth = 24, stencil = 8)
        val stencilFree = preferred.copy(alpha = 0, depth = 24)
        assertTrue(requireNotNull(packed.rank) > requireNotNull(stencilFree.rank))
        assertTrue(requireNotNull(packed.copy(alpha = 0).rank) > requireNotNull(packed.rank))
        assertNull(packed.copy(samples = 4, sampleBuffers = 1).rank)
        assertNull(packed.copy(depth = 32).rank)
        assertNull(preferred.copy(samples = 4, sampleBuffers = 1).rank)
        assertNull(preferred.copy(stencil = 8).rank)
        assertNull(preferred.copy(depth = 0).rank)
        assertNull(preferred.copy(red = 10).rank)
        assertNull(preferred.copy(red = 5, green = 6, blue = 5).rank)
    }
}
