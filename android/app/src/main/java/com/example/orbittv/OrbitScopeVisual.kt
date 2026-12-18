package com.example.orbittv

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** Normalized deflection history. Six 208-point frames use 9,984 bytes of float storage. */
internal class PhosphorTrace {
    companion object {
        const val POINTS = 208
        const val FRAMES = 6

        // Squared displacement in screen-independent coordinates, corrected for sample stride.
        fun bucket(distance2: Float): Int = when {
            distance2 < .0025f -> 2
            distance2 < .0225f -> 1
            else -> 0
        }
    }

    private val history = Array(FRAMES) { FloatArray(POINTS * 2) }
    private val ages = FloatArray(FRAMES)
    private var head = 0
    private var gainPeak = 0f
    private var phase = 0f
    private var burst = 0f
    val scale get() = .72f + .25f * burst
    var points = POINTS
        private set
    var count = 0
        private set
    var intensity = 0f
        private set
    val settled get() = count == 0
    val bloom get() = points == POINTS
    fun frame(age: Int) = history[(head + FRAMES - age) % FRAMES]
    fun fade(age: Int) = exp(-ages[(head + FRAMES - age) % FRAMES] / .046f)

    fun advance(signal: OrbitMusicSignal, dt: Float, options: MusicVisualOptions, animate: Boolean, low: Boolean) {
        val nextPoints = if (low) POINTS / 2 else POINTS
        if (points != nextPoints) {
            points = nextPoints
            count = 0
        }
        val source = signal.waveform
        var peak = 0f
        if (animate && signal.active) for (v in source) peak = maxOf(peak, abs(v))
        val live = peak > .001f
        if (dt <= 0f) {
            // The host parks after prolonged silence and may send no more frames.
            if (!live) reset()
            return
        }
        if (!live && settled) return
        val attack = OrbitScopeCore.scopeAttack(dt, options.smoothing)
        val release = OrbitScopeCore.scopeRelease(dt, options.smoothing)
        gainPeak += (peak - gainPeak) * if (peak > gainPeak) OrbitScopeCore.scopeAgcRise(dt)
            else OrbitScopeCore.scopeAgcFall(dt)
        val gain = OrbitScopeCore.scopeAgcGain(gainPeak) * options.sensitivity
        val hit = if (live) (.8f * signal.bass + .2f * signal.peak).coerceIn(0f, 1f) else 0f
        burst += (hit - burst) * (1f - exp(-dt / if (hit > burst) .024f else .19f))
        if (live) {
            phase += dt * (.26f + .42f * signal.mids + .22f * signal.treble)
            if (phase >= 6.2831855f) phase -= 6.2831855f
        }
        val c = cos(phase)
        val s = sin(phase)
        val tilt = .83f + .17f * cos(phase * 2f)
        // A quarter period at 220 Hz. Keep the delayed sample and central difference in bounds.
        val lag = (signal.sampleRate / 880f).roundToInt().coerceIn(1, source.size / 4)
        val derivativeGain = .18f * sqrt(lag.toFloat())
        val end = source.lastIndex - lag
        var start = 1
        while (start < end / 4 && !(source[start - 1] < 0f && source[start] >= 0f)) start++
        val scaleNow = scale
        val previous = history[head]
        head = (head + 1) % FRAMES
        val current = history[head]
        for (i in ages.indices) ages[i] += dt
        ages[head] = 0f
        var extent = 0f
        for (p in 0 until points) {
            val i = start + p * (end - start) / (points - 1)
            val x = source[i] * gain
            val slope = (source[i + 1] - source[i - 1]) * .5f
            val y = (.82f * source[i + lag] + derivativeGain * slope) * gain
            val radius2 = x * x + y * y
            val k = if (live) scaleNow / sqrt(maxOf(1f, radius2)) else 0f
            val j = p * 2
            val a = if (count == 0) 0f else previous[j]
            val b = if (count == 0) 0f else previous[j + 1]
            val u = (c * x - s * y) * k
            val v = (s * x + c * y) * k * tilt
            val blend = if (u * u + v * v > a * a + b * b) attack else release
            current[j] = a + (u - a) * blend
            current[j + 1] = b + (v - b) * blend
            extent = maxOf(extent, abs(current[j]), abs(current[j + 1]))
        }
        intensity = (extent * 12f).coerceIn(.18f, 1f)
        count = minOf(count + 1, FRAMES)
        if (!live && extent < .001f) reset()
    }

    private fun reset() {
        count = 0
        intensity = 0f
        burst = 0f
        gainPeak = 0f
    }
}

