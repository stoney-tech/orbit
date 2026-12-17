package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

private val account = TorBoxAccount(1, "synthetic")
private fun video(id: Int = 0) = JSONObject().put("id", id).put("name", "Film.2021.mkv")
private fun item(vararg files: JSONObject) = JSONObject().put("id", 42).put("download_finished", true)
    .put("files", JSONArray(files.toList()))
private fun videos(row: JSONObject, group: TorBoxGroup = TorBoxGroup.TORRENTS) =
    DirectProviders.torBoxVideos(listOf(row), group, account)

@RunWith(Parameterized::class)
class TorBoxFlagMatrixTest(private val field: String, private val value: Any?, private val deny: Boolean) {
    companion object {
        @JvmStatic @Parameterized.Parameters(name = "{0}={1} blocked={2}")
        fun matrix() = listOf("is_infected", "infected").flatMap { field ->
            listOf(null, JSONObject.NULL, false, true, "true", "false", "unknown", "", 0, 1, JSONObject(), JSONArray())
                .mapIndexed { index, value -> arrayOf(field, value, index >= 3) }
        }
    }

    @Test fun saveSigningAndCompletion() {
        val file = video()
        val row = item(file)
        (if (field == "infected") file else row).put(field, value)
        fun expect(action: () -> Unit) {
            if (!deny) return action()
            val error = assertThrows(ProviderFailure::class.java) { action() }
            assertEquals(if (value == true) ProviderProblem.FLAGGED else ProviderProblem.FILE, error.problem)
            assertEquals(if (value == true) flaggedMessage else invalidFlagMessage, error.message)
        }
        expect { savedTorBoxFiles(row, TorBoxGroup.TORRENTS, account) }
        expect { assertTrue(torBoxStatus(row, TorBoxGroup.TORRENTS, account, null) is TorBoxFileStatus.Ready) }
        for (group in TorBoxGroup.entries) {
            var signed = 0
            expect {
                fixtureRef.copy(group = group).checkedLink(account) { endpoint, _ ->
                    if (endpoint.endsWith("myitem")) itemReply(row) else {
                        signed++
                        linkReply(200)
                    }
                }
            }
            assertEquals(if (deny) 0 else 1, signed)
        }
        var published = false
        expect {
            fixtureRef.requireAvailable(account) { _, _ -> itemReply(row).payload!! }
            published = true
        }
        assertEquals(!deny, published)
    }

    @Test fun libraryAndAvailability() {
        val file = video()
        val row = item(file)
        (if (field == "infected") file else row).put(field, value)
        for (group in TorBoxGroup.entries) {
            val result = videos(row, group)
            if (deny) {
                assertTrue(result.files.isEmpty())
                val error = assertThrows(ProviderFailure::class.java) { result.available() }
                assertEquals(if (value == true) ProviderProblem.FLAGGED else ProviderProblem.FILE, error.problem)
                if (value == true) assertEquals(flaggedMessage, error.message)
                else assertEquals("Video unavailable. TorBox returned an invalid safety flag.", error.message)
            } else {
                assertEquals(listOf(fixtureRef.copy(group = group)), result.available().map { it.ref })
                assertFalse(result.toString().contains("clean", true))
            }
        }
    }
}

class TorBoxSafetyTest {
    @Test fun duplicateIdsCannotClearFlags() {
        val blocked = video().put("infected", true)
        for (row in listOf(item(video(), blocked), item(blocked, video()))) {
            assertThrows(ProviderFailure::class.java) { videos(row).available() }
        }
    }

    @Test fun malformedSiblingDoesNotExcludeOtherFiles() {
        val result = videos(item(video().put("infected", 0), video(1)))
        assertEquals(listOf(1L), result.available().map { it.ref.file })
    }

    @Test fun flaggedDownloadWithoutFilesIsNotPending() {
        val row = item().put("download_finished", false).put("is_infected", true)
        assertEquals(ProviderProblem.FLAGGED, assertThrows(ProviderFailure::class.java) {
            videos(row).available()
        }.problem)
    }

    @Test fun malformedDownloadBlocksPendingSave() {
        val row = item().put("download_finished", false).put("is_infected", "false")
        val failure = assertThrows(ProviderFailure::class.java) {
            savedTorBoxFiles(row, TorBoxGroup.TORRENTS, account)
        }
        assertEquals(ProviderProblem.FILE, failure.problem)
        assertEquals(invalidFlagMessage, failure.message)
    }

