package com.example.orbittv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvBrowseRimTest {
    @Test fun onlyVividDefaultNonEmphasizedRimsTurnWhite() {
        for (role in GlassRole.entries) {
            assertFalse(whiteBrowseRim(false, true, false, role, false))
            assertFalse(whiteBrowseRim(true, false, false, role, false))
            assertFalse(whiteBrowseRim(true, true, true, role, false))
            if (role == GlassRole.PLAYBACK) assertFalse(whiteBrowseRim(true, true, false, role, false))
            else assertTrue(whiteBrowseRim(true, true, false, role, false))
        }
    }

    @Test fun exemptMiniBarDoesNotExemptOtherDocks() {
        assertFalse(whiteBrowseRim(true, true, false, GlassRole.DOCK, true))
        assertTrue(whiteBrowseRim(true, true, false, GlassRole.DOCK, false))
    }
}
