package com.example.orbittv

import java.net.SocketTimeoutException

/** Main-thread decisions for a single Fire TV player. A restart event can arrive while paused. */
internal class FireTvStartup {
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

    // A native restart during an initial seek isn't proof that the video played.
    fun allowsFallback(timeout: Boolean, nativeFailure: Boolean, restarted: Boolean) =
        if (timeout) !advanced else !nativeFailure && !restarted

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
