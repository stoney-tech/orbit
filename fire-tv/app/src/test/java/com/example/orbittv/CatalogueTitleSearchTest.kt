package com.example.orbittv

import java.util.concurrent.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CatalogueTitleSearchTest {
    private val silo = CatalogueItem(101, true, "Silo", "", 2023, null)
    private val older = CatalogueItem(102, false, "Silo", "", 2009, null)
    private val unrelated = CatalogueItem(103, false, "Sand", "", 2023, null)

    @Test
    fun correctlySpelledSearchKeepsOrdinaryResultsWithExactTitleFirst() {
        val queries = mutableListOf<String>()
        val result = catalogueTitleSearch(" Silo ", emptyList(), fetch = {
            queries += it
            listOf(unrelated, silo)
        })
        assertEquals(listOf("Silo"), queries)
        assertEquals(listOf(silo, unrelated), result.titles)
        assertTrue(CatalogueSpelling.suggestions(result.ranked).isEmpty())
    }

    @Test
    fun retryKeepsOriginalQueryAndUsesOnlyCredibleCanonicalRows() {
        val queries = mutableListOf<String>()
        val result = catalogueTitleSearch("Sillo (2023) S02E04", emptyList(), fetch = {
            queries += it
            if (queries.size == 1) emptyList() else listOf(older, unrelated, silo)
        })
        assertEquals(listOf("Sillo", "silo"), queries)
        assertEquals("Sillo (2023) S02E04", result.query.original)
        assertEquals(2, result.query.season)
        assertEquals(4, result.query.episode)
        assertEquals(listOf(silo), CatalogueSpelling.suggestions(result.ranked))
        assertTrue(result.titles.isEmpty())
    }

    @Test
    fun cachedTranspositionAndRemakesNeedNoSecondQuery() {
        val queries = mutableListOf<String>()
        val result = catalogueTitleSearch("Siol", listOf(silo, older), fetch = {
            queries += it
            emptyList()
        })
        assertEquals(listOf("Siol"), queries)
        assertEquals(listOf(silo, older), CatalogueSpelling.suggestions(result.ranked))
    }

    @Test
    fun unavailableProviderDoesNotStartTheAlternateRequest() {
        val queries = mutableListOf<String>()
        val result = catalogueTitleSearch("Sillo", listOf(silo), fetch = {
            queries += it
            throw IllegalStateException("offline")
        })
        assertEquals(listOf("Sillo"), queries)
        assertEquals(listOf(silo), CatalogueSpelling.suggestions(result.ranked))
        assertEquals(1, result.warnings.size)
    }

    @Test
    fun identifierAndOfflineCatalogueKeepIndependentRequestBehaviour() {
        val requested = mutableListOf<String>()
        val offline = catalogueTitleSearch("Sillo", listOf(silo))
        assertEquals(listOf(silo), CatalogueSpelling.suggestions(offline.ranked))
        val identifier = catalogueTitleSearch("tt0123456", listOf(silo), fetch = {
            requested += it
            emptyList()
        })
        assertEquals(listOf("tt0123456"), requested)
        assertTrue(identifier.ranked.isEmpty())
    }

    @Test(expected = CancellationException::class)
    fun cancellationAbortsInsteadOfRetrying() {
        catalogueTitleSearch("Sillo", emptyList(), fetch = { throw CancellationException() })
    }
}
