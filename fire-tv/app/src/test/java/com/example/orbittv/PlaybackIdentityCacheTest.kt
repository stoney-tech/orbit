package com.example.orbittv

import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class PlaybackIdentityCacheTest {
    private val film = MediaEntry("content://fixture/1", "Orbit Film (2026)", false)
    private val file = MediaEntry("content://fixture/2", "", false, originalName = "Orbit.Film.2026.mkv")
    private val rail = listOf(film, file)

    @Test fun storedIdentityTakesPrecedence() {
        val stored = VideoIdentity("Stored", 2001, tmdb = 123)
        val entry = file.copy(videoIdentity = stored)
        assertSame(stored, entry.playbackIdentity())
        assertSame(stored, entry.playbackIdentity())
    }

    @Test fun originalNameAndTitleResultsAreReused() {
        for (entry in rail) {
            val identity = entry.playbackIdentity()
            assertEquals(VideoIdentity("Orbit Film", 2026), identity)
            assertSame(identity, entry.playbackIdentity())
        }
    }

    @Test fun seriesKeySuppliesMissingImdbId() {
        val entry = film.copy(seriesKey = "tt0123456:movie")
        val identity = entry.playbackIdentity()
        assertEquals("tt0123456", identity?.imdb)
        assertSame(identity, entry.playbackIdentity())
    }

    @Test fun unparseableResultReplacesTheSentinelAndCopiesStartFresh() {
        // Two null returns alone cannot distinguish a cache hit from two parses.
        val field = MediaEntry::class.java.getDeclaredField("cachedIdentity").apply { isAccessible = true }
        val entry = film.copy(title = "")
        val unparsed = field.get(entry)
        assertNotNull(unparsed)
        assertNull(entry.playbackIdentity())
        assertNull(field.get(entry))
        assertNull(entry.playbackIdentity())
        assertSame(unparsed, field.get(entry.copy()))
    }

    @Test fun copiesRecomputeFromChangedInputs() {
        val original = requireNotNull(file.playbackIdentity())
        assertNotSame(original, file.copy().playbackIdentity())
        assertEquals(2002, file.copy(originalName = "Fresh.Movie.2002.mp4").playbackIdentity()?.year)
        assertEquals(2026, film.playbackIdentity()?.year)
        assertEquals(2002, film.copy(title = "Fresh Movie (2002)").playbackIdentity()?.year)
        val stored = VideoIdentity("Stored", 2001)
        val withStored = film.copy(videoIdentity = stored)
        assertSame(stored, withStored.playbackIdentity())
        assertEquals(2026, withStored.copy(videoIdentity = null).playbackIdentity()?.year)
    }

    @Test fun parsingDoesNotChangeValueEqualityOrHashCode() {
        val copy = film.copy()
        val hash = film.hashCode()
        assertEquals(copy, film)
        film.playbackIdentity()
        assertEquals(copy, film)
        assertEquals(hash, film.hashCode())
        assertEquals(copy.hashCode(), film.hashCode())
    }

    @Test fun coldAndCachedIdentitiesProduceTheSameContinuationKeys() {
        val stored = film.copy(uri = "content://fixture/3",
            videoIdentity = VideoIdentity("Orbit Film", 2026, imdb = "tt0123456"))
        val entries = rail + stored
        val expected = entries.associate { it.id to "tt0123456:movie" }
        assertEquals(expected, continueWatchingKeys(entries))
        assertEquals(expected, continueWatchingKeys(entries))
    }

    @Test fun freshEqualRequestsHitButChangedEntriesOrLibraryMiss() {
        val fresh = rail.map { it.copy() }
        assertNotSame(rail, fresh)
        assertEquals(ContinuationLookup.HIT, continuationLookup(rail, rail, rail, fresh, cacheRail = true))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, rail, rail, rail.reversed(), cacheRail = true))
        assertEquals(ContinuationLookup.REPLACE,
            continuationLookup(rail, rail, rail, listOf(film.copy(title = "Changed"), file), cacheRail = true))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, rail, fresh, rail, cacheRail = true))
    }

    @Test fun lookupIntentIsIndependentOfRailSize() {
        val one = listOf(film)
        val other = listOf(file)
        assertEquals(ContinuationLookup.HIT, continuationLookup(rail, one, rail, listOf(film.copy()), cacheRail = false))
        assertEquals(ContinuationLookup.BYPASS, continuationLookup(rail, one, rail, other, cacheRail = false))
        assertEquals(ContinuationLookup.BYPASS, continuationLookup(rail, one, rail.toList(), one, cacheRail = false))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, one, rail, other, cacheRail = true))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, rail, rail, one, cacheRail = true))
    }

    private inner class TestIndex : ContinuationIndex() {
        val cutoffs = mutableMapOf<String, Long>()
        override fun storedEntries() = rail
        override fun progress(entry: MediaEntry) = 1L
        override fun updated(entry: MediaEntry) = if (entry == film) 30L else 20L
        override fun readCutoff(alias: String) = cutoffs[alias] ?: -1L
        override fun writeCutoff(aliases: Set<String>, through: Long) {
            aliases.forEach { cutoffs[it] = through }
        }
    }

    @Test fun isContinuingBypassesWithoutEvictingSingleOrMultiItemRails() {
        for (requested in listOf(listOf(film), rail)) {
            val index = TestIndex()
            assertEquals(listOf(film), index.continueWatching(requested))
            val cached = index.continuationGroups(requested, cacheRail = true)
            assertTrue(index.isContinuing(file))
            index.cutoffs[file.id] = 20L
            assertFalse(index.isContinuing(file))
            assertSame(cached, index.continuationGroups(requested, cacheRail = true))
        }
    }

    @Test fun hideBypassesAndWritesLatestGroupCutoffWithoutEvictingTheRail() {
        for (requested in listOf(listOf(film), rail)) {
            val index = TestIndex()
            index.continueWatching(requested)
            val cached = index.continuationGroups(requested, cacheRail = true)
            index.hideContinueWatching(file)
            assertEquals(30L, index.cutoffs[film.id])
            assertEquals(30L, index.cutoffs[file.id])
            assertTrue(index.continueWatching(requested).isEmpty())
            assertSame(cached, index.continuationGroups(requested, cacheRail = true))
            index.cutoffs[film.id] = 40L
            index.hideContinueWatching(file)
            assertEquals(40L, index.cutoffs[file.id])
        }
    }

    @Test fun concurrentFirstReadsPublishOneIdentityOrNull() {
        val workers = 6
        val pool = Executors.newFixedThreadPool(workers)
        try {
            for (entry in listOf(file, film.copy(title = ""))) {
                val start = CyclicBarrier(workers)
                val futures = List(workers) {
                    pool.submit<VideoIdentity?> {
                        start.await(10, TimeUnit.SECONDS)
                        entry.playbackIdentity()
                    }
                }
                val expected = if (entry === file) VideoIdentity("Orbit Film", 2026) else null
                val results = futures.map { it.get(15, TimeUnit.SECONDS) }
                for (result in results) {
                    assertEquals(expected, result)
                    assertSame(results.first(), result)
                }
            }
        } finally {
            pool.shutdownNow()
        }
    }
}
