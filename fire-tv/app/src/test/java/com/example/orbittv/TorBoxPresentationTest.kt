package com.example.orbittv

import java.util.concurrent.Executor
import org.junit.Assert.*
import org.junit.Test

class TorBoxPresentationTest {
    private fun file(name: String, folder: String = "", number: Long = 1, bytes: Long? = null) =
        TorBoxFile(TorBoxRef(1, TorBoxGroup.TORRENTS, 7, number), name, folder, bytes)

    private val poster = CatalogueItem(8, true, "Quiet Harbor", "", 2024, null, "/series.jpg")

    @Test fun dottedMovieReleaseBecomesACleanTitleAndBadges() {
        val release = "The.Man.with.the.Bag.2026.2160p.AMZN.WEB-DL.HDR.H.265.Master5"
        val row = TorBoxPresentation.from(file("$release.mkv", release, bytes = 13_950_000_000L))
        assertEquals("The Man with the Bag", row.title)
        assertEquals("The Man with the Bag (2026)", row.display)
        assertEquals(2026, row.year)
        assertEquals(listOf("2160p", "HDR", "H.265"), row.quality)
        assertEquals(listOf("MKV", "13.95 GB", "Torrents"), row.metadata)
        assertEquals(TorBoxArtKey("the man with the bag", 2026, false), row.key)
        assertEquals("TM", row.initials)
    }

    @Test fun bracketedMovieDoesNotMistakeHdripForHdr() {
        val row = TorBoxPresentation.from(file("Proxies (2026) HQ HDRip - 1080p - x264 - [Group].mp4"))
        assertEquals("Proxies", row.title)
        assertEquals(2026, row.year)
        assertEquals(listOf("1080p", "H.264"), row.quality)
        assertEquals("MP4", row.metadata.first())
    }

    @Test fun packKeepsExactFilesAndSharesOneSeriesLookupEvenWhilePending() {
        val folder = "Quiet.Harbor.2024.S01.1080p.WEB-DL"
        val files = listOf(file("Quiet.Harbor.S01E01.mkv", folder), file("S01E02.mkv", folder, 2))
        val pack = TorBoxPresentation.groups(files).single()
        assertEquals("Quiet Harbor", pack.title)
        assertEquals(listOf("S01E01", "S01E02"), pack.rows.map { it.episode })
        assertEquals(files, pack.rows.map { it.file })
        assertEquals(listOf(TorBoxArtKey("quiet harbor", 2024, true)), pack.rows.map { it.key }.distinct())
        val work = ArrayDeque<Runnable>()
        val requests = TorBoxPosters(Executor { work.addLast(it) }) { _, _ -> poster }
        val results = mutableListOf<CatalogueItem>()
        pack.rows.forEach { requests.request(it) { match -> results.add(match) } }
        assertEquals(1, work.size)
        work.removeFirst().run()
        assertEquals(listOf(poster, poster), results)
    }

    @Test fun bareEpisodeUsesFolderWithoutChangingEpisodeIdentity() {
        val row = TorBoxPresentation.from(file("S01E02.mkv", "Quiet.Harbor.2024.S01.720p.DV"))
        assertEquals("S01E02  ·  Quiet Harbor", row.display)
        assertEquals(VideoIdentity("Quiet Harbor", 2024, 1, 2), row.artwork)
        assertEquals(listOf("720p", "DV"), row.quality)
    }

    @Test fun cacheChecksSeriesYearAndAmbiguity() {
        val row = TorBoxPresentation.from(file("Quiet.Harbor.2024.S01E02.mkv"))
        val key = requireNotNull(row.key)
        val movie = poster.copy(id = 9, series = false)
        val remake = poster.copy(id = 10, year = 2025)
        assertEquals(poster, key.cachedPoster(listOf(movie, remake, poster, poster)))
        assertNull(key.copy(year = null).cachedPoster(listOf(poster, remake)))
        assertNull(key.cachedPoster(listOf(movie, remake, poster.copy(poster = null))))
    }

    @Test fun missingMetadataLeavesAnEmblemAndSkipsLookup() {
        val row = TorBoxPresentation.from(file(""))
        assertEquals("Untitled video", row.display)
        assertEquals("UV", row.initials)
        assertEquals(listOf("Torrents"), row.metadata)
        assertNull(row.key)
        var submitted = false
        TorBoxPosters(Executor { submitted = true }) { _, _ -> null }.request(row) {}
        assertFalse(submitted)
    }

    @Test fun unavailableArtworkIsNotRetriedAndCancelledPagesDoNotDeliver() {
        val row = TorBoxPresentation.from(file("Quiet.Harbor.2024.S01E02.mkv"))
        var attempts = 0
        var deliveries = 0
        val misses = TorBoxPosters(Executor { it.run() }) { _, _ -> attempts++; null }
        repeat(2) { misses.request(row) { deliveries++ } }
        assertEquals(1, attempts)
        val queued = ArrayDeque<Runnable>()
        val page = TorBoxPosters(Executor { queued.addLast(it) }) { _, _ -> attempts++; poster }
        page.request(row) { deliveries++ }
        page.cancel()
        queued.removeFirst().run()
        assertEquals(1, attempts)
        assertEquals(0, deliveries)
    }
}