    @Test fun malformedFileBlocksDeviceCompletion() {
        val failure = assertThrows(ProviderFailure::class.java) {
            fixtureRef.requireAvailable(account) { _, _ -> itemReply(item(video().put("infected", JSONArray()))).payload!! }
        }
        assertEquals(ProviderProblem.FILE, failure.problem)
        assertEquals(invalidFlagMessage, failure.message)
    }

    @Test fun allowedSafetyControlsRemainAvailable() {
        for (flag in listOf(false, JSONObject.NULL, null)) {
            val row = item(video().put("infected", flag)).put("is_infected", flag)
            assertEquals(fixtureRef, savedTorBoxFiles(row, TorBoxGroup.TORRENTS, account).single().ref)
            fixtureRef.requireAvailable(account) { _, _ -> itemReply(row).payload!! }
        }
    }

    @Test fun pendingDownloadRemainsPending() {
        assertTrue(videos(item().put("download_finished", false)).available().isEmpty())
    }

    @Test fun listedCandidateAndExpiredLinksRequireVerification() = renewal(true, ProviderProblem.FLAGGED)
    @Test fun malformedRenewalDoesNotSignAgain() = renewal("true", ProviderProblem.FILE)

    private fun renewal(flag: Any, expected: ProviderProblem) {
        for (code in listOf(401, 403, 404, 410, -1)) {
            val checks = mutableListOf<String>()
            val source = object : TorBoxMediaSource by FixtureMedia {
                override fun source(ref: TorBoxRef, requestScope: RequestScope): CdnAddress {
                    return ref.checkedLink(account) { endpoint, _ ->
                        checks += endpoint.substringAfterLast('/')
                        if (endpoint.endsWith("requestdl")) linkReply(200)
                        else itemReply(item(video()).put("is_infected", if (checks.size > 1) flag else false))
                    }
                }
            }
            val scope = RequestScope(openConnection = { uri -> object : FixtureRange(uri) {
                override fun getResponseCode() = if (code == -1) throw java.net.ConnectException() else code
            } })
            val failure = assertThrows(ProviderFailure::class.java) {
                TorBoxTransfer(source, scope, fixtureRef, fireTvMetrics = FireTvRangeMetrics())
            }
            assertEquals(expected, failure.problem)
            assertEquals(if (flag == true) flaggedMessage else invalidFlagMessage, failure.message)
            assertEquals(listOf("myitem", "requestdl", "myitem"), checks)
        }
    }
}

private const val link = "https://fixture.tb-cdn.io/file"
private fun itemReply(item: JSONObject) = TorBoxReply(200, JSONObject().put("success", true).put("data", item))
private fun linkReply(code: Int) = if (code == 200)
    TorBoxReply(code, JSONObject().put("success", true).put("data", link))
else TorBoxReply(code, null, location = link)

class TorBoxLinkTest {
    @Test fun eachGroupAndLinkFormatChecksExactlyOnceBeforeSigning() {
        for (group in TorBoxGroup.entries) for (code in listOf(200, 302, 303, 307, 308)) {
            val ref = fixtureRef.copy(group = group)
            val calls = mutableListOf<String>()
            val result = ref.checkedLink(account) { endpoint, query ->
                calls += endpoint
                if (endpoint.endsWith("/myitem")) {
                    assertEquals(mapOf("id" to 42L, "files" to true, "bypass_cache" to true), query)
                    itemReply(item(video()))
                } else {
                    assertEquals(mapOf(group.idField to 42L, "file_id" to 0L), query)
                    linkReply(code)
                }
            }
            assertEquals(listOf("${group.path}/myitem", "${group.path}/requestdl"), calls)
            assertEquals(link, result.uri.toString())
        }
    }

    @Test fun availabilityAndTraceTextMakeNoSafetyClaims() {
        val group = TorBoxGroup.TORRENTS
        val pending = torBoxSaveMessage(savedTorBoxFiles(null, group, account))
        assertTrue(pending.startsWith("Added to TorBox"))
        for (value in listOf(null, JSONObject.NULL, false)) {
            val row = item(video().put("infected", value)).put("is_infected", value)
            val status = torBoxSaveMessage(savedTorBoxFiles(row, group, account))
            assertEquals("Available in your TorBox library.", status)
            for (text in listOf(status, pending, torBoxSelectionDetail, torBoxPrefixDetail)) {
                assertFalse(Regex("clean|verified|malware.free|virus.free", RegexOption.IGNORE_CASE).containsMatchIn(text))
            }
        }
        val result = runCatching { savedTorBoxFiles(item(video().put("infected", "false")), group, account) }
        assertEquals(invalidFlagMessage, result.fold(::torBoxSaveMessage) { it.message })
    }

