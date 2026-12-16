package com.example.orbittv

import androidx.media3.common.C
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sqrt

/** Same ring indices as the waveform, but channel power survives cancellation in the downmix. */
internal class PlaybackPower(capacity: Int) {
    private val power = FloatArray(capacity)

    fun record(index: Int, sumSquares: Float, channels: Int) {
        power[index] = sumSquares / (32768f * 32768f * channels)
    }

    // Use the playback head, never the queued tail. Missing samples after flush are zero padding.
    fun rms(end: Long, oldest: Long): Float {
        val size = WebsiteXboxMath.xboxFftSize
        var frame = maxOf(oldest, end - size)
        var sum = 0.0
        while (frame < end) {
            sum += power[frame.toInt() and power.lastIndex]
            frame++
        }
        return sqrt(sum / size).toFloat()
    }
}

internal class WebsiteXboxSignal {
    val wave = ByteArray(WebsiteXboxMath.xboxFftSize) { 128.toByte() }
    val spectrum = ByteArray(WebsiteXboxMath.xboxFftSize / 2)
    var bass = 0f
    var mids = 0f
    var treble = 0f
    var pcmRms = 0f
    var intensity = 0f
    var peak = 0f
    var audioTimeUs = C.TIME_UNSET
    var sampleRate = 0
    var active = false

    fun copyFrom(source: WebsiteXboxSignal) {
        source.wave.copyInto(wave)
        source.spectrum.copyInto(spectrum)
        pcmRms = source.pcmRms
        bass = source.bass; mids = source.mids; treble = source.treble; intensity = source.intensity
        peak = source.peak; audioTimeUs = source.audioTimeUs; sampleRate = source.sampleRate; active = source.active
    }

    // Reuse the exact worker conversion for the first live trace after a parked poll.
    fun readWave(pcm: FloatArray, rate: Int) {
        var squareSum = 0f
        var peak = 0f
        for (index in pcm.indices) {
            val byte = ((pcm[index] + 1) * 128).toInt().coerceIn(0, 255)
            wave[index] = byte.toByte()
            val sample = (byte - 128) / 128f
            squareSum += sample * sample
            peak = maxOf(peak, abs(sample))
        }
        intensity = sqrt(squareSum / pcm.size)
        this.peak = peak
        sampleRate = rate
        active = true
    }

    fun silence() {
        pcmRms = 0f
        if (!active) return
        wave.fill(128.toByte())
        spectrum.fill(0)
        bass = 0f; mids = 0f; treble = 0f; intensity = 0f; peak = 0f
        audioTimeUs = C.TIME_UNSET
        active = false
    }
}

/** Web Audio AnalyserNode frequency and time-domain conversions for one Media3 PCM window. */
internal class WebsiteXboxAudio {
    private val fft = OrbitSpectrum(WebsiteXboxMath.xboxFftSize, webAudio = true)
    private val magnitude = FloatArray(WebsiteXboxMath.xboxFftSize / 2)
    private val smoothed = FloatArray(magnitude.size)
    private var generation = -1

    fun measure(pcm: FloatArray, sampleRate: Int, generation: Int, output: WebsiteXboxSignal) {
        if (this.generation != generation) {
            this.generation = generation
            smoothed.fill(0f)
        }
        fft.calculate(pcm, magnitude)
        val hertzPerBin = sampleRate.toFloat() / pcm.size
        val upperBass = WebsiteXboxMath.xboxBassEnd(magnitude.size.toFloat(), hertzPerBin).toInt()
        val upperMids = WebsiteXboxMath.xboxMidsEnd(magnitude.size.toFloat(), hertzPerBin, upperBass.toFloat()).toInt()
        val smoothing = WebsiteXboxMath.xboxFftSmoothing
        val minDb = WebsiteXboxMath.xboxMinDecibels
        val maxDb = WebsiteXboxMath.xboxMaxDecibels
        var bass = 0; var mids = 0; var treble = 0
        for (bin in magnitude.indices) {
            val value = smoothed[bin] * smoothing + magnitude[bin] * (1 - smoothing)
            smoothed[bin] = value
            val bytes = if (value <= 0f) 0
                else ((20 * log10(value) - minDb) * (255 / (maxDb - minDb))).toInt().coerceIn(0, 255)
            output.spectrum[bin] = bytes.toByte()
            when {
                bin == 0 -> Unit
                bin < upperBass -> bass += bytes
                bin < upperMids -> mids += bytes
                else -> treble += bytes
            }
        }
        output.bass = bass / (255f * (upperBass - 1))
        output.mids = mids / (255f * (upperMids - upperBass))
        output.treble = treble / (255f * (magnitude.size - upperMids))
        output.readWave(pcm, sampleRate)
    }
}