internal class OrbitScopeVisual(private val density: Float, compact: Boolean) {
    private val trace = PhosphorTrace()
    private val frameQuality = VisualizerFrameQuality(if (compact) 1 else 2)
    private val screen = Paint()
    private val grid = Path()
    private val gridPaint = Paint().apply {
        style = Paint.Style.STROKE
        color = 0xff173522.toInt()
        strokeWidth = maxOf(1f, .6f * density)
    }
    private val beam = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val ghost = Path()
    private val buckets = Array(3) { Path() }
    private var gridWidth = 0f
    private var gridHeight = 0f
    val settled get() = trace.settled

    fun draw(canvas: Canvas, width: Float, height: Float, color: Int, signal: OrbitMusicSignal, elapsed: Float,
             options: MusicVisualOptions, animate: Boolean, inline: Boolean = false, targetSeconds: Float = 1f / 60f) {
        if (width <= 0f || height <= 0f) return
        val dt = OrbitScopeCore.scopeFrameSeconds(elapsed)
        val quality = frameQuality.update(MusicVisual.SCOPE, options.quality, if (animate) dt else 0f, targetSeconds)
        trace.advance(signal, dt, options, animate, quality == 0)
        if (!inline) {
            if (width != gridWidth || height != gridHeight) resize(width, height)
            canvas.drawRect(0f, 0f, width, height, screen)
            canvas.drawPath(grid, gridPaint)
        }
        val cx = width * .5f
        val cy = height * .5f
        val radius = minOf(cx, cy) * .94f
        val thickness = options.thickness * density
        val light = options.brightness
        val glow = if (trace.bloom) options.glow else 0f
        val emerald = 0xff16e05a.toInt()
        val neon = 0xff38ff6a.toInt()
        if (settled) {
            if (glow > 0f) {
                ink(emerald, 32f * light * glow, thickness + 5f * density)
                canvas.drawPoint(cx, cy, beam)
            }
            ink(neon, 94f * light, thickness)
            canvas.drawPoint(cx, cy, beam)
            return
        }
        for (age in trace.count - 1 downTo 1) {
            val alpha = 104f * light * trace.fade(age)
            if (alpha < 1f) continue
            val xy = trace.frame(age)
            ghost.rewind()
            ghost.moveTo(cx + radius * xy[0], cy - radius * xy[1])
            for (p in 1 until trace.points) ghost.lineTo(cx + radius * xy[2 * p], cy - radius * xy[2 * p + 1])
            ink(emerald, alpha, thickness)
            canvas.drawPath(ghost, beam)
        }
        for (path in buckets) path.rewind()
        val xy = trace.frame(0)
        var last = -1
        for (p in 1 until trace.points) {
            val j = p * 2
            val dx = xy[j] - xy[j - 2]
            val dy = xy[j + 1] - xy[j - 1]
            val bucket = PhosphorTrace.bucket((dx * dx + dy * dy) * if (quality == 0) .25f else 1f)
            val path = buckets[bucket]
            if (bucket != last) path.moveTo(cx + radius * xy[j - 2], cy - radius * xy[j - 1])
            path.lineTo(cx + radius * xy[j], cy - radius * xy[j + 1])
            last = bucket
        }
        // Paint every halo before the bright cores so crossings stay white-hot.
        for (pass in 0..2) {
            if (pass == 0 && glow <= 0f) continue
            for (i in buckets.indices) {
                val path = buckets[i]
                if (path.isEmpty) continue
                val power = light * trace.intensity * (.4f + .3f * i)
                val size = thickness * (.75f + .25f * i)
                when (pass) {
                    0 -> ink(emerald, 82f * glow * power, size + 9f * glow * density)
                    1 -> ink(neon, 232f * power, size * 1.55f)
                    else -> ink(0xffdcffe4.toInt(), 244f * power, size * .55f)
                }
                canvas.drawPath(path, beam)
            }
        }
    }

    private fun ink(color: Int, alpha: Float, width: Float) {
        beam.color = color
        beam.alpha = alpha.roundToInt().coerceIn(0, 255)
        beam.strokeWidth = width
    }

    private fun resize(w: Float, h: Float) {
        gridWidth = w
        gridHeight = h
        screen.shader = RadialGradient(w / 2, h / 2, sqrt(w * w + h * h) * .5f,
            0xff08160d.toInt(), 0xff020604.toInt(), Shader.TileMode.CLAMP)
        grid.rewind()
        val tick = minOf(w, h) * .007f
        for (i in 1 until 50) {
            val x = w * i / 50f
            val half = if (i % 5 == 0) h * .5f else tick
            grid.moveTo(x, h * .5f - half)
            grid.lineTo(x, h * .5f + half)
        }
        for (i in 1 until 40) {
            val y = h * i / 40f
            val half = if (i % 5 == 0) w * .5f else tick
            grid.moveTo(w * .5f - half, y)
            grid.lineTo(w * .5f + half, y)
        }
    }
}
