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
}
