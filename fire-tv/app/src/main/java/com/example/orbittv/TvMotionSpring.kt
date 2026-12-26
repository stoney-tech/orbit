package com.example.orbittv

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin

/**
 * Unit travel, velocity in units/second, time on the monotonic frame clock.
 * One closed-form step solves x'' + 44x' + 773x = 0 relative to the current target.
 * A full step peaks at 1 + exp(-22π/17) and settles without a long animation tail.
 */
internal class TvMotionSpring(initial: Float = 0f) {
    var value = if (initial.isFinite()) initial.coerceIn(0f, 1f) else 0f
        private set
    var velocity = 0f
        private set
    var target = value
        private set
    var active = false
        private set

    private var lastFrame = Long.MIN_VALUE
    private var elapsed = 0L

    fun snap(value: Float) {
        target = if (value.isFinite()) value.coerceIn(0f, 1f) else 0f
        this.value = target
        velocity = 0f
        active = false
        lastFrame = Long.MIN_VALUE
        elapsed = 0L
    }

    /** Retarget in place. Repeated key events never restart the settling deadline. */
    fun retarget(value: Float) {
        if (!value.isFinite()) return
        val next = value.coerceIn(0f, 1f)
        if (target == next) return
        target = next
        elapsed = 0L
        active = this.value != target || velocity != 0f
        if (!active) snap(target)
    }

    /** Read value even on the final frame. The return value requests another frame. */
    fun advance(frameTimeNanos: Long): Boolean {
        if (!active) return false
        if (lastFrame == Long.MIN_VALUE) {
            lastFrame = frameTimeNanos
            return true
        }
        if (frameTimeNanos <= lastFrame) return true
        val delta = frameTimeNanos - lastFrame
        lastFrame = frameTimeNanos
        if (delta <= 0L || delta >= 290_000_000L - elapsed) {
            snap(target)
            return false
        }
        elapsed += delta
        val dt = minOf(delta, 42_000_000L) * 1e-9
        val decay = exp(-22.0 * dt)
        val c = cos(17.0 * dt)
        val s = sin(17.0 * dt) / 17.0
        val x = (value - target).toDouble()
        val v = velocity.toDouble()
        value = (target + decay * (x * c + (v + 22.0 * x) * s)).toFloat().coerceIn(-.025f, 1.025f)
        velocity = (decay * (v * c - (22.0 * v + 773.0 * x) * s)).toFloat().coerceIn(-16f, 16f)
        if (abs(value - target) <= .002f && abs(velocity) <= .15f) snap(target)
        return active
    }
}
