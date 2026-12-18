package com.example.orbittv

internal class TvPressColors(private val selected: Boolean, private val original: Int) {
    fun resolve(defaultEmerald: Boolean): Int {
        if (!defaultEmerald) return original
        return (original and 0xff000000.toInt()) or (if (selected) 0x256354 else 0x2b4d44)
    }

    companion object {
        fun actionOriginal(primary: Boolean) = if (primary) 0xff294652.toInt() else 0xff23303c.toInt()

        fun music(television: Boolean, automotive: Boolean, luminous: Boolean) =
            television && !automotive && luminous
    }
}

internal fun android.content.Context.tvPressedAction(radius: Int, emphasized: Boolean) =
    android.graphics.drawable.GradientDrawable().apply {
        cornerRadius = (radius * resources.displayMetrics.density + .5f).toInt().toFloat()
        TvGlassSurfaces.trackPress(this@tvPressedAction, this, emphasized, TvPressColors.actionOriginal(emphasized))
    }
