package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TorBoxChildrenTest {
    private val secret = "PRIVATE_CHILD_SENTINEL_91"
    private val account = TorBoxAccount(1, secret)
    private val pilot = TitleIdentity("House", 2004, 1, 1, "tt0412142")
    private val group = TorBoxGroup.TORRENTS
    private val evidence = DiscoveryEvidence()

    private fun row(name: String, id: Int = 0) = JSONObject().put("id", id).put("name", name)
    private fun item(files: Any? = null) = JSONObject().put("id", 42).put("download_finished", true)
        .put("download_present", true).put("files", files).put("private", secret)
    private fun inspect(value: JSONObject) = torBoxStatus(value, group, account, pilot, evidence)
    private fun has(state: ItemEvidence) {
        val details = evidence.details().joinToString()
        assertTrue(details, details.contains(state.label))
        assertFalse(details.contains(secret))
        assertFalse(details.contains(".mkv"))
    }

    @Test fun absentNullMalformedAndBrokenRowsAreIncompleteWithoutASecondQuery() {
        for (data in listOf(null, JSONObject.NULL, JSONObject(), JSONArray().put(JSONObject.NULL),
            JSONArray().put(JSONObject().put("name", "House.2004.S01E01.mkv")), JSONArray().put(JSONObject().put("id", 1)))) {
            val scope = RequestScope().apply { discovery = evidence }
            var requests = 0
            val response = TorBoxDownload(group, 42).readItem(true) { endpoint, fields ->
                requests++
                assertEquals("torrents/myitem", endpoint)
                assertEquals(mapOf("id" to 42L, "files" to true, "bypass_cache" to true), fields)
                scope.observeDiscovery(DiscoveryStage.ITEM) {
                    it.torBoxData(DiscoveryStage.ITEM, TorBoxReply(200, JSONObject().put("success", true).put("data", item(data))))
                }
            }
            val failure = assertThrows(ProviderFailure::class.java) { inspect(requireNotNull(response)) }
            assertEquals(ProviderProblem.INCOMPATIBLE, failure.problem)
            assertFalse(failure.temporary)
            assertFalse(failure.message.orEmpty().contains(secret))
            assertEquals(1, requests)
            has(if (data == null || data === JSONObject.NULL) ItemEvidence.MISSING_FILES else ItemEvidence.INVALID_FILES)
        }
        assertTrue(evidence.details().any { it.contains("HTTP 2xx") && it.contains("Item returned") })
    }

    @Test fun explicitEmptyListAndUnsupportedFilesAreDistinctFromMissingChildren() {
        assertSame(TorBoxFileStatus.Unavailable, inspect(item(JSONArray())))
        has(ItemEvidence.EMPTY_FILES)
        assertSame(TorBoxFileStatus.Unavailable, inspect(item(JSONArray().put(row("$secret.srt")))))
        has(ItemEvidence.UNSUPPORTED)
        assertFalse(evidence.details().any { it.contains(ItemEvidence.MISSING_FILES.label) })
    }

    @Test fun pendingAbsentLockedAndUnconfirmedRemainSeparate() {
        assertSame(TorBoxFileStatus.Pending, inspect(item().put("download_finished", false)))
        has(ItemEvidence.PENDING)
        assertSame(TorBoxFileStatus.Unavailable, inspect(item().put("download_present", false)))
        has(ItemEvidence.NOT_PRESENT)
        assertSame(TorBoxFileStatus.Unavailable, inspect(item().put("airlocked", true)))
        has(ItemEvidence.LOCKED)
        val unknown = item().apply { remove("download_finished") }
        assertEquals(ProviderProblem.INCOMPATIBLE, assertThrows(ProviderFailure::class.java) { inspect(unknown) }.problem)
        has(ItemEvidence.UNKNOWN_READY)
    }

    @Test fun restrictionsStillBlockBeforeAnyFileCanBePicked() {
        for (blocked in listOf(item().put("is_infected", true),
            item(JSONArray().put(row("House.2004.S01E01.mkv").put("zipped", true))))) {
            assertEquals(ProviderProblem.FLAGGED, assertThrows(ProviderFailure::class.java) { inspect(blocked) }.problem)
            has(ItemEvidence.FLAGS)
        }
        assertEquals(ProviderProblem.FILE, assertThrows(ProviderFailure::class.java) {
            inspect(item().put("is_infected", "no"))
        }.problem)
        has(ItemEvidence.INVALID_FLAGS)
    }

    @Test fun verifiedMemberSurvivesAnUnrelatedBrokenRowAndASeparateSibling() {
        val files = JSONArray().put(row("House.2004.S01E02.mkv")).put(JSONObject.NULL)
            .put(row("House.2004.S01E01.1080p.mkv", 2)).put(row("House.S01E01.720p.mkv", 3))
        val ready = inspect(item(files)) as TorBoxFileStatus.Ready
        val decisions = ready.files.map { it.identity?.let(pilot::playMatch) }
        assertEquals(listOf(null, PlayMatch.VERIFIED, PlayMatch.POSSIBLE), decisions)
        evidence.accountFiles(ready.files.size, decisions.count { it == PlayMatch.VERIFIED }, decisions.count { it == PlayMatch.POSSIBLE })
        has(ItemEvidence.VIDEO)
        has(ItemEvidence.INVALID_FILES)
        assertTrue(evidence.details().any { it.contains("1 verified") && it.contains("1 need confirmation") &&
            it.contains("1 rejected by identity") })
    }

    @Test fun catalogueIdFallsBackOnlyToValidUnambiguousMetadata() {
        fun response(nested: Any?, direct: Any?) = JSONObject().put("external_ids", JSONObject().put("imdb_id", nested))
            .put("imdb_id", direct)
        for (empty in listOf(null, JSONObject.NULL, "", "invalid")) {
            val id = resolvedCatalogueImdbId(response(empty, pilot.imdb))
            assertEquals(pilot.imdb, id)
            assertEquals("0412142", orionSearchParameters(pilot.copy(imdb = id))["idimdb"])
            assertEquals(pilot.imdb, resolvedCatalogueImdbId(response(pilot.imdb, empty)))
        }
        assertEquals(pilot.imdb, resolvedCatalogueImdbId(response("TT0412142", pilot.imdb)))
        assertNull(resolvedCatalogueImdbId(response("", secret)))
        assertEquals(ProviderProblem.INCOMPATIBLE, assertThrows(ProviderFailure::class.java) {
            resolvedCatalogueImdbId(response(pilot.imdb, "tt0123456"))
        }.problem)
    }
}
