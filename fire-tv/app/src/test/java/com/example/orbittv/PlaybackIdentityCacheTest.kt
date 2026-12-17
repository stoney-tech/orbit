package com.example.orbittv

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
        assertEquals(ContinuationLookup.HIT, continuationLookup(rail, rail, rail, fresh))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, rail, rail, rail.reversed()))
        assertEquals(ContinuationLookup.REPLACE,
            continuationLookup(rail, rail, rail, listOf(film.copy(title = "Changed"), file)))
        assertEquals(ContinuationLookup.REPLACE, continuationLookup(rail, rail, fresh, rail))
    }

    @Test fun pointLookupsBypassTheRailWithoutReplacingIt() {
        assertEquals(ContinuationLookup.BYPASS, continuationLookup(rail, rail, rail, listOf(file)))
        assertEquals(ContinuationLookup.BYPASS, continuationLookup(rail, rail, rail, emptyList()))
        assertEquals(ContinuationLookup.HIT, continuationLookup(rail, listOf(file), rail, listOf(file.copy())))
    }
}
