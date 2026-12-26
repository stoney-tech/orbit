package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FireTvMemberReviewTest {
    private val target = TitleIdentity("Second Series", 2011, 1, 1, null)
    private val group = TorBoxGroup.TORRENTS

    @Test fun existingOnlyCannotEnableOrReorderMethodsOrEnterExternalDiscovery() {
        val input = listOf(ProviderSearchMethod.LOCAL, ProviderSearchMethod.ORION,
            ProviderSearchMethod.TORBOX_API, ProviderSearchMethod.TORZNAB, ProviderSearchMethod.BLENDER)
        assertEquals(listOf(ProviderSearchMethod.LOCAL, ProviderSearchMethod.TORBOX_API), FireTvMemberReview.methods(input))
        assertTrue(FireTvMemberReview.methods(emptyList()).isEmpty())
        assertTrue(FireTvMemberReview.methods(ProviderSearchMethod.entries).none { it.externalDiscovery })
    }

    @Test fun noAdditionsReviewLeavesNormalDiscoveryIntactAndOnlyResolvesOwnedReferences() {
        for (owned in listOf(true, false)) {
            assertTrue(FireTvMemberReview.allowReference(blockAdditions = false, alreadyOwned = owned))
            assertEquals(owned, FireTvMemberReview.allowReference(blockAdditions = true, alreadyOwned = owned))
        }
    }

    @Test fun incompleteOrAmbiguousPageCannotTriggerAnArbitraryItemRead() {
        val hit = TorBoxSearchHit(TorBoxDownload(group, 31), null, true)
        val other = hit.copy(download = TorBoxDownload(group, 32))
        val page = TorBoxSearchPage(listOf(hit, other.copy(mayMatch = false)), false)
        assertFalse(FireTvMemberReview.ambiguous(page))
        assertTrue(FireTvMemberReview.ambiguous(page.copy(incomplete = true)))
        assertTrue(FireTvMemberReview.ambiguous(page.copy(hasMore = true)))
        assertTrue(FireTvMemberReview.ambiguous(page.copy(hits = listOf(hit, other))))
    }

    @Test fun privateLabelsAndOriginalIdsCannotEnterTheReceipt() {
        val secret = "ConfidentialSentinel900"
        val row = JSONObject().put("id", 179453).put("name", "video.mkv")
            .put("absolute_path", "Second Series (2011)/S01E01 - Dawn/Dawn.mkv")
            .put("season_number", 1).put("episode", 1).put("untrusted", secret)
        val other = JSONObject().put("file_id", 379721).put("short_name", "$secret 02.mkv")
            .put("episode_number", 2).put("season", JSONObject().put("private", secret))
        val item = JSONObject().put("id", 279102).put("download_finished", true)
            .put("name", "Second Series (2011)").put("files", JSONArray().put(other).put(row))
        val files = DirectProviders.torBoxVideos(listOf(item), group, TorBoxAccount(631900, "synthetic-key")).files
        val report = FireTvMemberReview.summaries(target, item, files)
        assertEquals(2, report.size)
        assertEquals(report, FireTvMemberReview.summaries(target, item, files.reversed()))
        assertTrue(report.first().startsWith("member=F01 "))
        assertTrue("path=TARGET" in report.first())
        assertTrue("seasonField=AGREE episodeField=AGREE verdict=EXACT" in report.first())
        assertTrue("seasonField=UNKNOWN episodeField=DIFFER verdict=UNMAPPED" in report.last())
        for (text in report) {
            assertTrue(Regex("""[a-zA-Z0-9= _]+""").matches(text))
            for (value in listOf(secret, "Second", "Dawn", "video", "mkv", "631900", "179453", "379721", "279102"))
                assertFalse(text.contains(value))
        }
        item.getJSONArray("files").put(row)
        assertEquals("member=F01 verdict=UNAVAILABLE", FireTvMemberReview.summaries(target, item, files).first())
    }
}
