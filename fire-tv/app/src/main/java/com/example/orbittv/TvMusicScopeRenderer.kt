package com.example.orbittv

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import androidx.core.graphics.ColorUtils
import kotlin.math.roundToInt

internal class TvMusicScopeRenderer(private val density: Float, compact: Boolean) {
    private val scope = TvMusicScope()
    private val quality = VisualizerFrameQuality(if (compact) 1 else 2)
    private val segments = FloatArray((scope.pointCount - 1) * 4)
    private val grid = Path()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.BUTT
    }
    private val squares = Paint(Paint.ANTI_ALIAS_FLAG)
    private val hsv = FloatArray(3)
    private var width = 0f
    private var height = 0f
    private var accent = 0
    private var complement = 0
    private var accentCore = 0
    private var complementCore = 0

    fun draw(canvas: Canvas, width: Float, height: Float, accent: Int, signal: OrbitMusicSignal,
             elapsed: Float, options: MusicVisualOptions, animate: Boolean, inline: Boolean) {
        scope.advance(signal, elapsed, options, animate)
        val detail = quality.update(MusicVisual.SCOPE, options.quality, if (animate && signal.active) elapsed else 0f)
        if (this.accent != accent) {
            this.accent = accent
            Color.colorToHSV(accent, hsv)
            hsv[0] = if (hsv[0] in 201f..312f) hsv[0] - 111f else (hsv[0] + 106f) % 360f
            hsv[1] = hsv[1].coerceIn(.45f, .74f)
            hsv[2] = hsv[2].coerceIn(.75f, 1f)
            complement = Color.HSVToColor(hsv)
            accentCore = ColorUtils.blendARGB(accent, Color.WHITE, .22f)
            complementCore = ColorUtils.blendARGB(complement, Color.WHITE, .22f)
        }

        if (!inline) canvas.drawColor(OrbitStyle.background)
        if (this.width != width || this.height != height) {
            this.width = width
            this.height = height
            val inset = width * TvMusicScope.inset
            val span = width - 2f * inset
            grid.rewind()
            for (column in 0..8) {
                val x = inset + span * column / 8
                grid.moveTo(x, height * .24f)
                grid.lineTo(x, height * .76f)
            }
            for (row in 0..4) {
                val y = height * (.24f + row * .13f)
                grid.moveTo(inset, y)
                grid.lineTo(width - inset, y)
            }
        }
        if (!inline) {
            stroke.color = OrbitStyle.muted
            stroke.alpha = 20
            stroke.strokeWidth = .65f * density
            canvas.drawPath(grid, stroke)
        }

        for (pixel in scope.pixels) {
            if (pixel.remaining <= 0f) continue
            squares.color = if (pixel.secondary) complement else accent
            squares.alpha = (pixel.opacity * 126f).roundToInt()
            val x = pixel.x * width
            val y = pixel.y * height
            val radius = pixel.size * density * .5f
            canvas.drawRect(x - radius, y - radius, x + radius, y + radius, squares)
        }

        val alpha = if (signal.active) options.brightness.coerceAtMost(1f) else .33f
        val step = if (detail == 0) 2 else 1
        if (scope.opening > 0f) {
            val secondaryAlpha = alpha * (scope.opening * 5f).coerceAtMost(1f)
            drawContour(canvas, complement, complementCore, true, secondaryAlpha, options, step)
        }
        // The same trace is used alone after the merge, including its glow.
        drawContour(canvas, accent, accentCore, false, alpha, options, step)
    }

    fun reset() = scope.reset()

    private fun drawContour(canvas: Canvas, color: Int, core: Int, secondary: Boolean, alpha: Float,
                            options: MusicVisualOptions, step: Int) {
        val inset = width * TvMusicScope.inset
        val last = scope.pointCount - 1
        val stepX = (width - 2f * inset) / last
        var count = 0
        var previous = 0
        var x = inset
        var y = height * scope.contourY(0, secondary)
        while (previous < last) {
            val next = (previous + step).coerceAtMost(last)
            segments[count++] = x
            segments[count++] = y
            x = inset + next * stepX
            y = height * scope.contourY(next, secondary)
            segments[count++] = x
            segments[count++] = y
            previous = next
        }

        val thickness = options.thickness * density
        stroke.color = color
        if (options.glow > 0f) {
            stroke.alpha = (alpha * options.glow * 104f).roundToInt()
            stroke.strokeWidth = thickness + 5.5f * options.glow * density
            canvas.drawLines(segments, 0, count, stroke)
        }
        stroke.color = core
        stroke.alpha = (alpha * 245f).roundToInt()
        stroke.strokeWidth = thickness
        canvas.drawLines(segments, 0, count, stroke)
    }
}
