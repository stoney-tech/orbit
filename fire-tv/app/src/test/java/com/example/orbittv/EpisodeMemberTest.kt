package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class EpisodeMemberTest {
    private val pilot = TitleIdentity("House", 2004, 1, 1, "tt0412142")
    private fun member(short: String, name: String, path: String, pack: String, hints: Boolean): TorBoxFile? {
        val label = JSONObject().put("id", 0).put("short_name", short).put("name", name).put("absolute_path", path)
        val item = JSONObject().put("id", 7).put("download_finished", true).put("name", pack)
            .put("files", JSONArray().put(label))
        return DirectProviders.torBoxVideos(listOf(item), TorBoxGroup.TORRENTS, TorBoxAccount(1, "fake-key"), hints)
            .files.singleOrNull()
    }
    private fun decision(leaf: String, folder: String = "House (2004) Season 1", parent: String? = null) =
        fileIdentity(leaf, folder, parent)?.let(pilot::playMatch)

    @Test fun genericLabelCannotHideTheNumberedMemberAndTheLeafCannotOverrideAContradiction() {
        for (hints in listOf(true, false)) {
            fun match(short: String, leaf: String, path: String = "", pack: String = "House (2004) Season 1") =
                member(short, leaf, path, pack, hints)?.identity?.let(pilot::playMatch)
            for (title in listOf("House", "House M.D.", "House MD")) for (code in listOf("S01E01", "S1E1", "1x01"))
                assertEquals(PlayMatch.VERIFIED, match("Pilot.mkv", "$title.$code.mkv"))
            assertEquals(PlayMatch.VERIFIED, match("E01.mkv", "", "House (2004)/Season 01/E01.mkv", "Collection"))
            assertEquals(PlayMatch.VERIFIED, match("Pilot.mkv", "", "House 2004/Season 1/S01E01 - Pilot.mkv", "Collection"))
            assertNull(match("House.S01E01.mkv", "House.S01E02.mkv"))
            assertNull(match("S01E01.mkv", "Full.House.S01E01.mkv"))
            assertNull(match("House.S01E01.mkv", "", "Season 02/House.S01E01.mkv"))
            assertNull(match("S01E01.mkv", "S01E01.srt"))
            assertNull(match("S01E01.srt", "", ""))
        }
    }

    @Test fun directoryTitleNeedsAnExactIndependentMapping() {
        assertEquals(PlayMatch.VERIFIED, decision("Pilot.mkv", "House (2004) S01E01 - Pilot"))
        assertNull(decision("Pilot.mkv"))
        assertNull(decision("Pilot.mkv", "House (2004) S01E02 - Pilot"))
        assertNull(decision("Pilot.mkv", "House (2004) S01E01 - Another title"))
        assertNull(decision("01.mkv"))
        assertNull(decision("Episode 1.mkv", "House (2004) S01-S08"))
        assertEquals(PlayMatch.VERIFIED, decision("Episode 1.mkv", "House (2004) S01-S08", "Season 01"))
        assertEquals(PlayMatch.POSSIBLE, decision("House.S01E01.mkv", "House Season 1"))
    }

    @Test fun conflictingDatesIdsSeasonAndSupplementaryContentFailClosed() {
        for (leaf in listOf("S02E01.mkv", "S01E10.mkv", "S01E01-02.mkv", "S01E01.Extras.mkv",
            "S01E01.trailer.mkv", "S01E01.sample.mkv", "House.2004.S01E01.Trailer.1080p.mkv",
            "House.2004.S01E01.tt0412142.tt1111111.mkv", "House.of.Cards.S01E01.mkv",
            "Full.House.S01E01.mkv", "House.1986.S01E01.mkv"))
            assertNull(leaf, decision(leaf))
        for (context in listOf("Season 02", "House (2004) Season 1 tt1111111", "S01E02", "Extras"))
            assertNull(context, decision("S01E01.mkv", parent = context))
        assertNull(decision("E01.mkv", "House Season 01 (1986)"))
        assertEquals(PlayMatch.VERIFIED, decision("S01E01.tt0412142.mkv", "House Season 01"))
        assertEquals(PlayMatch.VERIFIED, decision("S01E01.mkv", "House Season 01 tt0412142"))
    }

    @Test fun bothRoutesSendExplicitOneBasedCoordinatesAndSameFiltersAsTheWorkingShape() {
        val title = pilot.copy()
        val direct = pilot.copy(imdb = resolvedCatalogueImdbId(JSONObject("""{"imdb_id":"tt0412142","external_ids":{}}""")))
        val request = orionSearchParameters(title)
        assertEquals(request, orionSearchParameters(direct))
        assertEquals("house", accountSearchQuery(direct))
        assertEquals("0412142", request["idimdb"])
        assertEquals(1, request["numberseason"])
        assertEquals(1, request["numberepisode"])
        assertEquals(request + mapOf("numberseason" to 2, "numberepisode" to 7),
            orionSearchParameters(pilot.copy(season = 2, episode = 7)))
    }

    @Test fun filenameCannotOverruleTheCatalogueOrDatedPack() {
        val target = VideoIdentity("Generated Show", 2004, 1, 1, "tt1234567", 41L).match
        fun match(leaf: String, folder: String = "") = fileIdentity(leaf, folder)?.let(target::playMatch)
        assertEquals(PlayMatch.VERIFIED, match("Generated Show 2004 [tmdb-41].S01E01.mkv"))
        assertNull(match("Generated Show 2004 [tmdb-42].S01E01.mkv"))
        assertNull(match("Generated Show 2004 [tmdb-41].S01E01.mkv", "Season 1 [tmdb-42]"))
        assertFalse(target.acceptsOrionEpisode("S01E01 [tmdb-42].mkv", true))
        assertNull(match("Generated.Show.2004.S01E01.2005.1080p.mkv"))
        assertNull(match("S01E01.2005.mkv", "Generated Show (2004)"))
        assertNull(match("S01E01.mkv", "Generated Show (2004) S02-S08"))
        assertEquals(PlayMatch.POSSIBLE, match("Generated.Show.S01E01.2004.mkv"))
    }

    @Test fun onlyCompletedEpisodeMissSummarizesReadyFiles() {
        val evidence = DiscoveryEvidence()
        val rows = List(24) { "Generated.2004.S02E03.mkv" } + List(11) { "PRIVATE_SENTINEL.mkv" } +
            "Generated.2004.S01E01-S01E10.mkv"
        val files = rows.map { checkNotNull(member("", it, "", "", false)) }
        evidence.accountRejections(pilot, files)
        assertNull(evidence.episodeMiss())
        evidence.accountFiles(files.size, 0, 0)
        val summary = checkNotNull(evidence.episodeMiss())
        assertTrue(summary, summary.startsWith("Different season (24)"))
        assertFalse(summary.contains("PRIVATE_SENTINEL") || summary.contains(".mkv"))
        evidence.accountFiles(1, 0, 1)
        assertNull(evidence.episodeMiss())
        val exact = DiscoveryEvidence()
        exact.accountFiles(1, 1, 0)
        assertNull(exact.episodeMiss())
    }

    @Test fun accountReasonsExposeCountsOnly() {
        val evidence = DiscoveryEvidence()
        val files = listOf("House.2004.S01E10.mkv", "House.2004.S02E01.mkv", "PRIVATE_SENTINEL.mkv")
            .mapNotNull { member("", it, "", "", false) }
        evidence.accountRejections(pilot, files)
        val details = evidence.details().joinToString()
        assertTrue(details.contains("Different season") && details.contains("Different episode"))
        assertFalse(details.contains("PRIVATE_SENTINEL") || details.contains(".mkv"))
    }
}
