package com.example.orbittv

// Generated from shared-app-inputs/app/reactive-graphics-core.ts by scripts/sync-visualizer-core.cjs.
internal object OrbitReactiveCore {
    const val reactiveSubBassHz = 25

    const val reactiveBassHz = 60

    const val reactiveLowMidHz = 160

    const val reactiveMidHz = 400

    const val reactiveUpperMidHz = 1200

    const val reactiveTrebleHz = 4000

    const val reactiveTopHz = 12000

    const val reactiveSpectrumSize = 48

    const val reactiveHistoryRows = 88

    const val reactiveRowSeconds = 0.045f

    const val reactiveNoise = 0.0003f

    const val reactiveReference = 0.035f

    const val reactiveMinGain = 0.8f

    const val reactiveMaxGain = 42

    const val reactiveMaxAge = 0.35f

    const val reactiveWorldHalfWidth = 4.4f

    const val reactiveHorizon = 0.46f

    const val reactiveNearHeight = 0.54f

    const val reactiveDepthFactor = 7

    const val reactiveLowColumns = 64

    const val reactiveLowRows = 32

    const val reactiveBalancedColumns = 112

    const val reactiveBalancedRows = 56

    const val reactiveHighColumns = 176

    const val reactiveHighRows = 88

    const val reactiveSubBassAttack = 0.040f

    const val reactiveSubBassRelease = 0.360f

    const val reactiveBassAttack = 0.025f

    const val reactiveBassRelease = 0.260f

    const val reactiveLowMidAttack = 0.045f

    const val reactiveLowMidRelease = 0.240f

    const val reactiveMidAttack = 0.035f

    const val reactiveMidRelease = 0.180f

    const val reactiveUpperMidAttack = 0.025f

    const val reactiveUpperMidRelease = 0.150f

    const val reactiveTrebleAttack = 0.015f

    const val reactiveTrebleRelease = 0.110f

    fun reactiveFollow(previous: Float, target: Float, dt: Float, tau: Float): Float =
        previous + (target - previous) * (1f - kotlin.math.exp(-kotlin.math.max(0f, kotlin.math.min(0.2f, dt)) / tau))

    fun reactiveAmplitude(linear: Float, gain: Float): Float =
        kotlin.math.max(0f, kotlin.math.min(1f, (linear - reactiveNoise) * gain))

    fun reactiveDepthScale(depth: Float): Float =
        1f / (1f + depth * reactiveDepthFactor)

    fun reactiveDisplacement(subBass: Float, bass: Float, lowMid: Float, mid: Float, upperMid: Float, treble: Float, local: Float, broadShape: Float, shoulderShape: Float, detailShape: Float): Float =
        0.10f * subBass + 0.065f * bass * (0.55f + 0.45f * broadShape) + 0.035f * lowMid * (0.45f + 0.55f * shoulderShape) + 0.075f * mid * local + 0.025f * upperMid * (0.4f + 0.6f * detailShape) + 0.012f * treble * local
}
