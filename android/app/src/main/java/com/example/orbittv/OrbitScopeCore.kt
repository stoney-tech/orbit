package com.example.orbittv

// Generated from shared-app-inputs/app/oscilloscope-core.ts by scripts/sync-visualizer-core.cjs.
internal object OrbitScopeCore {
    const val scopePoints = 172

    const val scopeWindowSeconds = 0.014f

    const val scopeTriggerShare = 0.65f

    const val scopeInset = 0.075f

    const val scopeBaseline = 0.49f

    const val scopeAmplitude = 0.22f

    const val scopeGridTop = 0.21f

    const val scopeGridBottom = 0.76f

    const val scopeGridColumns = 12

    const val scopeGridRows = 8

    const val scopeGridAlpha = 0.12f

    const val scopeGridWidth = 0.7f

    const val scopeDefaultThickness = 1.6f

    const val scopeAgcTarget = 0.6f

    const val scopeAgcFloor = 0.04f

    const val scopeAgcMaxGain = 3.0f

    fun scopeFrameSeconds(elapsed: Float): Float =
        kotlin.math.max(0f, kotlin.math.min(elapsed, 0.1f))

    fun scopeWindow(rate: Float, capacity: Float): Float =
        kotlin.math.min(capacity, kotlin.math.max(2f, kotlin.math.floor(rate * scopeWindowSeconds + 0.5f)))

    fun scopeTriggerRange(available: Float, window: Float): Float =
        kotlin.math.min(available, kotlin.math.ceil(window * scopeTriggerShare))

    fun scopeSampleOffset(point: Float, window: Float): Float =
        kotlin.math.floor(point / (scopePoints - 1f) * (window - 1f) + 0.5f)

    fun scopeAttack(dt: Float, smoothing: Float): Float =
        1f - kotlin.math.exp(-dt / (0.012f + smoothing * 0.075f))

    fun scopeRelease(dt: Float, smoothing: Float): Float =
        1f - kotlin.math.exp(-dt / (0.075f + smoothing * 0.18f))

    fun scopeAgcRise(dt: Float): Float =
        1f - kotlin.math.exp(-dt / 0.05f)

    fun scopeAgcFall(dt: Float): Float =
        1f - kotlin.math.exp(-dt / 1.2f)

    fun scopeAgcGain(envelope: Float): Float =
        kotlin.math.min(scopeAgcMaxGain, kotlin.math.max(1f, scopeAgcTarget / kotlin.math.max(scopeAgcFloor, envelope)))

    fun scopeTraceAlpha(bass: Float, brightness: Float): Float =
        kotlin.math.min(1f, brightness * (0.74f + bass * 0.25f))

    fun scopeGlow(bass: Float, glow: Float): Float =
        glow * (2f + bass * 5f)
}
