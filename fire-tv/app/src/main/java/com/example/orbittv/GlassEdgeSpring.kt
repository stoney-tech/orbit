package com.example.orbittv

import kotlin.math.exp
import kotlin.math.sin

/** A one-shot, bounded response in material coordinates. It never moves the interaction rectangle. */
internal class GlassEdgeSpring {
    private var startedAt = -1L

    val active get() = startedAt >= 0L

    fun trigger(nowMillis: Long) {
        // Repeated controls replace the old impulse instead of accumulating velocity.
        startedAt = nowMillis
    }

    fun cancel() { startedAt = -1L }

    /** The decorative material bends by at most 2.5% of its short side. */
    fun offset(nowMillis: Long, shortSide: Float, density: Float, strength: Float): Float {
        val maximum = minOf(shortSide.coerceAtLeast(0f) * .025f, 3.6f * density.coerceAtMost(1.5f))
        return displacement(nowMillis) * maximum * strength.coerceIn(0f, 1f)
    }

    fun displacement(nowMillis: Long): Float {
        if (!active) return 0f
        val elapsed = (nowMillis - startedAt).coerceAtLeast(0L)
        if (elapsed >= 300L) {
            cancel()
            return 0f
        }
        val seconds = elapsed * .001
        return (2.15 * exp(-17.0 * seconds) * sin(27.0 * seconds)).toFloat().coerceIn(-1f, 1f)
    }
}
