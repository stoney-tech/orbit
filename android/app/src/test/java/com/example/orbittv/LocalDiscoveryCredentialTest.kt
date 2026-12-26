package com.example.orbittv

import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalDiscoveryCredentialTest {
    private val address = "https://source.example/api"
    private val saved = TorznabEndpoint(URI(address), "fixture-a")

    @Test fun blankKeepsOnlyTheSameSavedEndpoint() {
        for (source in LocalDiscoverySource.entries) {
            val same = source.formEndpoint(address, true, "", saved)!!
            assertTrue(same.matchesDiscoveryEndpoint(saved))
            assertFalse(same.matchesDiscoveryEndpoint(null))
            assertNull(source.formEndpoint(address, true, "", null))
            for (changed in listOf("https://other.example/api", "https://source.example:9443/api", "$address/other")) {
                assertNull(source.formEndpoint(changed, true, " ", saved))
                val replacement = source.formEndpoint(changed, true, "fixture-b", saved)!!
                assertEquals("fixture-b", replacement.key)
                assertFalse(replacement.matchesDiscoveryEndpoint(saved))
            }
        }
    }

    @Test fun feedQueryIsPartOfTheBinding() {
        val original = TorznabEndpoint(URI("$address?a=1"), "fixture-a")
        val feed = LocalDiscoverySource.FEED
        assertTrue(feed.formEndpoint("$address?a=1", true, "", original)!!.matchesDiscoveryEndpoint(original))
        assertNull(feed.formEndpoint("$address?a=2", true, "", original))
        assertNull(feed.formEndpoint(address, true, "", original))
        assertNull(feed.formEndpoint("$address?a=1", true, "", saved))
        assertNull(LocalDiscoverySource.LIVE.formEndpoint("$address?a=1", true, "fixture-b", saved))
    }

    @Test fun replacementAndDisabledCredentialsRequireSavingBeforeTest() {
        for (source in LocalDiscoverySource.entries) {
            val replacement = source.formEndpoint(address, true, "fixture-b", saved)!!
            assertFalse(replacement.matchesDiscoveryEndpoint(saved))
            assertTrue(source.formEndpoint(address, true, "", replacement)!!.matchesDiscoveryEndpoint(replacement))
            val disabled = source.formEndpoint(address, false, "fixture-b", saved)!!
            assertEquals("", disabled.key)
            assertFalse(disabled.matchesDiscoveryEndpoint(saved))
            assertEquals("", source.formEndpoint("$address/other", false, "fixture-b", saved)!!.key)
            assertTrue(source.formEndpoint(address, false, "", disabled)!!.matchesDiscoveryEndpoint(disabled))
        }
    }

    @Test fun invalidInputCannotSelectSavedCredentials() {
        for (source in LocalDiscoverySource.entries) {
            assertNull(source.formEndpoint("http://source.example/api", true, "", saved))
            assertNull(source.formEndpoint(address, true, "invalid key", saved))
            assertNull(source.formEndpoint(address, true, "x".repeat(513), saved))
        }
    }
}
