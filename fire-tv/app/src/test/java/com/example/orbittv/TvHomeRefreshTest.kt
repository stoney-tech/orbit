package com.example.orbittv

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TvHomeRefreshTest {
    private val movie = CatalogueItem(1, false, "First", "Story", 2025, "/art", "/poster", setOf(5))
    private val show = movie.copy(id = 2, series = true, title = "Second")
    private val home = TvHomeSnapshot(featured = movie, movies = listOf(movie), series = listOf(show),
        trending = listOf(movie), categories = listOf(CatalogueGenre(5, "Drama", false)))

    @Test fun firstLoadBuildsEvenAnEmptyPage() {
        assertTrue(needsTvHomeRender(null, TvHomeSnapshot()))
    }

    @Test fun equivalentNetworkResultsKeepTheCachedPage() {
        val delivered = home.copy(featured = movie.copy(), movies = listOf(movie.copy()),
            series = listOf(show.copy()), trending = listOf(movie.copy()),
            categories = home.categories.map { it.copy() })
        assertFalse(needsTvHomeRender(home, delivered))
    }

    @Test fun leavingHomeOrReplacingTheShellInvalidatesThePreviousRender() {
        var rendered: TvHomeSnapshot? = home
        assertFalse(needsTvHomeRender(rendered, home))
        rendered = null
        assertTrue(needsTvHomeRender(rendered, home))
    }

    @Test fun changedHeroOrCatalogueRebuildsEvenForTheSameRoutes() {
        assertTrue(needsTvHomeRender(home, home.copy(featured = movie.copy(description = "New"))))
        assertTrue(needsTvHomeRender(home, home.copy(movies = listOf(movie.copy(poster = "/new")))))
        assertTrue(needsTvHomeRender(home, home.copy(series = emptyList())))
        assertTrue(needsTvHomeRender(home, home.copy(trending = listOf(show, movie))))
        assertTrue(needsTvHomeRender(home, home.copy(categories = emptyList())))
        assertTrue(needsTvHomeRender(home, home.copy(personalized = true)))
    }

    @Test fun continueWatchingTracksProgressAndLateArtwork() {
        val entry = MediaEntry("video", "First", false)
        val card = TvHomeSnapshot.ContinueCard(entry, null, 15, 25)
        val before = home.copy(featured = null, continuing = listOf(card))
        assertFalse(needsTvHomeRender(before, before.copy(continuing = listOf(card.copy()))))
        assertTrue(needsTvHomeRender(before, before.copy(continuing = listOf(card.copy(seconds = 16)))))
        assertTrue(needsTvHomeRender(before, before.copy(continuing = listOf(card.copy(match = movie)))))
        assertTrue(needsTvHomeRender(before, before.copy(continuing = emptyList())))
    }

    @Test fun loadingErrorAndAvailableActionAreVisible() {
        val loading = TvHomeSnapshot(emptyMessage = "Loading titles…")
        val failed = loading.copy(emptyMessage = "Unavailable")
        assertTrue(needsTvHomeRender(loading, failed))
        assertFalse(needsTvHomeRender(failed, failed.copy()))
        assertTrue(needsTvHomeRender(failed, failed.copy(browseTitles = true)))
    }

    @Test fun rankSelectionFallbackAndResolvedPosterMatter() {
        val rank = NetflixRank(LocalDate.of(2026, 1, 4), false, 1, "First", null)
        val series = rank.copy(series = true)
        assertEquals(listOf(rank), homeChartRanks(listOf(rank, series), false))
        assertEquals(listOf(rank), homeChartRanks(listOf(rank), true))
        assertTrue(hasHomeChartTabs(listOf(rank, series)))
        assertFalse(hasHomeChartTabs(listOf(rank)))
        val before = home.copy(netflix = listOf(rank to null))
        assertTrue(needsTvHomeRender(before, before.copy(netflix = listOf(rank to movie))))
    }

    @Test fun ratedShelfOrderAndWatchlistChangesRebuild() {
        val rated = home.copy(ratings = listOf(movie to 8.0, show to 8.0), watchlist = emptyList())
        assertTrue(needsTvHomeRender(rated, rated.copy(ratings = rated.ratings.reversed())))
        assertTrue(needsTvHomeRender(rated, rated.copy(watchlist = listOf(movie))))
    }
}
