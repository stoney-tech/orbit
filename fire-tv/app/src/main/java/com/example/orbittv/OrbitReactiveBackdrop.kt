package com.example.orbittv

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.core.graphics.ColorUtils
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Hardware Canvas path: one shared underlay for the existing local glass optics. */
internal class ReactiveBackdropVisual {
    private var mesh = ReactiveTerrainMesh(32, 16)
    private var segments = FloatArray((mesh.columns * 2 - 1) * 4)
    private var meshTier = 0
    // Animated stroke Paths are expensive cache entries on some TV HWUI drivers.
    // Draw the changing contour as one bounded batch of connected line segments instead.
    private val plasmaSegments = FloatArray(72 * 4)
    private val fallingSegments = FloatArray(OrbitReactiveCore.reactiveSpectrumSize * 4)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private var glow: RadialGradient? = null
    private var glowColor = 0
    private var glowRadius = 0f
    private val hsv = FloatArray(3)

    fun draw(canvas: Canvas, width: Float, height: Float, mode: ReactiveBackground, primary: Int,
             secondary: Int?, frame: ReactiveTerrainFrame, phase: Double, strength: Float, detail: Int,
             fullScreen: Boolean = false) {
        if (width <= 0f || height <= 0f || strength <= 0f || mode == ReactiveBackground.EXISTING) return
        val intensity = strength.coerceIn(0f, 1.4f)
        val accent = secondary ?: complementary(primary)
        if (fullScreen) canvas.drawColor(0xff03060d.toInt())
        if (mode == ReactiveBackground.PLASMA || mode == ReactiveBackground.PLASMA_TERRAIN || mode == ReactiveBackground.LIQUID_GLASS) {
            val stageHeight = if (mode == ReactiveBackground.PLASMA_TERRAIN) height * .62f else height
            drawPlasma(canvas, width, stageHeight, primary, accent, frame, phase, intensity,
                if (mode == ReactiveBackground.LIQUID_GLASS) 5 + detail else 6 + detail * 3)
        }
        if (mode == ReactiveBackground.TERRAIN || mode == ReactiveBackground.PLASMA_TERRAIN) {
            drawTerrain(canvas, width, height, primary, accent, frame, intensity, detail, fullScreen)
        } else if (mode == ReactiveBackground.FALLING_LINES) {
            drawFalling(canvas, width, height, primary, accent, frame, intensity, detail)
        }
    }

    private fun complementary(color: Int): Int {
        Color.colorToHSV(color, hsv)
        hsv[0] = (hsv[0] + 85f) % 360f
        hsv[1] = hsv[1].coerceIn(.58f, .92f)
        hsv[2] = hsv[2].coerceIn(.6f, 1f)
        return Color.HSVToColor(hsv)
    }

    private fun drawTerrain(canvas: Canvas, width: Float, height: Float, primary: Int, secondary: Int,
                            frame: ReactiveTerrainFrame, intensity: Float, detail: Int, fullScreen: Boolean) {
        val tier = detail.coerceIn(0, 2)
        if (tier != meshTier) {
            mesh = ReactiveTerrainMesh(32 + tier * 32, 16 + tier * 16)
            segments = FloatArray((mesh.columns * 2 - 1) * 4)
            meshTier = tier
        }
        mesh.update(frame)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = if (fullScreen) 1.15f else .9f
        for (row in mesh.rows - 1 downTo 0) {
            val depth = row.toFloat() / (mesh.rows - 1)
            var count = 0
            var rowLight = 0f
            for (column in 0 until mesh.columns) {
                val offset = (row * mesh.columns + column) * 6
                val next = offset + 6
                val rear = offset + mesh.columns * 6
                rowLight += mesh.points[offset + 5]
                val x = mesh.points[offset] * width
                val y = mesh.points[offset + 1] * height
                if (column + 1 < mesh.columns) {
                    segments[count++] = x
                    segments[count++] = y
                    segments[count++] = mesh.points[next] * width
                    segments[count++] = mesh.points[next + 1] * height
                }
                if (row + 1 < mesh.rows) {
                    segments[count++] = x
                    segments[count++] = y
                    segments[count++] = mesh.points[rear] * width
                    segments[count++] = mesh.points[rear + 1] * height
                }
            }
            val light = rowLight / mesh.columns
            paint.color = ColorUtils.blendARGB(primary, secondary, (.24f + depth * .5f).coerceAtMost(1f))
            val fade = (1f - depth) * (1f - depth)
            paint.alpha = ((if (fullScreen) 145f else 74f) * (.16f + .84f * fade) * (.7f + light * .65f) * intensity)
                .toInt().coerceIn(0, 215)
            if (count > 0) canvas.drawLines(segments, 0, count, paint)
        }
        paint.style = Paint.Style.FILL
    }