    @Test fun savedPickChangedAfterListing() = changedPick(true, ProviderProblem.FLAGGED)
    @Test fun malformedSavedPickDoesNotSign() = changedPick(0, ProviderProblem.FILE)

    private fun changedPick(flag: Any, expected: ProviderProblem) {
        for (group in TorBoxGroup.entries) {
            val pick = videos(item(video()), group).available().single().ref
            val changed = item(video().put("infected", flag), video(1))
            val failure = assertThrows(ProviderFailure::class.java) {
                pick.checkedLink(account) { endpoint, _ ->
                    assertEquals("${group.path}/myitem", endpoint)
                    itemReply(changed)
                }
            }
            assertEquals(expected, failure.problem)
            assertEquals(if (flag == true) flaggedMessage else invalidFlagMessage, failure.message)
        }
    }

    @Test fun noSigningOnMissingWrongOrFailedItem() {
        for ((reply, expected) in listOf(
            TorBoxReply(404, null) to ProviderProblem.FILE,
            TorBoxReply(401, null) to ProviderProblem.AUTHENTICATION,
            TorBoxReply(429, null) to ProviderProblem.RATE_LIMIT,
            itemReply(item(video(2))) to ProviderProblem.FILE,
            itemReply(item(video()).put("id", 7)) to ProviderProblem.INCOMPATIBLE,
        )) {
            var reads = 0
            val error = assertThrows(ProviderFailure::class.java) {
                fixtureRef.checkedLink(account) { endpoint, _ ->
                    assertEquals("torrents/myitem", endpoint)
                    reads++
                    reply
                }
            }
            assertEquals(expected, error.problem)
            assertEquals(1, reads)
        }
    }

    @Test fun signingDeadlineDoesNotCancelOtherDownloads() {
        val parent = RequestScope()
        val failure = assertThrows(ProviderFailure::class.java) {
            parent.withLinkDeadline(200) { linkScope ->
                val cancelled = java.util.concurrent.CountDownLatch(1)
                linkScope.onCancellation { cancelled.countDown() }
                assertTrue(cancelled.await(2, java.util.concurrent.TimeUnit.SECONDS))
                linkScope.check()
                error("Expired signing scope remained active")
            }
        }
        assertEquals(ProviderProblem.TIMEOUT, failure.problem)
        parent.check()
    }

    @Test fun cancellationStopsSigning() {
        val parent = RequestScope()
        parent.cancel()
        assertThrows(java.util.concurrent.CancellationException::class.java) {
            parent.withLinkDeadline(1000) { error("Cancelled link reached transport") }
        }
    }

    @Test fun pendingSaveAndMixedDownload() {
        val group = TorBoxGroup.TORRENTS
        assertTrue(savedTorBoxFiles(null, group, account).isEmpty())
        assertSame(TorBoxFileStatus.Pending, torBoxStatus(item().put("download_finished", false), group, account, null))
        assertTrue(savedTorBoxFiles(item().put("download_finished", false), group, account).isEmpty())
        val mixed = item(video(), video(1).put("infected", true))
        assertEquals(1, videos(mixed).available().size)
        assertEquals(ProviderProblem.FLAGGED, assertThrows(ProviderFailure::class.java) {
            savedTorBoxFiles(mixed, group, account)
        }.problem)
    }

    @Test fun multipleRangesReuseOneCheckedLink() {
        val calls = mutableListOf<String>()
        val source = object : TorBoxMediaSource by FixtureMedia {
            override fun source(ref: TorBoxRef, requestScope: RequestScope) =
                ref.checkedLink(account) { endpoint, _ ->
                    calls += endpoint
                    if (endpoint.endsWith("myitem")) itemReply(item(video())) else linkReply(200)
                }
        }
        val scope = RequestScope(openConnection = { FixtureRange(it) })
        val transfer = TorBoxTransfer(source, scope, fixtureRef)
        transfer.copyFrom(100) { it.read() }
        transfer.copyFrom(500) { it.read() }
        assertEquals(listOf("torrents/myitem", "torrents/requestdl"), calls)
    }
}
