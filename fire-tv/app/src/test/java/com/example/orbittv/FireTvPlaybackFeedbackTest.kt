package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FireTvPlaybackFeedbackTest {
    @Test fun showsOpeningUntilTheRequestedVideoStarts() {
        assertEquals("Opening video", fireTvVideoLoading(
            prepared = false, started = false, buffering = false, playRequested = false, failed = false))
        assertEquals("Opening video", fireTvVideoLoading(
            prepared = true, started = false, buffering = false, playRequested = true, failed = false))
        assertNull(fireTvVideoLoading(
            prepared = true, started = true, buffering = false, playRequested = true, failed = false))
    }

    @Test fun realBufferingDoesNotCoverAManuallyPausedOrFailedSession() {
        assertEquals("Buffering video", fireTvVideoLoading(
            prepared = true, started = true, buffering = true, playRequested = true, failed = false))
        assertNull(fireTvVideoLoading(
            prepared = true, started = false, buffering = true, playRequested = false, failed = false))
        assertNull(fireTvVideoLoading(
            prepared = true, started = true, buffering = true, playRequested = true, failed = true))
        assertEquals("Finding source…", fireTvVideoLoading(
            prepared = true, started = true, buffering = false, playRequested = false, failed = true,
            openingSource = "Finding source…"))
    }

    @Test fun seekReadoutShowsOriginTargetTotalAndUnknownDuration() {
        val seek = FireTvSeekReadout(position = 3_599_200, target = 3_609_700, duration = 7_342_000)
        assertEquals("59:59 → 1:00:09", seek.elapsed)
        assertEquals("2:02:22", seek.total)
        val unknown = FireTvSeekReadout(position = 1_400, target = null, duration = -1)
        assertEquals("Duration unknown", unknown.elapsed)
        assertEquals("–", unknown.total)
        val end = FireTvSeekReadout(position = 15_100, target = 20_000, duration = 20_000)
        assertEquals(19_750L, end.playableTarget)
        assertEquals("0:15 → 0:19", end.elapsed)
        assertEquals("0:20", end.total)
    }
}
