package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitTvLayoutTest {
    @Test fun lastControlRevealsTrailingCopyAndBottomPadding() {
        // A focus rectangle around the switch alone ends before the helper text.
        val top = 610
        val bottom = top + 48 + 60
        val viewport = 480
        val scroll = OrbitTvLayout.settingsEndScroll(bottom, viewport, OrbitTvLayout.settingsBottomDp, top, 10)
        assertEquals(24, viewport - (bottom - scroll))
        assertTrue(top - scroll >= 10)
    }

    @Test fun longPluginTextCannotPushTheLastControlOffscreen() {
        assertEquals(90, OrbitTvLayout.settingsEndScroll(900, 400, 24, 100, 10))
        assertEquals(0, OrbitTvLayout.settingsEndScroll(300, 400, 24, 100, 10))
    }

    @Test fun transportClearsOverscanAndRespectsLargerSystemInsets() {
        val gap = OrbitTvLayout.transportGapDp
        assertEquals(16, OrbitTvLayout.transportInset(0, gap))
        assertEquals(16, OrbitTvLayout.transportInset(4, gap))
        assertEquals(40, OrbitTvLayout.transportInset(32, gap))
        assertEquals(80, OrbitTvLayout.transportInset(64, gap * 2))
    }

    @Test fun navigationScrimIsDarkerButStillTranslucentBlack() {
        val color = OrbitTvLayout.navigationScrim
        assertEquals(0, color and 0x00ffffff)
        assertTrue((color ushr 24) in 0x99..0xbf)
    }
}
