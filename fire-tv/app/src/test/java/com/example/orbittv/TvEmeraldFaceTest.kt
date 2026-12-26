package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Test

class TvEmeraldFaceTest {
    @Test fun faceOnlyChangesForVividNonEmphasizedBrowsePanels() {
        for (role in GlassRole.entries) {
            val expected = when (role) {
                GlassRole.PLAYBACK, GlassRole.CAPTION -> null
                else -> 0xff233933.toInt()
            }
            assertEquals(expected, emeraldFaceBase(true, true, false, role))
            assertEquals(null, emeraldFaceBase(true, false, false, role))
            assertEquals(null, emeraldFaceBase(true, true, true, role))
            assertEquals(null, emeraldFaceBase(false, true, false, role))
        }
    }
}
