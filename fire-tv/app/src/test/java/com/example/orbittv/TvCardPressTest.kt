package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvCardPressTest {
    @Test fun pressWinsOverFocusAndReleasesToRestOnCancelOrDisable() {
        val enabled = android.R.attr.state_enabled
        val pressed = android.R.attr.state_pressed
        val focused = android.R.attr.state_focused
        fun matches(vararg states: Int) = TvCardPress.pressedState().all { it in states }

        assertTrue(matches(enabled, pressed, focused))
        assertTrue(matches(enabled, pressed))
        assertFalse(matches(enabled, focused))
        assertFalse(matches(enabled))
        assertFalse(matches(pressed, focused))
    }

    @Test fun reducedMotionSkipsScaleWithoutChangingThePressedSelector() {
        assertTrue(TvCardPress.animate(false, true, .5f))
        assertFalse(TvCardPress.animate(true, true, 1f))
        assertFalse(TvCardPress.animate(false, false, .5f))
        assertFalse(TvCardPress.animate(false, true, 0f))
        assertEquals(.97f, TvCardPress.pressedScale, 0f)
        assertEquals(1f, TvCardPress.restScale, 0f)
        assertEquals(setOf(android.R.attr.state_enabled, android.R.attr.state_pressed),
            TvCardPress.pressedState().toSet())
    }

    @Test fun shoulderTravelIsBoundedAndOptOutRemovesTheEffect() {
        for (strength in floatArrayOf(.01f, .5f, 1f)) {
            val contracted = TvCardPress.shoulderScale(0f, strength)
            assertTrue((1f - contracted) in 0.015f..0.035f)
            assertTrue((1f / contracted - 1f) in 0.02f..0.04f)
            assertEquals(1f, TvCardPress.shoulderScale(1f, strength), 0f)
            assertTrue(TvCardPress.shoulderScale(-1f, strength) >= .965f)
            assertTrue(TvCardPress.shoulderScale(2f, strength) <= 1.001f)
        }
        assertEquals(1f, TvCardPress.shoulderScale(0f, 0f), 0f)
        assertEquals(1f, TvCardPress.shoulderScale(0f, Float.NaN), 0f)
        assertFalse(TvCardPress.animate(false, true, Float.NaN))
    }
}
