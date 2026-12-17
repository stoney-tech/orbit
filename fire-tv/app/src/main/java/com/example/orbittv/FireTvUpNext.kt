package com.example.orbittv

import kotlin.math.ceil

internal fun hiddenIntroSelect(hidden: Boolean, select: Boolean, buttonVisible: Boolean, kind: String?) =
    hidden && select && buttonVisible && kind == "intro"

internal fun creditsStartMs(duration: Long, seekable: Boolean, marker: Long?, leadSeconds: Int): Long? {
    if (!seekable || duration <= 0) return null
    val earliest = ceil(duration * .60).toLong()
    return marker?.takeIf { it in earliest until duration }
        ?: maxOf(earliest, duration - leadSeconds * 1000L)
}

/** One instance per episode. Card actions and verified EOF share a single advance. */
internal class FireTvUpNext {
    var dismissed = false
        private set
    var advancing = false
        private set
    private var elapsed = 0L
    private var lastTick: Long? = null

    fun cancel() { dismissed = true }

    fun claimAdvance(): Boolean {
        if (dismissed || advancing) return false
        advancing = true
        return true
    }

    fun claimAtEnd(cardVisible: Boolean) = !cardVisible && claimAdvance()

    fun suspendClock() { lastTick = null }

    fun resetClock() {
        suspendClock()
        elapsed = 0L
    }

    // Count foreground playback time only. Pausing or buffering preserves time remaining.
    fun countdown(now: Long, seconds: Int, automatic: Boolean, running: Boolean): Int? {
        if (dismissed || advancing || !automatic) {
            resetClock()
            return null
        }
        if (running) {
            lastTick?.let { elapsed += (now - it).coerceAtLeast(0L) }
            lastTick = now
        } else suspendClock()
        return ((seconds * 1000L - elapsed + 999L) / 1000L).coerceAtLeast(0L).toInt()
    }
}
