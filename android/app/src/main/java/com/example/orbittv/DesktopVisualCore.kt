package com.example.orbittv

// Portable filter frequencies used by the platform’s legacy music signal.
internal object DesktopVisualCore {
    const val bassCutHz = 250

    const val midCutHz = 2000

    fun follow(dt: Float, seconds: Float): Float =
        1f - kotlin.math.exp(-dt / seconds)

    fun scopeBaseline(height: Float, row: Float): Float =
        height * (0.42f + row * 0.08f)

    fun scopeAmplitude(size: Float, row: Float): Float =
        size * (0.21f + row * 0.067f)
}
