package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitTvDockTest {
    @Test fun mediaSourcesOpensPluginLibraryFromStreamOnly() {
        val stream = tvDockDestinations("stream")
        assertEquals("home", stream.first().third)
        assertEquals("plugin-library", stream.single { it.first == "Media sources" }.third)
        assertTrue(tvDockDestinations("music").none { it.third == "plugin-library" })
    }
}
