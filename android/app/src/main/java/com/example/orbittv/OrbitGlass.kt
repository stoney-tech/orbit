package com.example.orbittv

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import androidx.core.graphics.ColorUtils

internal object OrbitGlass {
    private const val top = 0xef262c37.toInt()
    private const val bottom = 0xf2151921.toInt()
    private const val edge = 0x42a2afbf

    fun readableAccent(accent: Int, background: Int = 0xff3b414c.toInt()): Int {
        val color = accent or 0xff000000.toInt()
        val contrast = 4.55
        if (ColorUtils.calculateContrast(color, background) >= contrast) return color
        // Use the smallest shift that keeps the accent readable against its surface.
        val endpoint = if (ColorUtils.calculateContrast(Color.WHITE, background) >= contrast) Color.WHITE else Color.BLACK
        var lower = 0f
        var upper = 1f
        repeat(9) {
            val middle = (lower + upper) / 2
            val tone = ColorUtils.blendARGB(color, endpoint, middle)
            if (ColorUtils.calculateContrast(tone, background) >= contrast) upper = middle else lower = middle
        }
        return ColorUtils.blendARGB(color, endpoint, upper)
    }

    fun accentActionSurface(accent: Int): Int = readableAccent(accent, OrbitStyle.accentActionText)

    fun surface(radius: Float, stroke: Int, accent: Int? = null, focused: Boolean = false,
                solid: Boolean = false): GradientDrawable {
        val upper = if (solid) top or 0xff000000.toInt() else top
        val lower = if (solid) bottom or 0xff000000.toInt() else bottom
        val colors = if (accent == null) intArrayOf(upper, lower) else intArrayOf(
            ColorUtils.blendARGB(upper, accent, .16f), ColorUtils.blendARGB(lower, accent, .08f)
        )
        return GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, colors).apply {
            cornerRadius = radius
            setStroke(stroke, if (focused) Color.WHITE else accent?.let { ColorUtils.setAlphaComponent(it, 128) } ?: edge)
        }
    }
}
