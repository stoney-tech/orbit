package com.example.orbittv

import java.io.IOException
import java.net.SocketTimeoutException
import java.security.cert.CertificateException
import java.util.concurrent.CancellationException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DiscoveryEvidenceTest {
    private val marker = "SYNTHETIC_PRIVATE_VALUE_7E9"
    private val pilot = TitleIdentity("House", 2004, 1, 1, "tt0412142")

    @Test fun catalogueCardAndIdActionShareParametersOnlyWithTheSameResolvedMetadata() {
        val card = VideoIdentity("House", 2004, 1, 1, "tt0412142", episodeTitle = "Pilot").match
        val requested = TitleIdentity("House", 2004, null, null, null).copy(imdb = "tt0412142", season = 1, episode = 1)
        val params = orionSearchParameters(card)
        assertEquals(params, orionSearchParameters(requested))
        assertEquals("0412142", params["idimdb"])
        assertEquals("show", params["type"])
        assertEquals(1, params["numberseason"])
        assertEquals(1, params["numberepisode"])
        assertEquals("house", accountSearchQuery(card))
        assertEquals(accountSearchQuery(card), accountSearchQuery(requested))
        val unresolved = orionSearchParameters(card.copy(imdb = null))
        assertNotEquals(params, unresolved)
        assertEquals("House 2004", unresolved["query"])
        assertFalse(unresolved.containsKey("idimdb"))
    }

    private fun sample(expected: ReplyKind, http: String, response: RequestScope.(DiscoveryReply) -> Unit) {
        val evidence = DiscoveryEvidence()
        val scope = RequestScope().apply { discovery = evidence }
        val error = runCatching { scope.observeDiscovery(DiscoveryStage.ORION) { scope.response(it) } }.exceptionOrNull()
        if (expected in setOf(ReplyKind.MISS, ReplyKind.EMPTY, ReplyKind.ROWS)) assertNull(error)
        if (expected in setOf(ReplyKind.CANCELLED, ReplyKind.STALE)) assertTrue(error is CancellationException)
        val line = evidence.details().single()
        assertTrue(line, line.contains(expected.label))
        assertTrue(line, line.contains(http))
        assertFalse(line.contains(marker))
        assertFalse(line.contains("https://"))
    }

    @Test fun orionBoundarySeparatesMissEmptyUnknownCorruptAndRejectedRows() {
        for (type in listOf("streamempty", "streammissing", "streamnone")) {
            sample(ReplyKind.MISS, "HTTP 2xx") { it.orionData(200, "stream") {
                """{"result":{"status":"error","type":"$type"},"message":"$marker"}"""
            } }
        }
        sample(ReplyKind.EMPTY, "HTTP 2xx") { it.orionData(200, "stream") {
            """{"result":{"status":"success"},"data":{"streams":[],"opaque":"$marker"}}"""
        } }
        sample(ReplyKind.UNKNOWN, "HTTP 2xx") { it.orionData(200, "stream") {
            """{"result":{"status":"success"},"data":{}}"""
        } }
        sample(ReplyKind.UNKNOWN, "HTTP 2xx") { it.orionData(200, "stream") {
            """{"result":{"status":"error","type":"$marker"}}"""
        } }
        for (bad in listOf("not JSON $marker", """{"result":{"type":"streammissing"}}""",
            """{"result":{"status":"success"},"data":{"streams":"$marker"}}""")) {
            sample(ReplyKind.MALFORMED, "HTTP 2xx") { it.orionData(200, "stream") { bad } }
        }
        fun row(file: String, hash: String) = JSONObject().put("stream", JSONObject().put("type", "torrent"))
            .put("file", JSONObject().put("name", file).put("hash", hash)).put("link", "https://fixture.invalid/$marker")
        val streams = JSONArray().put(row("House.2004.S01E02.mkv", "ab".repeat(20)))
            .put(row("House.2004.S01E01.mkv", marker)).put(row("House.2004.S01E01.mkv", "cd".repeat(20)))
        val reply = JSONObject().put("result", JSONObject().put("status", "success"))
            .put("data", JSONObject().put("streams", streams))
        sample(ReplyKind.ROWS, "HTTP 2xx") { response ->
            val data = response.orionData(200, "stream") { reply.toString() }
            val selection = selectOrionRows(pilot, orionPage(data).first, true)
            assertEquals(1, selection.identityRejected)
            assertEquals(1, selection.malformed)
            assertEquals(1, selection.matches.size)
            assertFalse(selection.details.joinToString().contains(marker))
            assertFalse(selection.details.joinToString().contains(".mkv"))
        }
    }

    @Test fun httpAndTransportEvidenceNeverExposeServerOrExceptionText() {
        for ((code, expected) in mapOf(401 to ReplyKind.AUTH, 403 to ReplyKind.ACCESS,
            429 to ReplyKind.RATE_LIMIT, 503 to ReplyKind.UNKNOWN)) {
            var bodyRead = false
            sample(expected, "HTTP ${code / 100}xx") {
                it.orionData(code, "stream") { bodyRead = true; marker }
            }
            assertFalse(bodyRead)
        }
        sample(ReplyKind.AUTH, "HTTP 2xx") { it.orionData(200, "stream") {
            """{"result":{"status":"error","type":"authentication"},"secret":"$marker"}"""
        } }
        sample(ReplyKind.RATE_LIMIT, "HTTP 2xx") { it.orionData(200, "stream") {
            """{"result":{"status":"error","type":"subscriptionstreams"},"secret":"$marker"}"""
        } }
        sample(ReplyKind.TIMEOUT, "No HTTP status") { throw SocketTimeoutException(marker) }
        sample(ReplyKind.TRANSPORT, "No HTTP status") { throw IOException("https://fixture.invalid/$marker") }
        sample(ReplyKind.TLS, "No HTTP status") { throw SSLHandshakeException(marker) }
        sample(ReplyKind.CERTIFICATE, "No HTTP status") { throw SSLPeerUnverifiedException(marker) }
        sample(ReplyKind.CANCELLED, "No HTTP status") { cancel(); throw IOException(marker) }
        sample(ReplyKind.STALE, "HTTP 2xx") {
            cancel()
            it.orionData(200, "stream") { """{"result":{"status":"success"},"data":{"streams":[]}}""" }
        }
    }

    @Test fun torBoxListingChecksAndFileRejectionsRemainSeparateAndBounded() {
        val evidence = DiscoveryEvidence()
        val scope = RequestScope().apply { discovery = evidence }
        val rows = JSONArray().put(JSONObject().put("name", marker)).put(JSONObject())
        scope.child().observeDiscovery(DiscoveryStage.ACCOUNT) {
            it.torBoxData(DiscoveryStage.ACCOUNT, TorBoxReply(200, JSONObject().put("success", true).put("data", rows)))
        }
        scope.observeDiscovery(DiscoveryStage.ITEM) {
            it.torBoxData(DiscoveryStage.ITEM, TorBoxReply(200, JSONObject().put("success", true).put("data", JSONObject.NULL)))
        }
        evidence.accountHints(1)
        evidence.accountFiles(3, 0, 1)
        evidence.libraryRejected(12_345)
        val report = evidence.details().joinToString()
        assertTrue(report.contains("HTTP 2xx · Rows returned · 2 rows"))
        assertTrue(report.contains("TorBox file check · HTTP 2xx · Provider reported no match"))
        assertTrue(report.contains("0 verified · 1 need confirmation · 2 rejected by identity"))
        assertTrue(report.contains("9999+ files rejected by identity"))
        assertFalse(report.contains(marker))
    }

    @Test fun pinnedPackMemberIsRecheckedBeforeEverySignatureAndRefusesDuplicateIds() {
        val account = TorBoxAccount(1, marker)
        val scope = RequestScope().apply {
            verifyPlaybackFile = { file -> file.ref == fixtureRef && file.identity?.let(pilot::playMatch) == PlayMatch.VERIFIED }
        }
        val child = scope.child().child()
        fun member(episode: Int) = JSONObject().put("id", 0).put("name", "House.2004.S01E0$episode.mkv")
        var signs = 0
        fun open(files: JSONArray) = fixtureRef.checkedLink(account, child.verifyPlaybackFile) { endpoint, _ ->
            val data: Any = if (endpoint.endsWith("myitem")) JSONObject().put("id", 42).put("download_finished", true)
                .put("files", files) else {
                signs++
                "https://fixture.tb-cdn.io/file"
            }
            TorBoxReply(200, JSONObject().put("success", true).put("data", data))
        }
        open(JSONArray().put(member(1)))
        for (bad in listOf(JSONArray().put(member(2)), JSONArray().put(member(1)).put(member(2)), JSONArray())) {
            val failure = assertThrows(ProviderFailure::class.java) { open(bad) }
            assertEquals(ProviderProblem.FILE, failure.problem)
            assertFalse(failure.message.orEmpty().contains(marker))
        }
        assertEquals(1, signs)
    }

    @Test fun realMediaPrefixRejectsUntrustedCertificatesWithoutRenewingOrReadingAnyBody() {
        for ((error, expected) in listOf(
            SSLPeerUnverifiedException(marker) to ProviderProblem.CERTIFICATE,
            SSLHandshakeException(marker).apply { initCause(CertificateException(marker)) } to ProviderProblem.CERTIFICATE,
            SSLHandshakeException(marker) to ProviderProblem.TLS,
            SSLException(marker).apply { initCause(SocketTimeoutException(marker)) } to ProviderProblem.TIMEOUT)) {
            var opens = 0
            var closes = 0
            var bodies = 0
            val scope = RequestScope(openConnection = { uri ->
                opens++
                object : FixtureRange(uri) {
                    override fun getResponseCode(): Int = throw error
                    override fun getInputStream() = super.getInputStream().also { bodies++ }
                    override fun disconnect() { closes++ }
                }
            })
            val failure = assertThrows(ProviderFailure::class.java) {
                TorBoxTransfer(FixtureMedia, scope, fixtureRef, fireTvMetrics = FireTvRangeMetrics())
            }
            assertEquals(expected, failure.problem)
            assertFalse(failure.message.orEmpty().contains(marker))
            assertEquals(1, opens)
            assertEquals(1, closes)
            assertEquals(0, bodies)
        }
    }

    @Test fun renewalStopsAfterOneNewLinkAndNeverRetriesRateLimits() {
        for ((code, expected) in listOf(401 to ProviderProblem.MEDIA_DENIED, 403 to ProviderProblem.MEDIA_DENIED,
            404 to ProviderProblem.MEDIA_UNAVAILABLE, 410 to ProviderProblem.MEDIA_UNAVAILABLE,
            429 to ProviderProblem.RATE_LIMIT)) {
            var opens = 0
            val scope = RequestScope(openConnection = { uri ->
                opens++
                object : FixtureRange(uri) {
                    override fun getResponseCode() = code
                    override fun getHeaderField(name: String) = if (name == "Retry-After") "31" else super.getHeaderField(name)
                }
            })
            val failure = assertThrows(ProviderFailure::class.java) {
                TorBoxTransfer(FixtureMedia, scope, fixtureRef, fireTvMetrics = FireTvRangeMetrics())
            }
            assertEquals(expected, failure.problem)
            assertFalse(failure.temporary)
            assertEquals(if (code == 429) 1 else 2, opens)
            if (code == 429) assertEquals(31_000L, failure.retryAfterMs)
        }
        assertEquals(10_000L, retryAfterMillis("Thu, 1 Jan 1970 00:00:10 GMT", 0L))
        assertNull(retryAfterMillis(marker))
    }

    @Test(timeout = 5000) fun failedRangeCertificateNeverEntersTransientReadAheadRetry() {
        var opens = 0
        val scope = RequestScope(openConnection = { uri ->
            opens++
            object : FixtureRange(uri) {
                override fun getResponseCode() = if (end == 511L) 206 else throw SSLPeerUnverifiedException(marker)
            }
        })
        val transfer = TorBoxTransfer(FixtureMedia, scope, fixtureRef, fireTvMetrics = FireTvRangeMetrics())
        transfer.playbackReader(2).use { reader ->
            val failure = assertThrows(ProviderFailure::class.java) { reader.read(0, 1, ByteArray(1)) }
            assertEquals(ProviderProblem.CERTIFICATE, failure.problem)
        }
        assertEquals(2, opens)
    }
}