    private fun drawPlasma(canvas: Canvas, width: Float, height: Float, primary: Int, secondary: Int,
                           frame: ReactiveTerrainFrame, phase: Double, intensity: Float, count: Int) {
        val bass = frame.feature(0f, 0) * .45f + frame.feature(0f, 1) * .55f
        val folds = frame.feature(0f, 3) * .55f + frame.feature(0f, 4) * .45f
        val tremor = frame.feature(0f, 5)
        val centreX = width * (.51f + .04f * sin(phase * .22).toFloat())
        val centreY = height * (.44f + .025f * cos(phase * .17).toFloat())
        val radius = minOf(width, height * 1.25f) * .55f
        if (glowColor != primary || glowRadius != radius) {
            glowColor = primary
            glowRadius = radius
            glow = RadialGradient(0f, 0f, radius, intArrayOf(ColorUtils.setAlphaComponent(primary, 76),
                ColorUtils.setAlphaComponent(primary, 23), Color.TRANSPARENT), floatArrayOf(0f, .43f, 1f), Shader.TileMode.CLAMP)
        }
        canvas.save()
        canvas.translate(centreX, centreY)
        paint.color = Color.WHITE
        paint.shader = glow
        paint.alpha = ((125f + bass * 56f) * intensity).toInt().coerceIn(0, 180)
        canvas.drawCircle(0f, 0f, radius, paint)
        paint.shader = null
        paint.style = Paint.Style.STROKE
        for (ring in count downTo 1) {
            val fraction = ring.toFloat() / count
            val scale = radius * (.11f + fraction * .8f) * (1f + bass * .12f)
            var previousX = 0f
            var previousY = 0f
            var segment = 0
            for (index in 0..72) {
                val angle = index * (2 * PI / 72)
                val contour = 1f + (.075f + folds * .10f) * sin(angle * 3 + phase * .44 + fraction * 3).toFloat() +
                    (.04f + tremor * .022f) * cos(angle * 5 - phase * .27 + fraction).toFloat()
                val x = scale * contour * cos(angle).toFloat()
                val y = scale * contour * sin(angle).toFloat() * .79f
                if (index > 0) {
                    plasmaSegments[segment++] = previousX
                    plasmaSegments[segment++] = previousY
                    plasmaSegments[segment++] = x
                    plasmaSegments[segment++] = y
                }
                previousX = x
                previousY = y
            }
            paint.color = ColorUtils.blendARGB(primary, secondary, fraction * .72f)
            paint.strokeWidth = 3.5f + fraction * 2f
            paint.alpha = ((18f + folds * 12f) * intensity).toInt().coerceIn(0, 60)
            canvas.drawLines(plasmaSegments, 0, segment, paint)
            paint.strokeWidth = 1.1f + tremor * .3f
            paint.alpha = ((48f + (1f - fraction) * 47f) * intensity).toInt().coerceIn(0, 135)
            canvas.drawLines(plasmaSegments, 0, segment, paint)
        }
        paint.style = Paint.Style.FILL
        canvas.restore()
    }

    private fun drawFalling(canvas: Canvas, width: Float, height: Float, primary: Int, secondary: Int,
                            frame: ReactiveTerrainFrame, intensity: Float, detail: Int) {
        val count = 10 + detail * 6
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.2f
        for (row in 0 until count) {
            val depth = row.toFloat() / count
            val age = depth * (OrbitReactiveCore.reactiveHistoryRows - 1)
            val baseline = height * (.19f + depth * .79f)
            var previousX = 0f
            var previousY = 0f
            var segment = 0
            for (index in 0..OrbitReactiveCore.reactiveSpectrumSize) {
                val sample = frame.feature(age, 6 + minOf(index, OrbitReactiveCore.reactiveSpectrumSize - 1))
                val x = width * index / OrbitReactiveCore.reactiveSpectrumSize
                val y = baseline - sample * height * .075f
                if (index > 0) {
                    fallingSegments[segment++] = previousX
                    fallingSegments[segment++] = previousY
                    fallingSegments[segment++] = x
                    fallingSegments[segment++] = y
                }
                previousX = x
                previousY = y
            }
            paint.color = ColorUtils.blendARGB(primary, secondary, depth * .7f)
            paint.alpha = ((32f + depth * 65f) * intensity).toInt().coerceIn(0, 120)
            canvas.drawLines(fallingSegments, 0, segment, paint)
        }
        paint.style = Paint.Style.FILL
    }
}
