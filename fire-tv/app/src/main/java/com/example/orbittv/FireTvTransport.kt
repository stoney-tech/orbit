package com.example.orbittv

/** A pending seek is an input target, never a native position or a checkpoint. */
internal class FireTvTransport {
    var pendingMs: Long? = null
        private set

    fun cancelSeek() { pendingMs = null }

    fun seekTo(targetMs: Long, send: (Long) -> Boolean) {
        pendingMs = targetMs.takeIf(send)
    }

    fun skip(positionMs: Long, durationMs: Long, offsetMs: Long, seeking: Boolean, send: (Long) -> Boolean): Long {
        if (!seeking) cancelSeek()
        val origin = pendingMs ?: positionMs
        val target = skipPosition(origin, durationMs, offsetMs)
        if (target != origin) seekTo(target, send)
        return target
    }

    companion object {
        const val IDLE_MS = 3_000L

        // Session commands bypass dispatchKeyEvent. Only an accepted change resets visible controls.
        inline fun changePlayback(
            play: Boolean, requested: Boolean, awaitingFocus: Boolean, refreshIdle: Boolean,
            resetIdle: () -> Unit, change: () -> Boolean,
        ): Boolean {
            if (requested == play && (play || !awaitingFocus)) return false
            if (change() != play) return false
            if (refreshIdle) resetIdle()
            return true
        }
    }
}
