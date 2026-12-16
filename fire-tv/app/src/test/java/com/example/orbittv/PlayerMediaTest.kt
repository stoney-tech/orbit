package com.example.orbittv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerMediaTest {
    @Test fun sourcesMatchOnlyTheRequestedWorkAndEpisode() {
        val target = TitleIdentity("Orbit Fixture", 2026, 2, 1, "tt0123456")
        assertTrue(target.matchesPlaybackFile(TitleIdentity("Orbit.Fixture", null, 2, 1, null)))
        assertTrue(target.matchesPlaybackFile(TitleIdentity("Orbit.Fixture", 2026, 2, 1, null)))
        assertFalse(target.matchesPlaybackFile(TitleIdentity("Another title", null, 2, 1, "tt0123456")))
        assertFalse(target.matchesPlaybackFile(target.copy(episode = 2)))
        assertFalse(target.matchesPlaybackFile(target.copy(season = 1)))
        assertFalse(target.matchesPlaybackFile(target.copy(imdb = "tt0987654")))
        assertFalse(target.matchesPlaybackFile(target.copy(year = 2001, imdb = null)))
    }

    @Test fun movieNamesWithoutYearOrIdDoNotOfferAnAmbiguousAlternative() {
        val title = TitleIdentity("Orbit Fixture", 2026, null, null, null)
        assertTrue(title.matchesPlaybackFile(title))
        assertFalse(title.matchesPlaybackFile(title.copy(year = null)))
        assertFalse(title.matchesPlaybackFile(title.copy(year = 2012)))
    }

    @Test fun resumeRequiresAnAlmostIdenticalKnownLength() {
        assertTrue(compatibleTimeline(120_000, 121_500))
        assertFalse(compatibleTimeline(120_000, 122_001))
        assertFalse(compatibleTimeline(12_000, 12_500))
        assertFalse(compatibleTimeline(-1, 120_000))
    }
}
