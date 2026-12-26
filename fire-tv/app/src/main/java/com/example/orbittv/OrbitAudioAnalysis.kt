package com.example.orbittv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sqrt

internal class OrbitMusicSignal {
    val waveform = FloatArray(1024)
    var audioTimeUs = C.TIME_UNSET
    var rms = 0f
    var sampleRate = 12000
    var bass = 0f
    var mids = 0f
    var treble = 0f
    var intensity = 0f
    var peak = 0f
    var active = false
    var generation = 0

    fun silence() {
        if (!active) return
        waveform.fill(0f)
        audioTimeUs = C.TIME_UNSET
        rms = 0f
        bass = 0f; mids = 0f; treble = 0f; intensity = 0f; peak = 0f
        active = false
    }
}

/** A read-only tap on the PCM Media3 sends to the audio sink. */
@OptIn(UnstableApi::class)
internal class OrbitAudioAnalysis(
    private var visualizerWorker: java.util.concurrent.ExecutorService? = null,
    private val stereoClockNanos: () -> Long = System::nanoTime
) : BaseAudioProcessor() {
    @Volatile private var analyzing = false
    private val samples by lazy { FloatArray(1 shl 16) }
    private val levels by lazy { Array(256) { FloatArray(5) } }
    private var xboxEnabled = false
    private val fullRateSamples by lazy { FloatArray(1 shl 17) }
    private val xboxDsp by lazy { WebsiteXboxAudio() }
    private val xboxInput by lazy { FloatArray(WebsiteXboxMath.xboxFftSize) }
    private val xboxOutput by lazy { WebsiteXboxSignal() }
    private val xboxPublished by lazy { WebsiteXboxSignal() }
    private val playbackPower by lazy { PlaybackPower(fullRateSamples.size) }
    private var workerBusy = false
    private var fullRateGeneration = 0
    private var xboxPublishedGeneration = -1
    private var fullRateFrames = 0L
    private var fullRateFirstUs = C.TIME_UNSET
    private var fullRateTimedFrom = 0L
    private var stereoCapture: PlaybackStereo? = null
    private var stereoEpoch = 0L
    private var stereoLastHead = C.TIME_UNSET
    private var stereoHeadNanos = 0L
    private var xboxLastEnd = -1L
    private var closed = false
    @Volatile var playbackPositionUs = C.TIME_UNSET
    // The sink and the processor run on the same Media3 playback thread.
    var inputPresentationUs = C.TIME_UNSET
    private var firstSampleUs = C.TIME_UNSET
    private var totalSamples = 0L
    private var write = 0
    private var count = 0
    private var strideFrames = 1
    private var remainingFrames = 0
    private var accumulated = 0f
    private var sampleRate = 12000
    private var nativeRate = 0
    private var low = 0f
    private var middle = 0f
    private var bass = 0f
    private var mids = 0f
    private var treble = 0f
    private var intensity = 0f
    private var peak = 0f
    private var lowCut = 0f
    private var midCut = 0f
    private var levelFollow = 0f
    private var lastUpdate = 0L
    private var generation = 0

    @Synchronized
    fun setEnabled(value: Boolean, xbox: Boolean = false) {
        if (closed) return
        val captureXbox = value && xbox
        if (analyzing && !value || xboxEnabled != captureXbox) {
            generation++
            clear()
        }
        analyzing = value
        xboxEnabled = captureXbox
        if (!captureXbox) stereoCapture = null
    }

    override fun onConfigure(input: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat =
        if (input.encoding == C.ENCODING_PCM_16BIT) input else AudioProcessor.AudioFormat.NOT_SET

    override fun queueInput(input: ByteBuffer) {
        if (!input.hasRemaining()) return
        val bytes = input.remaining()
        if (analyzing && inputAudioFormat.bytesPerFrame > 0) measure(input)
        replaceOutputBuffer(bytes).put(input).flip()
    }

    @Synchronized
    fun copyInto(target: OrbitMusicSignal) {
        if (count == 0 || System.nanoTime() - lastUpdate > 350_000_000L) {
            target.silence()
            return
        }
        val earliest = totalSamples - count
        val end = sampleEnd(target.waveform.size / 5)
        val length = minOf((end - earliest).toInt(), target.waveform.size)
        val first = (end - length).toInt() and samples.lastIndex
        val tail = minOf(length, samples.size - first)
        val start = target.waveform.size - length
        target.waveform.fill(0f, 0, start)
        samples.copyInto(target.waveform, start, first, first + tail)
        samples.copyInto(target.waveform, start + tail, 0, length - tail)
        target.sampleRate = sampleRate
        target.generation = generation
        target.audioTimeUs = playbackPositionUs
        val bandIndex = ((end - 1).toInt() ushr 8) and levels.lastIndex
        val newest = (totalSamples - end) < 256
        val snapshot = levels[bandIndex]
        target.bass = sqrt(if (newest) bass else snapshot[0]).times(3.4f).coerceAtMost(1f)
        target.mids = sqrt(if (newest) mids else snapshot[1]).times(3.4f).coerceAtMost(1f)
        target.treble = sqrt(if (newest) treble else snapshot[2]).times(4f).coerceAtMost(1f)
        target.rms = sqrt(if (newest) intensity else snapshot[3])
        target.intensity = target.rms.times(2.2f).coerceAtMost(1f)
        target.peak = if (newest) peak else snapshot[4]
        target.active = true
    }

    @Synchronized
    private fun measure(input: ByteBuffer) {
        if (!analyzing) return
        val format = inputAudioFormat
        if (firstSampleUs == C.TIME_UNSET) firstSampleUs = inputPresentationUs
        val fullRate = xboxEnabled
        if (fullRate && fullRateFirstUs == C.TIME_UNSET) {
            fullRateFirstUs = inputPresentationUs
            fullRateTimedFrom = fullRateFrames
        }
        val power = if (fullRate) playbackPower else null
        val stereo = if (fullRate) stereoCapture else null
        val scale = 1f / (32768f * format.channelCount)
        val order = input.order()
        input.order(ByteOrder.LITTLE_ENDIAN)
        val last = input.limit() - format.bytesPerFrame
        var offset = input.position()
        while (offset <= last) {
            val left = input.getShort(offset).toInt()
            val right = if (format.channelCount > 1) input.getShort(offset + 2).toInt() else left
            var sum = if (format.channelCount > 1) left + right else left
            var sumSquares = left.toFloat() * left
            if (format.channelCount > 1) sumSquares += right.toFloat() * right
            for (channel in 2 until format.channelCount) {
                val value = input.getShort(offset + 2 * channel).toInt()
                sum += value
                sumSquares += value.toFloat() * value
            }
            val mono = sum * scale
            if (power != null) {
                val index = fullRateFrames.toInt() and fullRateSamples.lastIndex
                power.record(index, sumSquares, format.channelCount)
                stereo?.record(index, left, right)
                // Match Web Audio's speaker downmix for 5.1 as well as ordinary mono/stereo PCM.
                val sample = if (format.channelCount == 6) (
                    (left + right) * .70710677f + input.getShort(offset + 4) +
                        (input.getShort(offset + 8) + input.getShort(offset + 10)) * .5f
                    ) / 32768f else mono
                fullRateSamples[index] = sample
                fullRateFrames++
                offset += format.bytesPerFrame
                continue
            }
            accumulated += mono
            if (++remainingFrames == strideFrames) {
                val value = accumulated / strideFrames
                accumulated = 0f
                remainingFrames = 0
                val edge = samples.lastIndex
                samples[write] = value
                write = (write + 1) and edge
                count = minOf(count + 1, samples.size)
                low += (value - low) * lowCut
                middle += (value - middle) * midCut
                bass += (low * low - bass) * levelFollow
                val mid = middle - low
                mids += (mid * mid - mids) * levelFollow
                val high = value - middle
                treble += (high * high - treble) * levelFollow
                intensity += (value * value - intensity) * levelFollow
                peak = maxOf(abs(value), peak * .9995f)
                val levelIndex = (totalSamples.toInt() ushr 8) and levels.lastIndex
                if ((++totalSamples and 255L) == 0L) {
                    val snapshot = levels[levelIndex]
                    snapshot[0] = bass; snapshot[1] = mids; snapshot[2] = treble
                    snapshot[3] = intensity; snapshot[4] = peak
                }
            }
            offset += format.bytesPerFrame
        }
        input.order(order)
        lastUpdate = System.nanoTime()
    }

    private fun sampleEnd(lookAhead: Int): Long {
        val timestamp = playbackPositionUs
        val playbackSample = if (firstSampleUs == C.TIME_UNSET || timestamp == C.TIME_UNSET) totalSamples
            else (timestamp - firstSampleUs) * sampleRate / 1_000_000L
        return (playbackSample + lookAhead).coerceIn(totalSamples - count + 1, totalSamples)
    }

    private fun fullRateEnd(): Long {
        if (fullRateFrames == 0L || nativeRate <= 0) return -1L
        val timestamp = playbackPositionUs
        val hasPosition = fullRateFirstUs != C.TIME_UNSET && timestamp != C.TIME_UNSET
        val end = if (hasPosition) ((timestamp - fullRateFirstUs) * nativeRate / 1_000_000L).coerceAtMost(fullRateFrames)
            else fullRateFrames
        val expired = if (hasPosition) timestamp - fullRateFirstUs - end * 1_000_000L / nativeRate > 120_000L
            else System.nanoTime() - lastUpdate > 350_000_000L
        return if (end <= oldestFullRate() || expired) -1L else end
    }

    private fun oldestFullRate() = (fullRateFrames - fullRateSamples.size).coerceAtLeast(0)

    private fun copyFullRate(end: Long, size: Int, target: FloatArray) {
        val length = minOf(size.toLong(), end - oldestFullRate()).toInt()
        val index = (end - length).toInt() and fullRateSamples.lastIndex
        val prefix = size - length
        val tail = minOf(length, fullRateSamples.size - index)
        target.fill(0f, 0, prefix)
        fullRateSamples.copyInto(target, prefix, index, index + tail)
        fullRateSamples.copyInto(target, prefix + tail, 0, length - tail)
    }

    private fun worker() = visualizerWorker ?: Executors.newSingleThreadExecutor { work ->
        Thread(work, "Orbit visualizer audio").apply { isDaemon = true; priority = Thread.NORM_PRIORITY - 1 }
    }.also { visualizerWorker = it }

    @Synchronized
    fun copyXboxInto(target: WebsiteXboxSignal, parked: Boolean = false) {
        if (xboxEnabled && !closed && target.wantsStereo) {
            if (stereoCapture == null) {
                // Allocate only on an explicit scope request. Queued audio before this point is
                // deliberately unavailable in the stereo ring, so never extrapolate from mono.
                stereoCapture = PlaybackStereo(fullRateSamples.size, fullRateFrames)
                stereoEpoch++
                stereoLastHead = C.TIME_UNSET
            }
        } else stereoCapture = null
        val end = if (xboxEnabled) fullRateEnd() else -1L
        if (end < 0L) {
            target.silence()
            publishStereo(target)
            return
        }
        // The FFT worker publishes asynchronously. The gate must see this poll's energy immediately.
        val rms = playbackPower.rms(end, oldestFullRate())
        if (parked && rms < VisualizerIdle.wakeRms) {
            target.silence()
            target.pcmRms = rms
            publishStereo(target)
            return
        }
        val submit = !workerBusy && end != xboxLastEnd
        if (submit) copyFullRate(end, WebsiteXboxMath.xboxFftSize, xboxInput)
        if (parked && submit) {
            // Supply the waking waveform on this poll, without waiting for the worker's spectrum.
            xboxPublished.silence()
            xboxPublished.readWave(xboxInput, nativeRate)
            xboxPublished.audioTimeUs = playbackPositionUs
            xboxPublishedGeneration = fullRateGeneration
        }
        if (xboxPublishedGeneration == fullRateGeneration) target.copyFrom(xboxPublished, includeStereo = false)
        else target.silence()
        target.pcmRms = rms
        publishStereo(target)
        if (!submit) return
        // One job owns both the input window and its metadata until workerBusy is released.
        // Executor submission publishes these writes. A flush invalidates the generation only.
        xboxJob.source = fullRateGeneration
        xboxJob.rate = nativeRate
        xboxJob.timestamp = playbackPositionUs
        xboxJob.mediaPosition = if (playbackPositionUs != C.TIME_UNSET) playbackPositionUs else end * 1_000_000L / nativeRate
        xboxJob.rms = rms
        xboxJob.captureNanos = System.nanoTime()
        xboxJob.wantsReactive = target.wantsReactive
        workerBusy = true
        xboxLastEnd = end
        worker().execute(xboxJob)
    }

    private fun publishStereo(target: WebsiteXboxSignal) {
        if (!target.wantsStereo) {
            target.clearStereo()
            return
        }
        val stereo = stereoCapture
        val head = playbackPositionUs
        if (stereo == null || head == C.TIME_UNSET || fullRateFirstUs == C.TIME_UNSET ||
            head < fullRateFirstUs || nativeRate <= 0) {
            target.stereo.silence(stereoEpoch)
            return
        }
        val now = stereoClockNanos()
        if (head != stereoLastHead) {
            stereoLastHead = head
            stereoHeadNanos = now
        }
        if (now - stereoHeadNanos > 350_000_000L) {
            target.stereo.silence(stereoEpoch)
            return
        }
        // Do not use the legacy fallback to the queued tail. Phosphor requires an actual audio
        // clock and a complete window ending there. The first known PTS can follow unknown data.
        val end = fullRateTimedFrom + (head - fullRateFirstUs) * nativeRate / 1_000_000L
        val positionUs = fullRateFirstUs + (end - fullRateTimedFrom) * 1_000_000L / nativeRate
        stereo.copyInto(target.stereo, end, fullRateFrames, fullRateTimedFrom, inputAudioFormat.channelCount,
            nativeRate, positionUs, stereoHeadNanos, stereoEpoch)
    }

    private val xboxJob = object : Runnable {
        var source = 0
        var rate = 0
        var timestamp = 0L
        var mediaPosition = 0L
        var rms = 0f
        var captureNanos = 0L
        var wantsReactive = false

        override fun run() {
            try {
                xboxDsp.measure(xboxInput, rate, source, xboxOutput, mediaPosition, rms, captureNanos, wantsReactive)
                xboxOutput.audioTimeUs = timestamp
                synchronized(this@OrbitAudioAnalysis) {
                    if (!closed && xboxEnabled && fullRateGeneration == source) {
                        xboxPublished.copyFrom(xboxOutput)
                        xboxPublishedGeneration = source
                    }
                }
            } finally {
                synchronized(this@OrbitAudioAnalysis) { workerBusy = false }
            }
        }
    }

    @Synchronized
    fun close() {
        closed = true
        analyzing = false
        clear()
        stereoCapture = null
        visualizerWorker?.shutdownNow()
    }

    @Synchronized
    override fun onFlush() {
        generation++
        playbackPositionUs = C.TIME_UNSET
        val rate = inputAudioFormat.sampleRate.coerceAtLeast(8000)
        nativeRate = rate
        strideFrames = (rate / 12000).coerceAtLeast(1)
        sampleRate = rate / strideFrames
        lowCut = cutoff(DesktopVisualCore.bassCutHz)
        midCut = cutoff(DesktopVisualCore.midCutHz)
        levelFollow = 1f - exp(-1f / (sampleRate * .045f))
        clear()
    }

    private fun cutoff(frequency: Int) = 1f - exp((-2 * Math.PI * frequency / sampleRate).toFloat())

    private fun clear() {
        count = 0; write = 0; remainingFrames = 0; accumulated = 0f; lastUpdate = 0L
        firstSampleUs = C.TIME_UNSET; totalSamples = 0
        clearFullRate()
        low = 0f; middle = 0f
        bass = 0f; mids = 0f; treble = 0f; intensity = 0f; peak = 0f
    }

    private fun clearFullRate() {
        fullRateFrames = 0L
        fullRateFirstUs = C.TIME_UNSET
        fullRateTimedFrom = 0L
        xboxLastEnd = -1L
        fullRateGeneration++
        xboxPublishedGeneration = -1
        stereoEpoch++
        stereoLastHead = C.TIME_UNSET
        stereoHeadNanos = 0L
        stereoCapture?.reset(0L)
    }
}
