package com.example.orbittv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginSearchTest {
    @Test fun editedTextDropsAnOutstandingResponseBeforeAnotherSubmit() {
        assertFalse(currentPluginSearch(1, 1, "Dune", "Arrival"))
    }

    @Test fun clearedTextDropsAnOutstandingResponse() {
        assertFalse(currentPluginSearch(1, 1, "Dune", ""))
    }

    @Test fun editingBackCannotReviveAnInvalidatedSearch() {
        assertFalse(currentPluginSearch(1, 3, "Dune", "Dune"))
    }

    @Test fun currentResultsStillRenderForTrimmedSubmission() {
        assertTrue(currentPluginSearch(2, 2, "Dune", " Dune "))
    }
}
