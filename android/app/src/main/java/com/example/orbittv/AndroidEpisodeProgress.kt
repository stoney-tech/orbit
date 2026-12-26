package com.example.orbittv

import kotlin.math.abs

/** mpv can report a seek target as time-pos before decoding a frame there. */
internal class AndroidEpisodeProgress {
    var checkpoint = 0L
        private set
    var hasVerifiedProgress = false
        private set

    private var eventAtMs = 0L
    private var clockAtMs = 0L
    private var lastAdvanceAtMs: Long? = null
    private var lastAdvanceDurationMs = 0L

    fun reset(initialPositionMs: Long, nowMs: Long) {
        checkpoint = initialPositionMs.coerceAtLeast(0L)
        hasVerifiedProgress = false
        eventAtMs = nowMs
        discontinuity(nowMs)
    }

    fun discontinuity(nowMs: Long) {
        if (nowMs < eventAtMs) return
        eventAtMs = nowMs
        clockAtMs = nowMs
        lastAdvanceAtMs = null
    }

    fun observe(rawPositionMs: Long, durationMs: Long, nowMs: Long, advancing: Boolean, speed: Double) {
        if (nowMs < eventAtMs) return
        eventAtMs = nowMs
        if (!advancing) {
            clockAtMs = nowMs
            return
        }
        if (rawPositionMs !in 0 until durationMs || !speed.isFinite() || speed <= 0.0) return
        val movement = rawPositionMs - checkpoint
        val permitted = (nowMs - clockAtMs) * speed + POSITION_ALLOWANCE_MS
        if (movement <= 0 || movement > permitted) return

        checkpoint = rawPositionMs
        hasVerifiedProgress = true
        clockAtMs = nowMs
        lastAdvanceAtMs = nowMs
        lastAdvanceDurationMs = durationMs
    }

    // Resume requires the exact checkpoint. For a settled transport seek, mpv may
    // land on a different frame. Use its measured position as the new anchor.
    fun confirmSeek(targetMs: Long, actualMs: Long, durationMs: Long, nowMs: Long,
                    requireExact: Boolean = true): Boolean {
        if (nowMs < eventAtMs) return false
        discontinuity(nowMs)
        if (targetMs !in 0 until durationMs || actualMs !in 0 until durationMs ||
            targetMs > 0 && actualMs == 0L ||
            requireExact && abs(targetMs - actualMs) > POSITION_ALLOWANCE_MS) return false

        checkpoint = actualMs
        hasVerifiedProgress = true
        return true
    }

    enum class Settlement { PENDING, CONFIRMED, TIMED_OUT }

    fun settleSeek(targetMs: Long, actualMs: Long?, durationMs: Long, nowMs: Long,
                   requireExact: Boolean, atDeadline: Boolean): Settlement {
        if (actualMs != null && confirmSeek(targetMs, actualMs, durationMs, nowMs, requireExact))
            return Settlement.CONFIRMED
        return if (atDeadline) Settlement.TIMED_OUT else Settlement.PENDING
    }

    fun canComplete(durationMs: Long, nowMs: Long): Boolean {
        val lastAdvance = lastAdvanceAtMs ?: return false
        if (nowMs < eventAtMs || nowMs - lastAdvance > COMPLETION_RECENCY_MS ||
            checkpoint !in 0 until durationMs ||
            abs(durationMs - lastAdvanceDurationMs) > POSITION_ALLOWANCE_MS) return false

        // Watch only after real advancement close to the end. Scale the window for short clips.
        val remainingToleranceMs = (durationMs / 10).coerceIn(100L, 2_500L)
        return durationMs - checkpoint <= remainingToleranceMs
    }

    private companion object {
        const val POSITION_ALLOWANCE_MS = 500L
        const val COMPLETION_RECENCY_MS = 4_000L
    }
}
