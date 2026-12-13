package com.example.orbittv

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.random.Random

/** Playback-head PCM shapes a common trace. Its low band opens the trace around that center. */
internal class TvMusicScope {
    class Pixel {
        var x = 0f
        var y = 0f
        var dx = 0f
        var dy = 0f
        var size = 0f
        var lifetime = 0f
        var remaining = 0f
        var secondary = false

        val opacity: Float
            get() {
                if (remaining <= 0f) return 0f
                val fraction = remaining / lifetime
                return fraction * fraction
            }
    }

    private val shape = FloatArray(144)
    private val center = FloatArray(shape.size) { middle }
    private val taper = FloatArray(shape.size) { index ->
        val x = index.toFloat() / shape.lastIndex
        val arc = 4f * x * (1f - x)
        arc * arc
    }

    val pointCount: Int get() = shape.size
    var opening = 0f
        private set
    val pixels = Array(48) { Pixel() }
    private val filtered = FloatArray(1024)
    private val random = Random(1235)
    private var nextPixel = 0
    private var emission = 0f
    private var bassEnvelope = 0f
    private var generation = 0
    private var hasSignal = false

    fun advance(source: OrbitMusicSignal, elapsed: Float, options: MusicVisualOptions, animate: Boolean) {
        if (!source.active) {
            reset()
            return
        }
        val newTrack = !hasSignal || generation != source.generation
        if (newTrack) reset()
        generation = source.generation
        hasSignal = true

        val dt = elapsed.coerceIn(0f, .1f)
        val pcm = source.waveform
        val rate = source.sampleRate.coerceAtLeast(1)
        val window = (rate * .024f).roundToInt().coerceIn(2, pcm.size)
        val lastStart = pcm.size - window
        val firstStart = (lastStart - (rate * .025f).roundToInt()).coerceAtLeast(1)
        val start = (firstStart - (rate * .017f).roundToInt()).coerceAtLeast(0)
        filterTrace(pcm, start, rate)

        val anchor = risingEdge(filtered, firstStart, lastStart)
        val blend = if (newTrack) 1f else 1f - exp(-dt / (.022f + options.smoothing * .11f))
        val gain = options.sensitivity
        for (point in shape.indices) {
            val index = anchor + point * (window - 1) / shape.lastIndex
            val sample = ((filtered[index] * .76f + pcm[index] * .24f) * gain).coerceIn(-1f, 1f)
            shape[point] += (sample - shape[point]) * blend
            center[point] = centerY(shape[point])
        }
        updateOpening(source, dt, gain)

        if (animate && options.trailDensity > 0f) updatePixels(dt, options, source.intensity)
        else clearPixels()
    }

    fun centerAt(point: Int): Float = center[point]

    fun contourY(point: Int, secondary: Boolean): Float {
        if (opening == 0f) return center[point]
        val lobe = .61f + .39f * (abs(shape[point]) * 2.5f).coerceAtMost(1f)
        val separation = maxHalfGap * opening * taper[point] * lobe
        return if (secondary) center[point] + separation else center[point] - separation
    }

    fun reset() {
        if (!hasSignal) return
        hasSignal = false
        bassEnvelope = 0f
        opening = 0f
        shape.fill(0f)
        center.fill(middle)
        clearPixels()
    }

    private fun updateOpening(source: OrbitMusicSignal, dt: Float, gain: Float) {
        // The existing tap publishes 3.4 times bass RMS. The relative floor keeps a loud
        // upper band from opening the contours through the low-pass filter's residual.
        val lowShare = source.bass / (3.4f * source.rms.coerceAtLeast(.006f))
        val level = smoothStep((source.bass * gain - .13f) / .56f)
        val target = level * smoothStep((lowShare - .40f) / .30f)
        // The tap already smooths band power. Keep this presentation follow short and
        // make the last part of its release a shared stroke at exactly zero width.
        val follow = if (target > bassEnvelope) .036f else .075f
        bassEnvelope += (target - bassEnvelope) * (1f - exp(-dt / follow))
        opening = ((bassEnvelope - joinedDeadZone) / (1f - joinedDeadZone)).coerceIn(0f, 1f)
    }

    private fun filterTrace(pcm: FloatArray, start: Int, rate: Int) {
        val coefficient = 1f - exp((-2.0 * PI * 1_050 / rate).toFloat())
        var first = pcm[start]
        var second = first
        for (i in start until pcm.size) {
            first += (pcm[i] - first) * coefficient
            second += (first - second) * coefficient
            filtered[i] = second
        }
    }

    private fun risingEdge(samples: FloatArray, first: Int, last: Int): Int {
        for (i in last downTo first) {
            if (samples[i - 1] < 0f && samples[i] >= 0f) return i
        }
        return last
    }

    private fun updatePixels(dt: Float, options: MusicVisualOptions, intensity: Float) {
        val drift = dt * options.speed
        for (pixel in pixels) {
            if (pixel.remaining <= 0f) continue
            pixel.remaining -= dt
            pixel.x += drift * pixel.dx
            pixel.y += drift * pixel.dy
        }
        if (intensity < .025f) return
        emission += dt * (3f + 6f * intensity.coerceAtMost(1f) + 7f * opening) *
            options.trailDensity.coerceAtMost(1f)
        val pieces = emission.toInt()
        emission -= pieces
        repeat(pieces) { emitPixel() }
    }

    private fun emitPixel() {
        val pixel = pixels[nextPixel]
        nextPixel = (nextPixel + 1) % pixels.size
        if (pixel.remaining > 0f) return

        // Even vertices are shared by both Canvas detail levels.
        val point = random.nextInt(4, shape.size / 2 - 4) * 2
        if (abs(shape[point]) < .018f) return
        pixel.secondary = opening > .08f && random.nextBoolean()
        pixel.x = inset + (1f - 2f * inset) * point / shape.lastIndex
        pixel.y = contourY(point, pixel.secondary)
        pixel.dx = (random.nextFloat() - .5f) * .048f
        pixel.dy = .021f + random.nextFloat() * .028f
        pixel.size = .85f + random.nextFloat() * 1.25f
        pixel.lifetime = 2.7f + random.nextFloat() * 1.55f
        pixel.remaining = pixel.lifetime
    }

    private fun clearPixels() {
        for (pixel in pixels) pixel.remaining = 0f
        emission = 0f
        nextPixel = 0
    }

    companion object {
        const val inset = .035f
        private const val middle = .5f
        private const val maxHalfGap = .15f
        private const val joinedDeadZone = .04f

        private fun smoothStep(value: Float): Float {
            val unit = value.coerceIn(0f, 1f)
            return unit * unit * (3f - 2f * unit)
        }

        fun centerY(sample: Float): Float {
            val level = sample.coerceIn(-1f, 1f)
            val shaped = level / (.28f + .72f * abs(level))
            return middle - .235f * shaped
        }
    }
}
