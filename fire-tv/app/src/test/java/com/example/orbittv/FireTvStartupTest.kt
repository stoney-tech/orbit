package com.example.orbittv

import java.net.SocketTimeoutException
import org.junit.Assert.*
import org.junit.Test

class FireTvStartupTest {
    private val start = FireTvStartup()

    @Test fun failedSourcePreservesPlayIntentOnlyOnFireTv() {
        assertEquals(!BuildConfig.FIRE_TV, sourceSwitchPaused(failed = true, wanted = true, running = false))
        assertTrue(sourceSwitchPaused(failed = true, wanted = false, running = false))
    }

    @Test fun ordinarySourceSwitchUsesRunningStateRegardlessOfIntent() {
        for (wanted in listOf(false, true)) {
            assertTrue(sourceSwitchPaused(failed = false, wanted = wanted, running = false))
            assertFalse(sourceSwitchPaused(failed = false, wanted = wanted, running = true))
        }
    }

    @Test fun focusCanReturnBeforePreparationWithoutLosingPlay() {
        start.focusLost(true)
        start.focusLost(false)
        assertTrue(start.focusReturned())
        assertFalse(start.focusReturned())
    }

    @Test fun userPauseWinsOverLateFocusAndRetry() {
        start.retryBlockedStart(0)
        start.focusLost(true)
        assertFalse(start.retrying)
        start.userPause()
        assertFalse(start.focusReturned())
        start.focusLost(false)
        assertFalse(start.focusReturned())
    }

    @Test fun earlyPlayDefersDispatchAndSupersedesStaleFocusGain() {
        start.focusLost(true)
        assertFalse(start.canPlayNow(prepared = false, visible = true))
        assertFalse(start.focusReturned())
        assertFalse(start.canPlayNow(prepared = true, visible = false))
        assertTrue(start.canPlayNow(prepared = true, visible = true))
    }

    @Test fun backgroundSuspendsRetriesButDoesNotBecomeUserPause() {
        start.retryBlockedStart(0)
        val wanted = start.background(true)
        assertTrue(wanted)
        assertFalse(start.retrying)
        assertFalse(start.needsWatchdog(wanted, visible = false, buffering = true))
        assertTrue(start.needsWatchdog(wanted, visible = true, buffering = false))
        start.userPause()
        assertFalse(start.background(false))
    }

    @Test fun backgroundKeepsInterruptedPlayUnlessUserPaused() {
        start.focusLost(true)
        assertTrue(start.background(false))
        assertFalse(start.focusReturned())
        start.focusLost(true)
        start.userPause()
        assertFalse(start.background(false))
    }

    @Test fun afterUnpauseAndRestartNoTimeoutCanSwitchSources() {
        start.unpauseIssued()
        assertFalse(start.timedOutBeforeUnpause(true))
        assertFalse(start.allowsFallback(timeout = true, nativeFailure = true, restarted = true))
        assertFalse(start.allowsFallback(timeout = true, nativeFailure = false, restarted = true))
        assertFalse(start.allowsFallback(timeout = false, nativeFailure = false, restarted = true))
    }

    @Test fun timeoutBeforeRestartKeepsFallbackButNonTimeoutNativeFailureDoesNot() {
        assertTrue(start.allowsFallback(timeout = true, nativeFailure = true, restarted = false))
        assertTrue(start.allowsFallback(timeout = true, nativeFailure = false, restarted = false))
        assertFalse(start.allowsFallback(timeout = false, nativeFailure = true, restarted = false))
        start.observeClock(0, 300, true)
        assertFalse(start.allowsFallback(timeout = true, nativeFailure = true, restarted = false))
    }

    @Test fun duplicateRequestsDoNotExtendTheStartWindow() {
        assertTrue(start.retryBlockedStart(100))
        assertTrue(start.retryBlockedStart(4_099))
        assertFalse(start.retryBlockedStart(4_100))
        start.userPause()
        assertFalse(start.retrying)
        assertTrue(start.retryBlockedStart(8_000))
        start.cancelRetry()
        assertFalse(start.retrying)
    }

    @Test fun aRestartOrSeekAloneDoesNotConfirmPlayback() {
        start.retryBlockedStart(0)
        assertFalse(start.observeClock(100, 100, true))
        assertFalse(start.observeClock(100, 101, false))
        assertFalse(start.advanced)
        assertTrue(start.observeClock(101, 102, true))
        assertTrue(start.advanced)
        assertFalse(start.retrying)
        assertFalse(start.observeClock(102, 103, true))
    }

    @Test fun watchdogSurvivesPreparationAndEarlyBufferingUntilRealProgress() {
        assertTrue(start.needsWatchdog(true, true, true))
        assertTrue(start.needsWatchdog(true, true, false))
        assertFalse(start.needsWatchdog(false, true, true))
        assertFalse(start.needsWatchdog(true, false, true))
        start.observeClock(0, 250, true)
        assertFalse(start.needsWatchdog(true, true, false))
        assertTrue(start.needsWatchdog(true, true, true))
    }

    @Test fun startupTimeoutCanSwitchSourcesEvenAfterPausedRestartButRejectionCannot() {
        assertTrue(start.allowsFallback(timeout = true, nativeFailure = true, restarted = true))
        assertFalse(start.allowsFallback(timeout = false, nativeFailure = true, restarted = false))
        assertTrue(start.allowsFallback(timeout = false, nativeFailure = false, restarted = false))
        start.observeClock(0, 250, true)
        assertFalse(start.allowsFallback(timeout = true, nativeFailure = true, restarted = true))
    }

    @Test fun onlyNewBufferProgressExtendsTheDeadline() {
        assertTrue(start.cacheAdvanced(5_000))
        assertFalse(start.cacheAdvanced(5_000))
        assertFalse(start.cacheAdvanced(0))
        assertFalse(start.cacheAdvanced(5_999))
        assertTrue(start.cacheAdvanced(6_000))
    }

    @Test fun metadataAndInitialSeekHaveSeparateSingleRetries() {
        assertTrue(start.retryMetadata())
        assertFalse(start.retryMetadata())
        assertTrue(start.retryInitialSeek())
        assertFalse(start.retryInitialSeek())
    }

    @Test fun ipcTimeoutGetsOneFreshAttempt() {
        val attempts = mutableListOf<Boolean>()
        val reply = retryStartupTimeout(true) { retry ->
            attempts.add(retry)
            if (!retry) throw SocketTimeoutException()
            "success"
        }
        assertEquals("success", reply)
        assertEquals(listOf(false, true), attempts)
    }

    @Test fun persistentTimeoutIsBoundedAndNormalControlsAreNotRetried() {
        for (startup in listOf(true, false)) {
            var attempts = 0
            assertThrows(SocketTimeoutException::class.java) {
                retryStartupTimeout(startup) { attempts++; throw SocketTimeoutException() }
            }
            assertEquals(if (startup) 2 else 1, attempts)
        }
    }

    @Test fun explicitRejectionIsFinal() {
        var attempts = 0
        assertEquals("rejected", retryStartupTimeout(true) { attempts++; "rejected" })
        assertEquals(1, attempts)
    }
}
