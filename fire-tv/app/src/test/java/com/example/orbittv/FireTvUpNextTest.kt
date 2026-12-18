package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class FireTvUpNextTest {
    private val state = FireTvUpNext()

    @Test fun creditsMarkerWinsOverConfiguredLead() {
        assertEquals(800_000L, creditsStartMs(1_000_000L, true, 800_000L, 45))
        assertEquals(995_000L, creditsStartMs(1_000_000L, true, 995_000L, 90))
    }

    @Test fun fallbackRequiresKnownSeekableRuntimeAndHonorsSixtyPercentFloor() {
        assertEquals(955_000L, creditsStartMs(1_000_000L, true, null, 45))
        assertEquals(970_000L, creditsStartMs(1_000_000L, true, null, 30))
        assertEquals(60_000L, creditsStartMs(100_000L, true, null, 90))
        assertEquals(60_001L, creditsStartMs(100_001L, true, null, 90))
        assertNull(creditsStartMs(0L, true, null, 45))
        assertNull(creditsStartMs(100_000L, false, 90_000L, 45))
    }

    @Test fun onlyHiddenControlsWithVisibleIntroConsumeSelect() {
        assertTrue(hiddenIntroSelect(true, true, true, "intro"))
        assertFalse(hiddenIntroSelect(false, true, true, "intro"))
        assertFalse(hiddenIntroSelect(true, true, true, "credits"))
        assertFalse(hiddenIntroSelect(true, false, true, "intro"))
        assertFalse(hiddenIntroSelect(true, true, false, "intro"))
    }

    @Test fun countdownFreezesAcrossBufferingAndBackground() {
        assertEquals(10, state.countdown(0, 10, true, true))
        assertEquals(7, state.countdown(3_250, 10, true, true))
        assertEquals(7, state.countdown(3_500, 10, true, false))
        assertEquals(7, state.countdown(9_000, 10, true, true))
        state.suspendClock()
        assertEquals(7, state.countdown(90_000, 10, true, true))
        assertEquals(0, state.countdown(96_750, 10, true, true))
    }

    @Test fun autoOffLeavesManualAdvanceAndReenablingGetsFullTime() {
        assertNull(state.countdown(0, 5, false, true))
        assertNull(state.countdown(60_000, 5, false, true))
        assertEquals(5, state.countdown(60_001, 5, true, true))
        assertNull(state.countdown(62_000, 5, false, true))
        assertTrue(state.claimAdvance())
        state.reachedEnd()
        assertFalse(state.claimAtEnd(false))
    }

    @Test fun cancelPersistsThroughSeekingAndEndOfEpisode() {
        state.countdown(0, 10, true, true)
        state.cancel()
        state.resetClock()
        assertNull(state.countdown(50_000, 10, true, true))
        state.reachedEnd()
        assertFalse(state.claimAtEnd(false))
        assertFalse(state.claimAdvance())
        assertTrue(FireTvUpNext().claimAdvance())
    }

    @Test fun eofWithTemporarilyHiddenCardPreservesRemainingCountdown() {
        state.countdown(0, 10, true, true)
        assertEquals(6, state.countdown(4_000, 10, true, true))
        state.suspendClock()
        state.reachedEnd()
        assertFalse(state.claimAtEnd(cardEligible = true))
        assertEquals(6, state.countdown(60_000, 10, true, state.verifiedEnd))
        assertEquals(0, state.countdown(66_000, 10, true, state.verifiedEnd))
        assertTrue(state.claimAdvance())
        assertFalse(state.claimAtEnd(cardEligible = false))
    }

    @Test fun eofWaitsForOutstandingLookupEvenBeforeFirstCard() {
        state.reachedEnd()
        assertFalse(state.claimAtEnd(cardEligible = false, lookupPending = true))
        assertFalse(state.claimAtEnd(cardEligible = true))
        state.cancel()
        assertFalse(state.claimAtEnd(cardEligible = false))
        assertFalse(state.claimAdvance())
    }

    @Test fun onlyVerifiedEofWithoutAnEligibleCardUsesLegacyAdvanceOnce() {
        assertFalse(state.claimAtEnd(cardEligible = false))
        state.reachedEnd()
        assertTrue(state.claimAtEnd(cardEligible = false))
        assertFalse(state.claimAdvance())
        assertFalse(state.claimAtEnd(cardEligible = false))
    }

    @Test fun seekBeforeCreditsClearsEndedStateAndRestartsCountdownOnReturn() {
        state.countdown(0, 10, true, true)
        state.countdown(6_000, 10, true, true)
        state.reachedEnd()
        state.leftEnd()
        state.resetClock()
        assertFalse(state.claimAtEnd(cardEligible = false))
        assertEquals(10, state.countdown(60_000, 10, true, true))
    }

    @Test fun catalogueReplacesLaterLocalEpisodeRegardlessOfArrivalOrder() {
        val show = VideoIdentity("Show", season = 1, episode = 4)
        fun episode(season: Int, number: Int, metadata: CatalogueEpisode? = null) =
            PlayerEpisode(show.copy(season = season, episode = number), "Episode $number", null, metadata)
        val local = episode(2, 1)
        val next = episode(1, 5, CatalogueEpisode(5, "Next", true))
        assertSame(next, preferredNext(show, local, next))
        assertSame(next, preferredNext(show, episode(1, 7), next))
        assertSame(next, preferredNext(show, next, local))
        assertSame(next, preferredNext(show, next, episode(1, 5)))
        assertSame(local, preferredNext(show, local, episode(1, 4)))
        assertSame(local, preferredNext(show, local, episode(1, 5, CatalogueEpisode(5, "Future", false))))
    }

    @Test fun failedAdvanceReleasesOnceAndCannotRetriggerAtCountdownOrEof() {
        state.countdown(0, 10, true, true)
        assertEquals(0, state.countdown(10_000, 10, true, true))
        assertTrue(state.claimAdvance())
        state.releaseAdvance()
        state.releaseAdvance()
        assertFalse(state.advancing)
        assertTrue(state.dismissed)
        assertNull(state.countdown(11_000, 10, true, true))
        state.reachedEnd()
        assertFalse(state.claimAtEnd(cardEligible = false))
        assertFalse(state.claimAdvance())
    }

    @Test fun failedEofAdvanceStaysDismissedAndUnrelatedCancellationIsInert() {
        state.releaseAdvance()
        assertFalse(state.dismissed)
        state.reachedEnd()
        assertTrue(state.claimAtEnd(cardEligible = false))
        state.releaseAdvance()
        assertFalse(state.advancing)
        assertFalse(state.claimAtEnd(cardEligible = false))
        assertNull(state.countdown(0, 10, true, true))
    }

    private fun recreate() = FireTvUpNext(state.dismissed, state.verifiedEnd, state.elapsed)

    @Test fun recreationDropsInFlightClaimAndRetainsEpisodeState() {
        state.countdown(0, 10, true, true)
        state.countdown(3_000, 10, true, true)
        state.reachedEnd()
        assertTrue(state.claimAdvance())
        val restored = recreate()
        assertFalse(restored.advancing)
        assertFalse(restored.dismissed)
        assertTrue(restored.verifiedEnd)
        assertEquals(3_000L, restored.elapsed)
        assertTrue(restored.claimAdvance())
        assertFalse(restored.claimAdvance())
        state.releaseAdvance()
        assertTrue(recreate().dismissed)
    }

    @Test fun recreationRetainsVerifiedEndTimeAndCancellation() {
        state.countdown(0, 10, true, true)
        state.countdown(3_000, 10, true, true)
        state.reachedEnd()
        val restored = recreate()
        assertTrue(restored.verifiedEnd)
        assertEquals(7, restored.countdown(30_000, 10, true, restored.verifiedEnd))
        state.cancel()
        assertFalse(recreate().claimAtEnd(cardEligible = false))
    }
}
