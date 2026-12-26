package com.example.orbittv

import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ProviderTransferScopeTest {
    private fun value() = UUID.randomUUID().toString()

    @Test fun acceptsOnlyExplicitUserFieldOnSupportedClient() {
        val user = value()
        val standard = value()
        val json = JSONObject().put("orionoid", user).put("ORION_APP_KEY", value())
            .put("orion", value()).put("torbox", standard)
        val keys = importedProviderKeys(json, true)
        assertEquals(mapOf(Provider.TORBOX to standard), keys.standard)
        assertEquals(user, keys.orionUser)
        assertNull(importedProviderKeys(json, false).orionUser)
        assertFalse(keys.toString().contains(user))
        json.remove("orionoid")
        assertNull(importedProviderKeys(json, true).orionUser)
    }

    @Test fun malformedOrNotIncludedStillAllowsOtherProviders() {
        for (bad in listOf(JSONObject.NULL, JSONObject(), "", 123456789L, "contains whitespace", "x".repeat(513))) {
            val keys = importedProviderKeys(JSONObject().put("orionoid", bad).put("tmdb", value()).put("imdb", value()), true)
            assertEquals(setOf(Provider.IMDB, Provider.TMDB), keys.standard.keys)
            assertNull(keys.orionUser)
        }
    }

    @Test fun localPairWinsAndUnverifiedTransferNeverClaimsSuccess() {
        val user = value()
        val keys = importedProviderKeys(JSONObject().put("orionoid", user), true)
        val preserved = keys.finish(emptyList(), true)
        assertNull(preserved.takeOrionUser())
        assertEquals(listOf("Orion · existing credentials kept"), preserved.messages)
        val newImport = keys.finish(emptyList(), false)
        assertTrue(newImport.messages.isEmpty())
        assertFalse(newImport.toString().contains(user))
        assertEquals(user, newImport.takeOrionUser())
        assertNull(newImport.takeOrionUser())
    }

    @Test fun emptyStreamsCannotVerifyAUserOrPersistSuccess() {
        fun reply(status: String, type: String, data: JSONObject) = JSONObject()
            .put("result", JSONObject().put("status", status).put("type", type)).put("data", data)
        for (empty in listOf(reply("success", "", JSONObject()), reply("error", "streamempty", JSONObject()))) {
            assertEquals(0, orionResponseData(empty, "stream").length())
            assertThrows(ProviderFailure::class.java) { orionResponseData(empty, "user") }
        }
        val profile = JSONObject().put("id", value())
        assertSame(profile, orionResponseData(reply("success", "", profile), "user"))
        assertThrows(ProviderFailure::class.java) {
            orionResponseData(reply("error", "authentication", profile), "user")
        }
    }

    @Test fun malformedOrionSuccessIsDistinctFromACompletedEmptySearch() {
        val response = JSONObject("""{"result":{"status":"success"}}""")
        for (bad in listOf(null, JSONObject.NULL, "invalid", org.json.JSONArray(), JSONObject().put("streams", "invalid"))) {
            response.put("data", bad)
            val failure = assertThrows(ProviderFailure::class.java) { orionResponseData(response, "stream") }
            assertEquals(ProviderProblem.INCOMPATIBLE, failure.problem)
        }
        for (valid in listOf(JSONObject(), JSONObject("""{"streams":[]}"""))) {
            val (rows, page) = orionPage(orionResponseData(response.put("data", valid), "stream"))
            assertTrue(rows.isEmpty())
            assertFalse(page.incomplete)
        }
        assertThrows(ProviderFailure::class.java) { orionResponseData(response, "user") }
        assertThrows(ProviderFailure::class.java) {
            orionResponseData(JSONObject("""{"result":{"type":"streamempty"}}"""), "stream")
        }
    }

    @Test fun damagedOrionRowsKeepValidResultsAndFlagThePageIncomplete() {
        val data = JSONObject("""{"streams":[null,{},{"stream":{"type":"torrent"}}]}""")
        val (rows, page) = orionPage(data)
        assertEquals("torrent", rows.single().getJSONObject("stream").getString("type"))
        assertTrue(page.incomplete)
        val invalid = orionPage(JSONObject("""{"streams":[null,42]}"""))
        assertTrue(invalid.first.isEmpty())
        assertTrue(invalid.second.incomplete)
        val overflow = org.json.JSONArray()
        repeat(orionResultLimit) { overflow.put(JSONObject.NULL) }
        overflow.put(rows.single())
        val (limited, truncated) = orionPage(JSONObject().put("streams", overflow))
        assertTrue(limited.isEmpty())
        assertTrue(truncated.incomplete)
    }
}
