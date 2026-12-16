package com.example.orbittv

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TorBoxItemTest {
    private val download = TorBoxDownload(TorBoxGroup.TORRENTS, 42L)

    @Test fun singleItemAndLibraryRoutes() {
        for (group in TorBoxGroup.entries) {
            assertEquals("${group.path}/mylist", group.listEndpoint)
            for (fresh in listOf(true, false)) {
                val item = JSONObject("""{"id":42,"files":[]}""")
                assertSame(item, TorBoxDownload(group, 42L).readItem(fresh) { endpoint, query ->
                    assertEquals("${group.path}/myitem", endpoint)
                    assertEquals(mapOf("id" to 42L, "files" to true, "bypass_cache" to fresh), query)
                    JSONObject().put("data", item)
                })
            }
        }
    }

    @Test fun missingItemHasSubmissionSpecificStatus() {
        assertNull(download.readItem(true) { _, _ -> JSONObject("""{"success":true,"data":null}""") })
        assertNull(download.readItem(true) { _, _ -> verifyProviderHttp("TorBox", 404); JSONObject() })
        assertSame(TorBoxFileStatus.Pending, missingTorBoxItem(true))
        assertSame(TorBoxFileStatus.Unavailable, missingTorBoxItem(false))
    }

    @Test fun incompatibleResponsesAndProviderErrorsAreNotMissingItems() {
        for (body in listOf("""{"data":[]}""", """{"data":{"id":43}}""", "{}")) {
            assertEquals(ProviderProblem.INCOMPATIBLE, assertThrows(ProviderFailure::class.java) {
                download.readItem(true) { _, _ -> JSONObject(body) }
            }.problem)
        }
        for (problem in listOf(ProviderProblem.CONFIGURATION, ProviderProblem.AUTHENTICATION,
            ProviderProblem.SERVER, ProviderProblem.UNREACHABLE)) {
            val error = ProviderFailure("fixture", problem = problem)
            assertSame(error, assertThrows(ProviderFailure::class.java) {
                download.readItem(true) { _, _ -> throw error }
            })
        }
    }
}
