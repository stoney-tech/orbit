package com.example.orbittv

import java.net.SocketTimeoutException

internal fun sourceSwitchPaused(failed: Boolean, wanted: Boolean, running: Boolean) =
    if (BuildConfig.FIRE_TV && failed) !wanted else !running

/** Main-thread decisions for a single Fire TV player. A restart event can arrive while paused. */
internal class FireTvStartup {
    private var unpauseIssued = false
    private var interrupted = false
    private var retryUntil: Long? = null
    private var cacheHighWater = 0L
    private var metadataRetried = false
    private var seekRetried = false
    var advanced = false
        private set

    val retrying get() = retryUntil != null
    val awaitingFocus get() = interrupted

    fun focusLost(wanted: Boolean) {
        interrupted = interrupted || wanted
        cancelRetry()
    }

    fun focusReturned(): Boolean = interrupted.also { interrupted = false }

    // The caller has latched the play intent. Only dispatch to mpv when ready.
    fun canPlayNow(prepared: Boolean, visible: Boolean): Boolean {
        interrupted = false
        return prepared && visible
    }

    fun background(wanted: Boolean): Boolean {
        cancelRetry()
        // The service abandons focus on background, so no gain callback is owed.
        val pending = focusReturned()
        return wanted || pending
    }

    fun userPause() {
        interrupted = false
        cancelRetry()
    }

    fun cancelRetry() { retryUntil = null }

    fun retryBlockedStart(now: Long): Boolean {
        val deadline = retryUntil ?: (now + 4_000).also { retryUntil = it }
        return now < deadline
    }

    fun needsWatchdog(wanted: Boolean, visible: Boolean, buffering: Boolean) =
        wanted && visible && (!advanced || buffering)

    fun unpauseIssued() { unpauseIssued = true }

    // mpv can send RESTART during the initial seek while still paused.
    fun timedOutBeforeUnpause(timeout: Boolean) = timeout && !unpauseIssued && !advanced

    fun allowsFallback(timeout: Boolean, nativeFailure: Boolean, restarted: Boolean) =
        !advanced && (!nativeFailure || timeout) && (!restarted || timedOutBeforeUnpause(timeout))

    fun observeClock(previous: Long, current: Long, playing: Boolean): Boolean {
        if (advanced || !playing || previous < 0 || current <= previous) return false
        advanced = true
        cancelRetry()
        return true
    }

    // Ignore repeated observations and backwards jumps when measuring buffer progress.
    fun cacheAdvanced(untilMs: Long): Boolean {
        if (untilMs < cacheHighWater + 1_000) return false
        cacheHighWater = untilMs
        return true
    }

    fun retryMetadata() = (!metadataRetried).also { metadataRetried = true }
    fun retryInitialSeek() = (!seekRetried).also { seekRetried = true }
}

// Only idempotent startup commands may opt in. Keep ordering with later pause/seek commands.
internal inline fun <T> retryStartupTimeout(enabled: Boolean, attempt: (retry: Boolean) -> T): T =
    try {
        attempt(false)
    } catch (timeout: SocketTimeoutException) {
        if (!enabled) throw timeout
        attempt(true)
    }

/** QA diagnostics: FireTvStartup state for OrbitMpvDiag lines. */
internal fun FireTvStartup.diagState() =
    "advanced=$advanced retrying=$retrying awaitingFocus=$awaitingFocus"

/**
 * QA hardening: a required control-link command timed out. If playback is progressing (playback-restart seen or
 * time-pos advancing recently), one stray timeout is tolerated instead of raising the "stopped responding" dialog;
 * a link probe then fails playback only if the link is truly dead. Connection errors and rejected commands are unchanged.
 */
internal fun tolerateFireTvStrayTimeout(fireTv: Boolean, timedOut: Boolean, progressing: Boolean) =
    fireTv && timedOut && progressing
