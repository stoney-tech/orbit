package com.example.orbittv

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.util.LruCache
import androidx.core.graphics.PathParser

internal object OrbitStyle {
    const val background = 0xff0a0e0d.toInt()
    const val surface = 0xff141d19.toInt()
    const val raised = 0xff222d29.toInt()
    const val divider = 0xff364541.toInt()
    const val text = 0xfff0f5f4.toInt()
    const val muted = 0xffaabbbd.toInt()
    const val accent = 0xff62dfbf.toInt()
    const val accentActionText = background

    fun onAccent(color: Int): Int {
        val luminance = androidx.core.graphics.ColorUtils.calculateLuminance(color)
        return if (luminance > .179) Color.BLACK else Color.WHITE
    }

    fun cycledAccent(accent: Int, seconds: Double, hue: FloatArray): Int {
        Color.colorToHSV(accent, hue)
        hue[0] = (hue[0] + (seconds * 20 % 360).toFloat()) % 360f
        return Color.HSVToColor(hue)
    }

    val home = "M3,11l9,-8 9,8M5,10v11h5v-6h4v6h5V10"
    val search = "M16,10A6,6 0,1 1,4 10A6,6 0,1 1,16 10M14.5,14.5L21,21"
    val library = "M4,4h3v16H4zM10,4h3v16h-3zM16,5l3,-1 4,15 -3,1z"
    val bookmark = "M6,4h12v17l-6,-4 -6,4z"
    val profile = "M16,8a4,4 0,1 1,-8 0a4,4 0,1 1,8 0M4,21v-2a8,5 0,0 1,16 0v2"
    val favorite = "M12,21C10,19 3,14 3,8C3,3 9,2 12,7C15,2 21,3 21,8C21,14 14,19 12,21Z"
    val album = "M21,12a9,9 0,1 1,-18 0a9,9 0,1 1,18 0M14,12a2,2 0,1 1,-4 0a2,2 0,1 1,4 0"
    val playlist = "M3,5h15M3,10h15M3,15h9M20,13v6a3,2 0,1 1,-3 -2h3"
    val shuffle = "M3,6h3c5,0 7,12 12,12h3m-4,-4 4,4 -4,4M3,18h3c2,0 3,-2 5,-5m2,-3c2,-3 3,-4 5,-4h3m-4,-4 4,4 -4,4"
    val waves = "M3,6c2,-3 4,-3 6,0s4,3 6,0 4,-3 6,0m-18,6c2,-3 4,-3 6,0s4,3 6,0 4,-3 6,0m-18,6c2,-3 4,-3 6,0s4,3 6,0 4,-3 6,0"
    val music = "M9,18V5l11,-2v12M9,18a3,2.5 0,1 1,-3,-2.5h3M20,15a3,2.5 0,1 1,-3,-2.5h3"
    val film = "M3,5h18v14H3zM8,5v14M16,5v14M3,10h5m8,0h5M3,15h5m8,0h5"
    val play = "M8,5l12,7 -12,7z"
    val pause = "M9,5v14M15,5v14"
    val next = "M5,6l11,6 -11,6zM20,6v12"
    val previous = "M19,6l-11,6 11,6zM4,6v12"
    val more = "M5,12h.1M12,12h.1M19,12h.1"
    val back = "M20,12H4m7,-7 -7,7 7,7"
    val repeat = "M4,11V8a3,3 0,0 1,3 -3h12m-4,-3 4,3 -4,3M20,13v3a3,3 0,0 1,-3 3H5m4,-3 -4,3 4,3"
    val exit = "M13,3H4v18h9M11,12h10m-4,-4 4,4 -4,4"
    val rewind = "M4,9a8,8 0,1 1,2 10M4,3v6h6"
    val forward = "M20,9a8,8 0,1 0,-2 10M20,3v6h-6"
    val tracks = "M7,5h10a4,4 0,0 1,4 4v6a4,4 0,0 1,-4 4H7a4,4 0,0 1,-4 -4V9a4,4 0,0 1,4 -4M6,15h4m4,0h4"
    val settings = "M4,6h5m4,0h7M4,12h10m4,0h2M4,18h2m4,0h10M9,4v4m5,2v4M6,16v4"
    val volume = "M4,9h4l5,-4v14l-5,-4H4zM16,8a5.5,5.5 0,0 1,0 8M19,5a10,10 0,0 1,0 14"
    val mutedVolume = "M4,9h4l5,-4v14l-5,-4H4zM16,9l5,6m0,-6l-5,6"
    val close = "M6,6l12,12M6,18L18,6"
    val info = "M21,12a9,9 0,1 1,-18 0a9,9 0,1 1,18 0M12,11v6m0,-10h.01"
}

internal class OrbitIcon(
    vector: String,
    private val size: Int,
    color: Int,
    fill: Boolean = false,
    private val number: String? = null,
) : Drawable() {
    private val path = requireNotNull(paths.get(vector))
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        style = if (fill) Paint.Style.FILL_AND_STROKE else Paint.Style.STROKE
        strokeWidth = 1.65f
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val numerals = number?.let {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            textSize = 6f
            textAlign = Paint.Align.CENTER
            typeface = android.graphics.Typeface.DEFAULT_BOLD
        }
    }

    fun tint(color: Int) {
        if (paint.color == color) return
        paint.color = color
        numerals?.color = color
        invalidateSelf()
    }

    override fun draw(canvas: Canvas) {
        val scale = minOf(bounds.width(), bounds.height()) / 24f
        canvas.save()
        canvas.translate(bounds.centerX() - scale * 12f, bounds.centerY() - scale * 12f)
        canvas.scale(scale, scale)
        canvas.drawPath(path, paint)
        if (number != null && numerals != null) canvas.drawText(number, 12f, 15f, numerals)
        canvas.restore()
    }

    override fun setAlpha(alpha: Int) { paint.alpha = alpha; numerals?.alpha = alpha }
    override fun setColorFilter(colorFilter: ColorFilter?) { paint.colorFilter = colorFilter; numerals?.colorFilter = colorFilter }
    @Deprecated("Deprecated in Drawable")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
    override fun getIntrinsicWidth() = size
    override fun getIntrinsicHeight() = size

    private companion object {
        // Each drawable owns its paint. The parsed paths are only read when rendering.
        val paths = object : LruCache<String, Path>(96) {
            override fun create(key: String): Path? = PathParser.createPathFromPathData(key)
        }
    }
}
