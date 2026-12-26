package com.example.orbittv

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvMotionSpringTest {
    @Test fun acquisitionPeakAndRestAreBoundedAcrossFrameRates() {
        for (hz in intArrayOf(24, 30, 50, 60, 90, 120)) {
            val spring = TvMotionSpring()
            spring.retarget(1f)
            var first90 = -1L
            var settled = -1L
            var peak = 0f
            for (frame in 0..hz) {
                val nanos = frame * 1_000_000_000L / hz
                spring.retarget(1f)
                val more = spring.advance(nanos)
                peak = maxOf(peak, spring.value)
                if (first90 < 0 && spring.value >= .9f) first90 = nanos / 1_000_000L
                if (!more) {
                    settled = nanos / 1_000_000L
                    break
                }
            }
            assertTrue("90% at " + hz + "Hz", first90 in 100L..180L)
            assertTrue("peak at " + hz + "Hz", peak in 1.01f..1.025f)
            assertTrue("settled at " + hz + "Hz", settled in 180L..320L)
            assertFalse(spring.active)
            assertEquals(1f, spring.value, 0f)
            assertEquals(0f, spring.velocity, 0f)
        }
    }

    @Test fun releasePreservesPositionAndVelocityThenReturnsToRest() {
        val spring = TvMotionSpring(1f)
        spring.retarget(0f)
        spring.advance(0L)
        spring.advance(40_000_000L)
        val position = spring.value
        val speed = spring.velocity
        assertTrue(speed < 0f)
        spring.retarget(1f)
        assertEquals(position, spring.value, 0f)
        assertEquals(speed, spring.velocity, 0f)
        spring.advance(41_000_000L)
        assertTrue(spring.value < position)
        for (frame in 1..20) spring.advance(41_000_000L + frame * 16_000_000L)
        assertFalse(spring.active)
        assertEquals(1f, spring.value, 0f)
    }

    @Test fun repeatedAndStaleFramesAreInertAndLateFramesAreBounded() {
        val spring = TvMotionSpring()
        spring.retarget(1f)
        spring.advance(1_000_000L)
        spring.advance(101_000_000L)
        val afterGap = spring.value
        assertTrue(afterGap in 0.25f..0.5f)
        spring.advance(101_000_000L)
        spring.advance(7L)
        assertEquals(afterGap, spring.value, 0f)
        assertFalse(spring.advance(901_000_000L))
        assertEquals(1f, spring.value, 0f)
    }

    @Test fun rapidReversalsAndBadInputsStayFiniteAndCancelImmediately() {
        val spring = TvMotionSpring(Float.NaN)
        for (frame in 0..180) {
            spring.retarget(if (frame % 7 < 3) 2f else -1f)
            spring.retarget(Float.NaN)
            spring.advance(frame * 16_666_667L)
            assertTrue(spring.value in -.025f..1.025f)
            assertTrue(abs(spring.velocity) <= 16f)
        }
        spring.snap(0f)
        assertFalse(spring.advance(9_000_000_000L))
        assertEquals(0f, spring.velocity, 0f)
        assertEquals(0f, spring.value, 0f)
    }
}
