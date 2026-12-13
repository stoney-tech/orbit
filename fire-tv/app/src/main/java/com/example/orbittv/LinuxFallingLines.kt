package com.example.orbittv

// Generated from the shipped Linux scene’s app/falling-lines-core.ts by scripts/sync-visualizer-core.cjs.
internal object LinuxFallingLines {
    const val fallingPoints = 172

    const val fallingRows = 11

    const val fallingRowInterval = 0.17f

    const val fallingDefaultSpeed = 0.75f

    const val fallingDefaultSmoothing = 0.46f

    const val fallingDefaultThickness = 1.15f

    const val fallingDefaultGlow = 0.33f

    const val fallingSpacing = 0.064f

    const val fallingInset = 0.075f

    const val fallingTop = 0.12f

    const val fallingAmplitude = 0.37f

    const val fallingAmbientY = 0.42f

    const val fallingAmbientRadius = 0.76f

    fun fallingFrameSeconds(elapsed: Float): Float =
        kotlin.math.max(0f, kotlin.math.min(elapsed, 0.1f))

    fun fallingWindow(rate: Float, capacity: Float): Float =
        kotlin.math.min(capacity, kotlin.math.max(2f, kotlin.math.floor(rate * 0.014f + 0.5f)))

    fun fallingTriggerRange(available: Float, window: Float): Float =
        kotlin.math.min(available, kotlin.math.ceil(window * 0.65f))

    fun fallingRising(before: Float, after: Float, zero: Float): Boolean =
        before < zero && after >= zero

    fun fallingSampleOffset(point: Float, window: Float): Float =
        kotlin.math.floor(point / (fallingPoints - 1f) * (window - 1f) + 0.5f)

    fun fallingAttack(dt: Float, smoothing: Float): Float =
        1f - kotlin.math.exp(-dt / (0.012f + smoothing * 0.075f))

    fun fallingRelease(dt: Float, smoothing: Float): Float =
        1f - kotlin.math.exp(-dt / (0.075f + smoothing * 0.18f))

    fun fallingAdvance(dt: Float, speed: Float): Float =
        dt * speed / fallingRowInterval

    fun fallingOpacity(depth: Float, bass: Float, brightness: Float): Float =
        kotlin.math.max(0f, kotlin.math.min(1f, (0.78f - depth * 0.042f + bass * 0.16f) * kotlin.math.min(1f, 0.16f + depth) * kotlin.math.min(1f, (fallingRows - depth) / 1.6f) * brightness))

    fun fallingGlow(bass: Float, glow: Float): Float =
        glow * (2f + bass * 3f)

    fun fallingAmbientAlpha(bass: Float, brightness: Float): Float =
        kotlin.math.min(0.34f, (0.07f + bass * 0.10f) * brightness)
}
