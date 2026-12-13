package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

class StreamDiscoveryTest {
    @Test fun rankedTitlePreservesTypeAndKeepsSameNameRemakesDistinct() {
        val rank = NetflixRank(LocalDate.of(2026, 11, 22), false, 1, "Café: The Return", null)
        val original = CatalogueItem(10, false, "Cafe - The Return", "", 2008, null)
        val remake = CatalogueItem(11, false, "Café: The Return", "", 2026, null)
        val series = CatalogueItem(10, true, rank.title, "", 2026, null)
        assertEquals(listOf(original, remake), rank.exactMatches(listOf(original, series, remake, remake)))
    }

    @Test fun netflixAuthorCreditMatchesTheExactGrinchFilmAlias() {
        val animated = CatalogueItem(360920, false, "The Grinch", "", 2018, null)
        val liveAction = CatalogueItem(8871, false, "How the Grinch Stole Christmas", "", 2000, null)
        val titleCollision = CatalogueItem(360920, true, "The Grinch", "", 2018, null)
        val extraWords = CatalogueItem(10, false, "The Grinch and Friends", "", 2018, null)
        for (credit in listOf("Dr. Seuss'", "Dr. Seuss’", "Dr. Seuss's", "Dr. Seuss’s")) {
            val rank = NetflixRank(LocalDate.of(2026, 12, 6), false, 3, "$credit The Grinch", null)
            assertEquals(emptyList<CatalogueItem>(), rank.exactMatches(listOf(animated)))
            assertEquals("The Grinch", rank.catalogueAliasQuery)
            assertEquals(listOf(animated),
                rank.exactAliasMatches(listOf(liveAction, titleCollision, extraWords, animated, animated)))
        }
    }

    @Test fun netflixAliasesRetainAmbiguousEditionsAndCanonicalTitles() {
        val rank = NetflixRank(LocalDate.of(2026, 12, 6), false, 3, "Dr. Seuss' The Grinch", null)
        val localized = CatalogueItem(360920, false, "El Grinch", "", 2018, null).apply { originalTitle = "The Grinch" }
        val alternateEdition = CatalogueItem(101, false, "Dr. Seuss’ The Grinch", "", 2026, null)
        val candidates = listOf(localized, alternateEdition)
        assertEquals(listOf(alternateEdition), rank.exactMatches(candidates))
        assertEquals(candidates, rank.exactAliasMatches(candidates))
        assertEquals("El Grinch", localized.title)
    }

    @Test fun ordinaryRankedTitlesDoNotRequestAnAlias() {
        val rank = NetflixRank(LocalDate.of(2026, 12, 6), false, 4, "The Peanuts Movie", null)
        val film = CatalogueItem(227973, false, "The Peanuts Movie", "", 2015, null)
        assertNull(rank.catalogueAliasQuery)
        assertEquals(emptyList<CatalogueItem>(), rank.exactAliasMatches(listOf(film)))
        assertEquals(listOf(film), rank.exactMatches(listOf(film)))
    }

    @Test fun chartsKeepOnlyVerifiedUnitedStatesRanksFromLatestWeek() {
        val data = listOf(
            listOf("country_name", "country_iso2", "week", "category", "weekly_rank", "show_title", "season_title"),
            listOf("United States", "US", "2026-11-01", "Films", "1", "Old movie", "N/A"),
            listOf("United States", "US", "2026-11-22", "TV", "1", "A Mystery", "A Mystery: Season 2"),
            listOf("United States", "US", "2026-11-22", "Films", "1", "New movie", "N/A"),
            listOf("United States", "US", "2026-11-22", "Films", "3", "A third movie", "N/A"),
            listOf("United States", "US", "2026-11-22", "Films", "10", "Last movie", "N/A"),
            listOf("United States", "US", "2026-11-22", "Films", "11", "Invalid rank", "N/A"),
            listOf("Canada", "CA", "2026-11-29", "TV", "1", "Canada chart", "N/A"),
            listOf("United States", "US", "2026-11-08", "TV", "3", "Old show", "N/A"),
        ).joinToString("\n") { it.joinToString("\t") }
        val ranks = parseNetflixChart(data.reader())
        assertEquals(listOf(1, 3, 10, 1), ranks.map(NetflixRank::rank))
        assertEquals(listOf("New movie", "A third movie", "Last movie", "A Mystery"), ranks.map(NetflixRank::title))
        assertEquals("A Mystery: Season 2", ranks.last().season)
        assertEquals(setOf(LocalDate.of(2026, 11, 22)), ranks.map(NetflixRank::week).toSet())
    }

    @Test fun recommendationsPreferViewingHistoryAndKeepMovieAndTvGenreIdentifiersSeparate() {
        val thriller = CatalogueGenre(4, "Thriller", false)
        val animation = CatalogueGenre(8, "Animation", false)
        val comedy = CatalogueGenre(4, "Comedy", true)
        val candidates = listOf(CatalogueItem(10, false, "Film", "", null, null, genreIds = setOf(4)))
        val available = listOf(thriller, animation, comedy)
        val history = listOf(true to setOf(4), false to setOf(8))
        val recommended = recommendationGenres(available, history, candidates)
        assertEquals(listOf(comedy, animation), recommended)
        assertFalse(recommended.contains(thriller))
        assertEquals(listOf(thriller), recommendationGenres(available, emptyList(), candidates))
    }
}
