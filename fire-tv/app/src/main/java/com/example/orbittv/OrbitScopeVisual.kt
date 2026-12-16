package com.example.orbittv

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Android Canvas adapter for the approved Oscilloscope shared with web and Linux.
 * Geometry, smoothing and automatic gain come from the generated [OrbitScopeCore] (app/oscilloscope-core.ts).
 * It reads the same full-rate playback PCM window as Xbox and Falling Lines, and holds no per-frame allocations.
 */
internal class OrbitScopeVisual(private val density: Float, compact: Boolean) {
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = 0xffc2cbd9.toInt()
    }
    private val ambientPaint = Paint()
    private val wave = FloatArray(OrbitScopeCore.scopePoints)
    private val trace = Path()
    private val grid = Path()
    private val frameQuality = VisualizerFrameQuality(if (compact) 1 else 2)
    private var width = 0f
    private var height = 0f
    private var ambientColor = 0
    private var bass = 0f
    private var envelope = 0f

    /** True once the trace has returned to a flat, silent line, so a paused scene can stop redrawing. */
    val settled get() = envelope < .0005f && bass < .0005f && wave.all { abs(it) < .0005f }

    fun draw(canvas: Canvas, width: Float, height: Float, color: Int, signal: OrbitMusicSignal, elapsed: Float,
             options: MusicVisualOptions, animate: Boolean, inline: Boolean = false, targetSeconds: Float = 1f / 60f) {
        if (width <= 0f || height <= 0f) return
        val dt = OrbitScopeCore.scopeFrameSeconds(elapsed)
        val quality = frameQuality.update(MusicVisual.SCOPE, options.quality, if (animate) dt else 0f, targetSeconds)
        if (dt > 0f) advance(signal, dt, options)
        paintFrame(canvas, width, height, color, options, quality, inline)
    }

    private fun advance(signal: OrbitMusicSignal, dt: Float, options: MusicVisualOptions) = with(OrbitScopeCore) {
        val source = signal.waveform
        val window = scopeWindow(signal.sampleRate.toFloat(), source.size.toFloat()).toInt()
        val available = source.size - window
        val start = alignedStart(source, available, scopeTriggerRange(available.toFloat(), window.toFloat()).toInt())
        var peak = 0f
        if (signal.active) for (index in start until start + window) peak = maxOf(peak, abs(source[index]))
        envelope += (peak - envelope) * if (peak > envelope) scopeAgcRise(dt) else scopeAgcFall(dt)
        val gain = scopeAgcGain(envelope)
        val attack = scopeAttack(dt, options.smoothing)
        val release = scopeRelease(dt, options.smoothing)
        for (point in wave.indices) {
            val index = start + scopeSampleOffset(point.toFloat(), window.toFloat()).toInt()
            val target = if (signal.active) (source[index] * gain * options.sensitivity).coerceIn(-1f, 1f) else 0f
            val current = wave[point]
            wave[point] = current + (target - current) * if (abs(target) > abs(current)) attack else release
        }
        val targetBass = if (signal.active) (signal.bass * options.sensitivity).coerceIn(0f, 1f) else 0f
        bass += (targetBass - bass) * if (targetBass > bass) attack else release
    }

    /** [inline] draws only the trace, over a page that paints its own background (the TV now-playing page). */
    private fun paintFrame(canvas: Canvas, width: Float, height: Float, color: Int, options: MusicVisualOptions, quality: Int,
                           inline: Boolean) =
        with(OrbitScopeCore) {
            val inset = width * scopeInset
            val span = width - 2f * inset
            val resized = this@OrbitScopeVisual.width != width || this@OrbitScopeVisual.height != height
            // Inline owns only the trace. Keep the last fullscreen cache keys until it returns.
            if (!inline && resized) {
                this@OrbitScopeVisual.width = width
                this@OrbitScopeVisual.height = height
                grid.rewind()
                val top = height * scopeGridTop
                val bottom = height * scopeGridBottom
                for (column in 0..scopeGridColumns) {
                    val x = inset + span * column / scopeGridColumns
                    grid.moveTo(x, top)
                    grid.lineTo(x, bottom)
                }
                for (row in 0..scopeGridRows) {
                    val y = top + (bottom - top) * row / scopeGridRows
                    grid.moveTo(inset, y)
                    grid.lineTo(inset + span, y)
                }
            }
            if (!inline && (resized || ambientColor != color || ambientPaint.shader == null)) {
                ambientColor = color
                ambientPaint.shader = RadialGradient(width * .5f, height * LinuxFallingLines.fallingAmbientY,
                    minOf(width, height) * LinuxFallingLines.fallingAmbientRadius, color, color and 0xffffff, Shader.TileMode.CLAMP)
            }
            if (!inline) {
                canvas.drawColor(0xff080b11.toInt())
                ambientPaint.alpha = (LinuxFallingLines.fallingAmbientAlpha(bass, options.brightness) * 255).roundToInt()
                canvas.drawRect(0f, 0f, width, height, ambientPaint)
                gridPaint.strokeWidth = scopeGridWidth * density
                gridPaint.alpha = (scopeGridAlpha * 255).roundToInt()
                canvas.drawPath(grid, gridPaint)
            }

            val size = minOf(width, height)
            val baseline = height * scopeBaseline
            val amplitude = size * scopeAmplitude
            val step = if (quality == 0) 2 else 1
            val dx = span / wave.lastIndex
            trace.rewind()
            trace.moveTo(inset, baseline - wave[0] * amplitude)
            var point = step
            while (point < wave.lastIndex) {
                trace.lineTo(inset + point * dx, baseline - wave[point] * amplitude)
                point += step
            }
            trace.lineTo(inset + span, baseline - wave.last() * amplitude)

            val alpha = (scopeTraceAlpha(bass, options.brightness) * 255).roundToInt().coerceIn(0, 255)
            val thickness = options.thickness * density
            val glow = if (quality > 0) scopeGlow(bass, options.glow) * density else 0f
            if (glow > 0f && canvas.isHardwareAccelerated) {
                // Hardware Canvas ignores shadow layers on paths, so a wider translucent pass stands in for the web glow.
                stroke.color = color
                stroke.alpha = (alpha * .28f).roundToInt()
                stroke.strokeWidth = thickness + glow
                canvas.drawPath(trace, stroke)
            } else if (glow > 0f) {
                stroke.setShadowLayer(glow, 0f, 0f, color)
            }
            stroke.color = color
            stroke.alpha = alpha
            stroke.strokeWidth = thickness
            canvas.drawPath(trace, stroke)
            if (glow > 0f && !canvas.isHardwareAccelerated) stroke.clearShadowLayer()
        }

    private fun alignedStart(samples: FloatArray, available: Int, search: Int): Int {
        for (i in 1..search) if (samples[i - 1] < 0f && samples[i] >= 0f) return i
        return available / 2
    }
}
