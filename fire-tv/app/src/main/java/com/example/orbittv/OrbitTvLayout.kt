package com.example.orbittv

internal object OrbitTvLayout {
    const val settingsBottomDp = 24
    const val navigationScrim = 0xb0000000.toInt()
    const val transportGapDp = 8

    // Leave a gap inside the safe area, with a two-gap minimum on TVs reporting no overscan.
    fun transportInset(safePx: Int, gapPx: Int) = maxOf(safePx, gapPx) + gapPx

    // Reveal trailing non-focusable copy without scrolling the last control above the viewport.
    fun settingsEndScroll(contentBottom: Int, viewport: Int, padding: Int, focusTop: Int, margin: Int) =
        minOf(contentBottom + padding - viewport, focusTop - margin).coerceAtLeast(0)
}
