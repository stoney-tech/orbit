package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Test

class TvActivePillTest {
    @Test fun watchlistPressRequiresEnabledSavedAndPressedRegardlessOfFocus() {
        val required = savedWatchlistPressedState().toSet()
        assertEquals(setOf(android.R.attr.state_enabled, android.R.attr.state_selected, android.R.attr.state_pressed), required)
    }

    @Test fun savedWatchlistRetainsItsPillWithFocusButYieldsToPressAndDisable() {
        for (focused in listOf(false, true)) {
            val states = watchlistPillState(focused)
            assertEquals(true, android.R.attr.state_enabled in states)
            assertEquals(true, android.R.attr.state_selected in states)
            assertEquals(true, -android.R.attr.state_pressed in states)
            assertEquals(focused, android.R.attr.state_focused in states)
        }
    }

    @Test fun emeraldMixUsesPremultipliedBaseAndOpaqueRim() {
        val emerald = 0xff65e7c5.toInt()
        assertEquals(0xf720584a.toInt(), TvPillColors.fill(emerald, false))
        assertEquals(0xffa8f5e0.toInt(), TvPillColors.rim(emerald))
        assertEquals(0xfff7fffc.toInt(), TvPillColors.ink)
    }

    @Test fun reducedTransparencyIgnoresLiveAlpha() {
        assertEquals(0xff245347.toInt(), TvPillColors.fill(0x0065e7c5, true))
        for (color in listOf(0, -1, 0x40abcdef)) {
            assertEquals(255, TvPillColors.fill(color, true) ushr 24)
            assertEquals(255, TvPillColors.rim(color) ushr 24)
        }
    }

    @Test fun onlyActiveNonAutomotiveTvMusicControlsUsePills() {
        val flags = listOf(false, true)
        for (tv in flags) for (car in flags) for (primary in flags) for (selected in flags) {
            assertEquals(tv && !car && (primary || selected), TvPillColors.music(tv, car, primary, selected))
        }
    }
}
