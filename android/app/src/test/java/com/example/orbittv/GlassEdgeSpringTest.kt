package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class GlassEdgeSpringTest {
    @Test fun boundedResponseReboundsAndSettlesAtThreeHundredMilliseconds() {
        val spring = GlassEdgeSpring()
        spring.trigger(1000L)
        assertEquals(0f, spring.displacement(1000L), .0001f)
        val samples = (0L..299L).map { spring.displacement(1000L + it) }
        assertTrue(samples.max() in .85f..1f)
        assertTrue(samples.min() in -.2f..-.01f)
        assertTrue(samples.all { abs(it) <= 1f })
        assertEquals(0f, spring.displacement(1300L), 0f)
        assertFalse(spring.active)
    }

    @Test fun samplingCadenceDoesNotChangeTheCurveAndRapidFocusDoesNotAccumulate() {
        val fast = GlassEdgeSpring()
        val slow = GlassEdgeSpring()
        fast.trigger(0L)
        slow.trigger(0L)
        for (t in 0L..110L step 8) fast.displacement(t)
        for (t in 0L..110L step 33) slow.displacement(t)
        assertEquals(fast.displacement(113L), slow.displacement(113L), .0001f)
        repeat(20) { fast.trigger(120L + it * 10L) }
        assertTrue(abs(fast.displacement(350L)) <= 1f)
        fast.cancel()
        assertEquals(0f, fast.displacement(351L), 0f)
        assertFalse(fast.active)
    }
}
