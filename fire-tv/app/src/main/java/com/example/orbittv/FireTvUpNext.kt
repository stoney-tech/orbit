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

// Both sources are scoped to the same series by PlayerMedia. A late library result
// must not replace an earlier episode found by the catalogue.
internal fun preferredNext(show: VideoIdentity, known: PlayerEpisode?, candidate: PlayerEpisode): PlayerEpisode? {
    val season = candidate.identity.season ?: return known
    val number = candidate.identity.episode ?: return known
    val currentSeason = show.season ?: return known
    val currentNumber = show.episode ?: return known
    if (!candidate.playable || season < currentSeason ||
        (season == currentSeason && number <= currentNumber)) return known
    val knownSeason = known?.identity?.season ?: return candidate
    return when {
        season != knownSeason -> if (season < knownSeason) candidate else known
        number != known.currentNumber -> if (number < known.currentNumber) candidate else known
        known.metadata != null -> known
        else -> candidate
    }
}

/** Only episode state survives recreation. The advance belongs to the active request. */
internal class FireTvUpNext(
    dismissed: Boolean = false, verifiedEnd: Boolean = false, elapsed: Long = 0L,
) {
    var dismissed = dismissed
        private set
    var advancing = false
        private set
    var verifiedEnd = verifiedEnd
        private set
    var elapsed = elapsed
        private set
    private var lastTick: Long? = null

    fun cancel() { dismissed = true }

    fun claimAdvance(): Boolean {
        if (dismissed || advancing) return false
        advancing = true
        return true
    }

    fun releaseAdvance() {
        if (!advancing) return
        // A failed advance must not immediately retry on the next tick or at EOF.
        advancing = false
        dismissed = true
    }

    fun reachedEnd() { verifiedEnd = true }

    fun leftEnd() { verifiedEnd = false }

    // Visibility can change while a panel, seek or request is in progress.
    fun claimAtEnd(cardEligible: Boolean, lookupPending: Boolean = false) =
        verifiedEnd && !cardEligible && !lookupPending && claimAdvance()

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
