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
        assertFalse(state.claimAtEnd(false))
    }

    @Test fun cancelPersistsThroughSeekingAndEndOfEpisode() {
        state.countdown(0, 10, true, true)
        state.cancel()
        state.resetClock()
        assertNull(state.countdown(50_000, 10, true, true))
        assertFalse(state.claimAtEnd(false))
        assertFalse(state.claimAdvance())
        assertTrue(FireTvUpNext().claimAdvance())
    }

    @Test fun shortCreditsKeepCountdownCancellableAndOnlyOneAdvanceCanWin() {
        state.countdown(0, 10, true, true)
        assertFalse(state.claimAtEnd(cardVisible = true))
        assertEquals(0, state.countdown(10_000, 10, true, true))
        assertTrue(state.claimAdvance())
        assertFalse(state.claimAdvance())
        assertFalse(state.claimAtEnd(false))
        val noCard = FireTvUpNext()
        assertTrue(noCard.claimAtEnd(false))
        assertFalse(noCard.claimAdvance())
    }
}
