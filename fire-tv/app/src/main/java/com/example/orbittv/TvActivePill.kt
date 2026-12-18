package com.example.orbittv

import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import kotlin.math.roundToInt

internal object TvPillColors {
    const val ink = 0xfff7fffc.toInt()

    // CSS color-mix interpolates premultiplied channels. Live accents supply RGB only.
    private fun mix(base: Int, accent: Int, weight: Float, opacity: Float): Int {
        val alpha = weight + (1f - weight) * opacity
        fun channel(shift: Int): Int {
            val a = accent ushr shift and 255
            val b = base ushr shift and 255
            return (b + (a - b) * weight / alpha).roundToInt() shl shift
        }
        return ((255 * alpha).roundToInt() shl 24) or channel(16) or channel(8) or channel(0)
    }

    fun fill(accent: Int, solid: Boolean) = if (solid) mix(0x10241f, accent, .24f, 1f)
        else mix(0x092922, accent, .24f, .96f)
    fun rim(accent: Int) = mix(0xd8fff4, accent, .42f, 1f)
    fun music(television: Boolean, automotive: Boolean, primary: Boolean, selected: Boolean) =
        television && !automotive && (primary || selected)
}

// Keep existing disabled and press selectors reachable, even while the button has focus.
internal fun watchlistPillState(focused: Boolean): IntArray {
    val enabled = android.R.attr.state_enabled
    val saved = android.R.attr.state_selected
    val resting = -android.R.attr.state_pressed
    return if (focused) intArrayOf(enabled, saved, resting, android.R.attr.state_focused)
        else intArrayOf(enabled, saved, resting)
}

/** Only used for browse selection. The controls clip outer strokes to their bounds. */
internal class TvActivePill(density: Float, radius: Int, accent: Int, solid: Boolean) : GradientDrawable() {
    private val edge = density.roundToInt().coerceAtLeast(1)
    private val sheen = Paint(Paint.ANTI_ALIAS_FLAG)
    private var flat = solid
    private var color = accent

    init {
        cornerRadius = density * radius
        applyColors()
    }

    fun refresh(accent: Int, solid: Boolean) {
        if (accent == color && solid == flat) return
        color = accent
        flat = solid
        applyColors()
    }

    private fun applyColors() {
        setColor(TvPillColors.fill(color, flat))
        setStroke(edge, TvPillColors.rim(color))
    }

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        if (!bounds.isEmpty) sheen.shader = LinearGradient(0f, bounds.top.toFloat(),
            0f, bounds.top + bounds.height() * .36f, 0x26ffffff, 0x00ffffff, Shader.TileMode.CLAMP)
    }

    override fun draw(canvas: Canvas) {
        super.draw(canvas)
        if (flat || bounds.isEmpty) return
        sheen.alpha = alpha
        val r = (cornerRadius - edge).coerceAtLeast(0f)
        canvas.drawRoundRect((bounds.left + edge).toFloat(), (bounds.top + edge).toFloat(),
            (bounds.right - edge).toFloat(), (bounds.bottom - edge).toFloat(), r, r, sheen)
    }
}
