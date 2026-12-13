package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class TvCataloguePagingTest {
    @Test fun appendsInOrderAndDeduplicatesByTypedTitleIdentity() {
        val pager = TvCataloguePaging()
        val movie = title(7)
        val series = title(7, series = true)
        val first = checkNotNull(pager.begin())
        assertEquals(1, first.page)
        assertTrue(pager.accept(first, CatalogueBrowsePage(listOf(movie, series), hasNext = true)))

        val second = checkNotNull(pager.begin())
        assertEquals(2, second.page)
        assertTrue(pager.accept(second, CatalogueBrowsePage(listOf(movie.copy(title = "Repeat"), title(8)), hasNext = true)))
        assertSame(movie, pager.titles.first())

        val third = checkNotNull(pager.begin())
        assertEquals(3, third.page)
        assertTrue(pager.accept(third, CatalogueBrowsePage(listOf(title(9, series = true)), hasNext = false)))
        assertEquals(listOf("movie/7", "tv/7", "movie/8", "tv/9"), pager.titles.map(CatalogueItem::route))
        assertFalse(pager.hasMore)
        assertNull(pager.begin())
        assertNull(pager.begin(retry = true))
    }

    @Test fun canceledAndForeignRequestsCannotMutateTheActiveCollection() {
        val pager = TvCataloguePaging()
        val canceled = checkNotNull(pager.begin())
        assertTrue(pager.isLoading)
        assertNull(pager.begin())
        assertNull(pager.begin(retry = true))
        pager.cancel()

        val current = checkNotNull(pager.begin())
        assertEquals(canceled.page, current.page)
        val foreign = checkNotNull(TvCataloguePaging().begin())
        assertFalse(pager.accept(canceled, CatalogueBrowsePage(listOf(title(1)), hasNext = false)))
        assertFalse(pager.fail(foreign, "Foreign failure"))
        assertTrue(pager.isLoading)
        assertNull(pager.failure)
        assertTrue(pager.titles.isEmpty())
        assertTrue(pager.accept(current, CatalogueBrowsePage(listOf(title(2)), hasNext = false)))
        assertEquals(listOf("movie/2"), pager.titles.map(CatalogueItem::route))
    }

    @Test fun keepsLoadedCardsAndRetriesTheFailedPageExplicitly() {
        val pager = TvCataloguePaging()
        val first = checkNotNull(pager.begin())
        assertTrue(pager.accept(first, CatalogueBrowsePage(listOf(title(1)), hasNext = true)))
        val second = checkNotNull(pager.begin())
        assertTrue(pager.fail(second, "Unable to load titles"))
        assertEquals("Unable to load titles", pager.failure)
        assertEquals(listOf("movie/1"), pager.titles.map(CatalogueItem::route))
        assertTrue(pager.hasMore)
        assertNull(pager.begin())

        val retry = checkNotNull(pager.begin(retry = true))
        assertEquals(2, retry.page)
        assertNull(pager.failure)
        assertFalse(pager.fail(second, "Late failure"))
        assertTrue(pager.accept(retry, CatalogueBrowsePage(listOf(title(2)), hasNext = false)))
        assertEquals(listOf("movie/1", "movie/2"), pager.titles.map(CatalogueItem::route))
    }

    @Test fun pausesAnEmptyScanAndRetriesFromTheNextUnrequestedPage() {
        val pager = TvCataloguePaging()
        val first = checkNotNull(pager.begin())
        assertTrue(pager.accept(first, CatalogueBrowsePage(emptyList(), hasNext = true)))
        assertNull(pager.failure)

        val second = checkNotNull(pager.begin())
        assertEquals(2, second.page)
        assertTrue(pager.accept(second, CatalogueBrowsePage(emptyList(), hasNext = true)))
        assertTrue(pager.hasMore)
        assertTrue(pager.failure.orEmpty().isNotBlank())
        assertNull(pager.begin())

        val retry = checkNotNull(pager.begin(retry = true))
        assertEquals(3, retry.page)
        assertTrue(pager.accept(retry, CatalogueBrowsePage(listOf(title(1)), hasNext = true)))
        val fourth = checkNotNull(pager.begin())
        assertTrue(pager.accept(fourth, CatalogueBrowsePage(listOf(title(1)), hasNext = true)))
        assertNull(pager.failure)
        val fifth = checkNotNull(pager.begin())
        assertTrue(pager.accept(fifth, CatalogueBrowsePage(listOf(title(1)), hasNext = false)))
        assertFalse(pager.hasMore)
        assertNull(pager.failure)
        assertEquals(listOf("movie/1"), pager.titles.map(CatalogueItem::route))
    }

    private fun title(id: Long, series: Boolean = false) =
        CatalogueItem(id, series, "Title $id", "", 2026, null)
}
