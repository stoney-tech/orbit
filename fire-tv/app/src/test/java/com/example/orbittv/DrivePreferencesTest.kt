package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DrivePreferencesTest {
    @Test fun storedDashboardOrderDiscardsUnknownValuesAndKeepsEveryPanel() {
        val ordered = DrivePreferences.ordered(DrivePanel.entries, "RECENT,PLAYER,RECENT,missing")
        assertEquals(listOf(DrivePanel.RECENT, DrivePanel.PLAYER, DrivePanel.PLAYLISTS), ordered)
    }

    @Test fun automaticAppearanceRespectsLocalHoursAndSystemChoice() {
        assertTrue(DrivePreferences.day("Day", true, 1))
        assertFalse(DrivePreferences.day("Night", false, 14))
        assertFalse(DrivePreferences.day("System appearance", true, 14))
        assertTrue(DrivePreferences.day("Automatic", true, 7))
        assertFalse(DrivePreferences.day("Automatic", false, 19))
    }
}
