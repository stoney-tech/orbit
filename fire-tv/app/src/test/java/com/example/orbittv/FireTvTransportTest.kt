package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class FireTvTransportTest {
    @Test fun repeatedAndReversedStepsUseTheOutstandingTargetUntilAcknowledged() {
        val input = FireTvTransport()
        val sent = mutableListOf<Long>()
        fun step(delta: Long) = input.skip(50_000, 120_000, delta, seeking = sent.isNotEmpty()) { sent.add(it) }
        assertEquals(60_000L, step(10_000))
        assertEquals(70_000L, step(10_000))
        assertEquals(60_000L, step(-10_000))
        assertEquals(50_000L, step(-10_000))
        assertEquals(listOf(60_000L, 70_000L, 60_000L, 50_000L), sent)
        assertEquals(36_000L, input.skip(66_000, 120_000, -30_000, seeking = false) { sent.add(it) })
    }

    @Test fun absoluteSeekReplacesTheTargetAndCancellationNeverTransfersIt() {
        val input = FireTvTransport()
        input.seekTo(88_000) { true }
        input.seekTo(65_000) { true }
        assertEquals(70_000L, input.skip(10_000, 120_000, 5_000, seeking = true) { true })
        input.cancelSeek()
        assertNull(input.pendingMs)
        assertEquals(15_000L, input.skip(10_000, 120_000, 5_000, seeking = true) { false })
        assertNull(input.pendingMs)
    }

    @Test fun holdingAtTheBoundaryAddsNoDuplicateCommand() {
        val input = FireTvTransport()
        val sent = mutableListOf<Long>()
        repeat(3) { input.skip(1_000, 60_000, -5_000, seeking = it > 0) { target -> sent.add(target) } }
        assertEquals(listOf(0L), sent)
        assertEquals(5_000L, input.skip(1_000, 60_000, 5_000, seeking = true) { sent.add(it) })
    }

    @Test fun onlyAnAcceptedVisibleSessionChangeRearmsTheIdleDeadline() {
        var deadline = FireTvTransport.IDLE_MS
        var now = 2_900L
        var changes = 0
        fun change(play: Boolean, requested: Boolean, visible: Boolean, accepted: Boolean = true) =
            FireTvTransport.changePlayback(play, requested, awaitingFocus = false, refreshIdle = visible,
                resetIdle = { deadline = now + FireTvTransport.IDLE_MS }) {
                changes++
                if (accepted) play else requested
            }
        assertTrue(change(play = false, requested = true, visible = true))
        assertEquals(5_900L, deadline)
        now = 3_100L
        assertFalse(change(play = false, requested = false, visible = true))
        assertEquals(1, changes)
        assertFalse(change(play = true, requested = false, visible = true, accepted = false))
        assertTrue(change(play = true, requested = false, visible = false))
        assertEquals(5_900L, deadline)
    }

    @Test fun explicitPauseStillCancelsADeferredFocusRequest() {
        var paused = false
        assertTrue(FireTvTransport.changePlayback(false, false, awaitingFocus = true, refreshIdle = false,
            resetIdle = { fail("Hidden controls must stay hidden") }) { paused = true; false })
        assertTrue(paused)
    }
}
