package com.example.orbittv

import android.app.AlertDialog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvDialogTest {
    @Test fun positiveAloneUsesActiveInkAndPrimaryPress() {
        for (role in listOf(AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE, AlertDialog.BUTTON_NEUTRAL)) {
            val action = TvDialogAction(role)
            val primary = role == AlertDialog.BUTTON_POSITIVE
            assertEquals(primary, action.primary)
            assertEquals(if (primary) TvPillColors.ink else OrbitStyle.text, action.ink)
            val colors = TvPressColors(action.primary, TvPressColors.actionOriginal(action.primary))
            assertEquals(if (primary) 0xff256354.toInt() else 0xff2b4d44.toInt(), colors.resolve(true))
            assertEquals(if (primary) 0xff294652.toInt() else 0xff23303c.toInt(), colors.resolve(false))
        }
    }

    @Test fun horizontalFocusStaysInVisibleRowWithoutWrapping() {
        assertEquals(1, tvDialogNeighbor(0, 3, true))
        assertEquals(2, tvDialogNeighbor(1, 3, true))
        assertEquals(0, tvDialogNeighbor(1, 2, false))
        assertEquals(-1, tvDialogNeighbor(0, 2, false))
        assertEquals(-1, tvDialogNeighbor(1, 2, true))
        assertEquals(-1, tvDialogNeighbor(0, 1, true))
        assertEquals(-1, tvDialogNeighbor(-1, 0, false))
    }

    @Test fun horizontalEdgesConsumeKeysWithoutMovingFocus() {
        val moves = mutableListOf<Int>()
        assertTrue(moveTvDialogFocus(0, 3, false) { moves.add(it) })
        assertTrue(moveTvDialogFocus(2, 3, true) { moves.add(it) })
        assertTrue(moveTvDialogFocus(0, 1, true) { moves.add(it) })
        assertTrue(moveTvDialogFocus(0, 1, false) { moves.add(it) })
        assertFalse(moveTvDialogFocus(-1, 0, true) { moves.add(it) })
        assertTrue(moves.isEmpty())
        assertTrue(moveTvDialogFocus(0, 3, true) { moves.add(it) })
        assertEquals(listOf(1), moves)
    }

    @Test fun selectedAndDropdownSubtitleOptionsShareTvTextStyle() {
        assertEquals(OrbitStyle.text, TvSubtitleOptionStyle.color)
        assertEquals(18f, TvSubtitleOptionStyle.size, 0f)
    }

    @Test fun replacementWindowPreventsDeferredHostFocus() {
        assertFalse(shouldRestoreTvFocus(hostWindowFocused = false, hasValidFocus = false))
        assertFalse(shouldRestoreTvFocus(hostWindowFocused = false, hasValidFocus = true))
        assertFalse(shouldRestoreTvFocus(hostWindowFocused = true, hasValidFocus = true))
        assertTrue(shouldRestoreTvFocus(hostWindowFocused = true, hasValidFocus = false))
    }

    @Test fun tvLabelsAndControlsUseReadableSizes() {
        assertEquals(16f, orbitTvTextSize(14), 0f)
        assertEquals(18f, orbitTvTextSize(16), 0f)
    }
}
