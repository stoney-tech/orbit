package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class TvSearchOriginTest {
    @Test fun nestedPagesRequireTheirOwnSelection() {
        val pages = listOf("details", "catalogue", "tv-collection", "netflix-title", "plugin-title")
        for ((index, route) in pages.withIndex()) for (available in -1..4) {
            assertEquals(route, index == available, tvStreamSearchOrigin(route, available == 0,
                available == 1, available == 2, available == 3, available == 4))
        }
    }

    @Test fun noRecursiveOrCrossSectionReturn() {
        fun valid(page: String) = tvStreamSearchOrigin(page, true, true, true, true, true)
        for (page in listOf("home", "history", "watchlist", "browse", "plugin-library")) assertTrue(valid(page))
        for (page in listOf("library", "search", "queue", "settings")) assertFalse(valid(page))
    }
}
