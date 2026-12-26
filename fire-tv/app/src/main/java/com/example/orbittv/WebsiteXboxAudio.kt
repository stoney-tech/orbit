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

/** A read-only, full-rate PCM window. Both channels share one output-clock position. */
internal class PhosphorFrame {
    val left = FloatArray(WebsiteXboxMath.xboxFftSize)
    val right = FloatArray(left.size)
    var available = false
    var channels = 0
    var sampleRate = 0
    var positionUs = C.TIME_UNSET
    var captureNanos = 0L
    var epoch = -1L
    var rms = 0f
    var peak = 0f

    fun copyFrom(source: PhosphorFrame) {
        if (!source.available) {
            silence(source.epoch)
            return
        }
        source.left.copyInto(left)
        source.right.copyInto(right)
        channels = source.channels
        sampleRate = source.sampleRate
        positionUs = source.positionUs
        captureNanos = source.captureNanos
        epoch = source.epoch
        rms = source.rms
        peak = source.peak
        available = true
    }

    fun silence(epoch: Long = this.epoch) {
        if (available) {
            left.fill(0f)
            right.fill(0f)
        }
        available = false
        channels = 0
        sampleRate = 0
        positionUs = C.TIME_UNSET
        captureNanos = 0L
        this.epoch = epoch
        rms = 0f
        peak = 0f
    }
}

/** PCMs are recorded before downmixing, at the existing full-rate ring indices. */
internal class PlaybackStereo(capacity: Int, private var firstFrame: Long) {
    private val left = ShortArray(capacity)
    private val right = ShortArray(capacity)

    fun reset(firstFrame: Long) { this.firstFrame = firstFrame }

    fun record(index: Int, left: Int, right: Int) {
        this.left[index] = left.toShort()
        this.right[index] = right.toShort()
    }

    fun copyInto(target: PhosphorFrame, end: Long, queuedFrames: Long, timedFrom: Long,
                 channels: Int, rate: Int, timeUs: Long, nowNanos: Long, epoch: Long) {
        val first = end - target.left.size
        val oldest = maxOf(firstFrame, queuedFrames - left.size, timedFrom)
        // An incomplete or unknown-timestamp window must never appear to contain actual stereo.
        if (first < oldest || end > queuedFrames || channels < 1 || rate <= 0) {
            target.silence(epoch)
            return
        }
        var sum = 0.0
        var peak = 0f
        for (sample in target.left.indices) {
            val index = (first + sample).toInt() and left.lastIndex
            val l = left[index] / 32768f
            val r = right[index] / 32768f
            target.left[sample] = l
            target.right[sample] = r
            sum += l * l + r * r
            peak = maxOf(peak, abs(l), abs(r))
        }
        target.channels = channels
        target.sampleRate = rate
        target.positionUs = timeUs
        target.captureNanos = nowNanos
        target.epoch = epoch
        target.rms = sqrt(sum / (2 * target.left.size)).toFloat()
        target.peak = peak
        target.available = true
    }
}

internal class WebsiteXboxSignal {
    val wave = ByteArray(WebsiteXboxMath.xboxFftSize) { 128.toByte() }
    val spectrum = ByteArray(WebsiteXboxMath.xboxFftSize / 2)
    val reactive = ReactiveAudioFrame()
    var wantsReactive = false
    private var stereoFrame: PhosphorFrame? = null
    val stereo: PhosphorFrame
        get() = stereoFrame ?: PhosphorFrame().also { stereoFrame = it }
    var wantsStereo = false
    var bass = 0f
    var mids = 0f
    var treble = 0f
    var pcmRms = 0f
    var intensity = 0f
    var peak = 0f
    var audioTimeUs = C.TIME_UNSET
    var sampleRate = 0
    var active = false

    fun copyFrom(source: WebsiteXboxSignal, includeStereo: Boolean = true) {
        source.wave.copyInto(wave)
        source.spectrum.copyInto(spectrum)
        reactive.copyFrom(source.reactive)
        if (includeStereo) {
            val sourceFrame = source.stereoFrame
            if (sourceFrame != null) stereo.copyFrom(sourceFrame) else clearStereo()
        }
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
        reactive.clear()
        clearStereo()
        if (!active) return
        wave.fill(128.toByte())
        spectrum.fill(0)
        bass = 0f; mids = 0f; treble = 0f; intensity = 0f; peak = 0f
        audioTimeUs = C.TIME_UNSET
        active = false
    }

    fun clearStereo() { stereoFrame?.silence() }
}

/** Web Audio AnalyserNode frequency and time-domain conversions for one Media3 PCM window. */
internal class WebsiteXboxAudio {
    private val fft = OrbitSpectrum(WebsiteXboxMath.xboxFftSize, webAudio = true)
    private val magnitude = FloatArray(WebsiteXboxMath.xboxFftSize / 2)
    private val smoothed = FloatArray(magnitude.size)
    private val reactiveAnalysis by lazy(LazyThreadSafetyMode.NONE) { ReactiveAudioFeatures() }
    private var generation = -1

    fun measure(pcm: FloatArray, sampleRate: Int, generation: Int, output: WebsiteXboxSignal,
                positionUs: Long, rms: Float, captureNanos: Long, wantsReactive: Boolean) {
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
        if (wantsReactive) reactiveAnalysis.measure(magnitude, sampleRate, generation, positionUs, rms, output.peak,
            captureNanos, output.reactive) else output.reactive.clear()
    }
}
