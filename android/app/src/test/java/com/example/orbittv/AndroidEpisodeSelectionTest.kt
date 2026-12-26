package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AndroidEpisodeSelectionTest {
    private val target = VideoIdentity("Generated Show", 2004, 1, 1, tmdb = 41L)
    private val account = TorBoxAccount(1L, "fixture-secret")
    private val ref = TorBoxRef(1L, TorBoxGroup.TORRENTS, 42L, 7L)
    private val entry = MediaEntry(ref.toString(), "Generated Show", false, originalName = "E01.mkv", videoIdentity = target)
    private val selected = PlaybackCandidate(entry, PlayMatch.VERIFIED, false, listedByTorBox = true, bytes = 1_000L)

    private fun item(folder: String = "Generated Show (2004) Season 01", bytes: Long = 1_000L) =
        JSONObject().put("id", 42).put("name", folder).put("download_finished", true).put("files",
            JSONArray().put(JSONObject().put("id", 7).put("name", "E01.mkv").put("size", bytes)))

    @Test fun exactEpisodeAndCatalogueIdentityRemainRequired() {
        fun decision(file: String) = fileIdentity(file)?.let(target.match::playMatch)
        assertEquals(PlayMatch.VERIFIED, decision("Generated.Show.2004.S01E01-1080p.mkv"))
        assertEquals(PlayMatch.VERIFIED, decision("Generated Show 2004 [tmdb-41].S01E01.mkv"))
        assertNull(decision("Generated Show 2004 [tmdb-42].S01E01.mkv"))
        assertNull(decision("Generated Show 2004 S01E01-02.mkv"))
        assertNull(decision("Generated Show 2004 S01E01.1080p.Extras.mkv"))
        assertNull(decision("Different Show 2004 S01E01.mkv"))
        val show = TitleIdentity("House", 2004, 1, 1, "tt0412142")
        val alias = requireNotNull(fileIdentity("House.M.D.2004.S01E01.mkv"))
        assertEquals(PlayMatch.VERIFIED, show.playMatch(alias))
        assertNull(show.copy(imdb = "tt1111111").playMatch(alias))
    }

    @Test fun possibleEpisodeNeverBecomesVerifiedBecauseItIsLargeOrUnique() {
        val uncertain = selected.copy(match = PlayMatch.POSSIBLE, bytes = 900_000_000L)
        for (complete in listOf(true, false)) {
            assertEquals(listOf(uncertain), scopedFiles(target, listOf(uncertain), emptySet(), complete))
            val other = selected.copy(entry = entry.copy(uri = ref.copy(file = 3L).toString()))
            assertEquals(listOf(other), scopedFiles(target, listOf(uncertain, other), emptySet(), complete))
        }
    }

    @Test fun signedLinkAndRenewalReuseTheExactPinAndRejectChangedFiles() {
        val scope = RequestScope().apply { verifyPlaybackFile = episodeFileCheck(entry, selected) }
        val child = scope.child()
        assertNotNull(child.verifyPlaybackFile)
        var itemReads = 0
        fun check(row: JSONObject) = ref.requireAvailable(account, child.verifyPlaybackFile) { endpoint, args ->
            assertEquals("torrents/myitem", endpoint)
            assertEquals(mapOf("id" to 42L, "files" to true, "bypass_cache" to true), args)
            itemReads++
            JSONObject().put("data", row)
        }
        check(item())
        val duplicate = item().apply { getJSONArray("files").put(getJSONArray("files").getJSONObject(0)) }
        for (row in listOf(item("Generated Show (2004) Season 02"), item("Other Show (2004) Season 01"),
            item("Generated Show (1990) Season 01"), item(bytes = 999L), duplicate)) {
            assertEquals(ProviderProblem.FILE, assertThrows(ProviderFailure::class.java) { check(row) }.problem)
        }
        assertEquals(6, itemReads)
        assertThrows(ProviderFailure::class.java) {
            ref.copy(account = 2L).requireAvailable(account, child.verifyPlaybackFile) { _, _ ->
                throw AssertionError("A different account must be rejected before any item read")
            }
        }
    }

    @Test fun missingAndMalformedListsAreIncompleteAndEmptyIsUnavailable() {
        val row = item()
        row.remove("files")
        for (files in listOf(null, JSONObject(), JSONArray().put(JSONObject.NULL))) {
            if (files != null) row.put("files", files)
            assertEquals(ProviderProblem.INCOMPATIBLE, assertThrows(ProviderFailure::class.java) {
                torBoxStatus(row, ref.group, account, target.match)
            }.problem)
        }
        assertSame(TorBoxFileStatus.Unavailable, torBoxStatus(row.put("files", JSONArray()), ref.group, account, target.match))
    }

    @Test fun blankNestedIdFallsBackAndContradictoryIdsStop() {
        val ids = JSONObject().put("imdb_id", "")
        val row = JSONObject().put("external_ids", ids).put("imdb_id", "tt1234567")
        assertEquals("tt1234567", resolvedCatalogueImdbId(row))
        ids.put("imdb_id", "tt1111111")
        assertEquals(ProviderProblem.INCOMPATIBLE,
            assertThrows(ProviderFailure::class.java) { resolvedCatalogueImdbId(row) }.problem)
    }

    @Test fun explicitChoicePermitsUndatedMembersOnlyForTheSameCoordinate() {
        val direct = TorBoxFile(ref, "E01.mkv", "Generated Show Season 01", 1_000L)
        val ordinary = requireNotNull(episodeFileCheck(entry, selected))
        val confirmed = requireNotNull(episodeFileCheck(entry, selected.copy(match = PlayMatch.POSSIBLE)))
        assertFalse(ordinary(direct))
        assertTrue(confirmed(direct))
        assertFalse(confirmed(direct.copy(folder = "Generated Show Season 02")))
        assertFalse(confirmed(direct.copy(ref = ref.copy(file = 8))))
        assertNull(episodeFileCheck(entry.copy(uri = "content://fixture/offline"), selected))
        assertNull(episodeFileCheck(entry.copy(videoIdentity = VideoIdentity("Generated Movie", 2004)), selected))
    }
}
