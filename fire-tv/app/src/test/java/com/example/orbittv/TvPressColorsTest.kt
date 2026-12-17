package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Test

class TvPressColorsTest {
    @Test fun settingsKeepTheirTranslucentPressAndRestoreOnThemeChange() {
        for (selected in listOf(false, true)) {
            val colors = TvPressColors(selected, 0x5449838b)
            assertEquals(if (selected) 0x54256354 else 0x542b4d44, colors.resolve(true))
            assertEquals(0x5449838b, colors.resolve(false))
        }
    }

    @Test fun opaqueActionsAndMusicRestoreTheirOwnOriginalColors() {
        for (original in listOf(0xff294652.toInt(), 0xff23303c.toInt(), 0xff2b4f58.toInt())) {
            assertEquals(0xff256354.toInt(), TvPressColors(true, original).resolve(true))
            assertEquals(0xff2b4d44.toInt(), TvPressColors(false, original).resolve(true))
            assertEquals(original, TvPressColors(true, original).resolve(false))
            assertEquals(original, TvPressColors(false, original).resolve(false))
        }
    }

    @Test fun onlyLuminousTvMusicOptsIn() {
        val flags = listOf(false, true)
        for (tv in flags) for (car in flags) for (lit in flags) {
            assertEquals(tv && !car && lit, TvPressColors.music(tv, car, lit))
        }
    }
}
