package com.example.orbittv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

@OptIn(UnstableApi::class)
class PhosphorStereoTest {
    private val worker = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, LinkedBlockingQueue())
    private var clockNanos = 1_000_000_000L
    private val analysis = OrbitAudioAnalysis(worker) { clockNanos }
    private val signal = WebsiteXboxSignal()
    private var channels = 2
    private val window = WebsiteXboxMath.xboxFftSize

    init { configure(2) }

    private fun configure(channels: Int) {
        this.channels = channels
        analysis.setEnabled(true, xbox = true)
        analysis.configure(AudioProcessor.AudioFormat(48_000, channels, C.ENCODING_PCM_16BIT))
        analysis.flush()
        analysis.inputPresentationUs = 0L
    }

    @After fun close() = analysis.close()

    private fun queue(frames: Int, left: (Int) -> Int, right: (Int) -> Int) {
        val pcm = ByteBuffer.allocateDirect(frames * channels * 2).order(ByteOrder.LITTLE_ENDIAN)
        repeat(frames) {
            pcm.putShort(left(it).toShort())
            if (channels > 1) pcm.putShort(right(it).toShort())
        }
        pcm.flip()
        val expected = pcm.duplicate()
        analysis.queueInput(pcm)
        assertEquals(expected, analysis.output)
    }

    private fun head(frames: Int) {
        analysis.playbackPositionUs = (frames * 1_000_000L + 47_999L) / 48_000L
    }

    private fun requestStereo() {
        signal.wantsStereo = true
        analysis.copyXboxInto(signal)
    }

    @Test fun physicalChannelsReachTheOutputHeadEvenWhenTheFftWorkerIsBusy() {
        val held = CountDownLatch(1)
        worker.submit { held.await(5, TimeUnit.SECONDS) }
        try {
            requestStereo()
            val raw = IntArray(window) { (sin(2 * PI * it / window) * 22_000).toInt() }
            queue(window, { raw[it] }, { -raw[it] })
            queue(window, { 24_000 }, { 12_000 }) // Future audio is already queued; it is not playing yet.
            head(window)
            analysis.copyXboxInto(signal)
            assertFalse(signal.active)
            assertTrue(signal.stereo.available)
            assertEquals(48_000, signal.stereo.sampleRate)
            assertEquals(2, signal.stereo.channels)
            assertEquals(window * 1_000_000L / 48_000L, signal.stereo.positionUs)
            assertEquals(clockNanos, signal.stereo.captureNanos)
            assertTrue(signal.stereo.rms > .4f)
            for (i in raw.indices) {
                assertEquals(raw[i] / 32768f, signal.stereo.left[i], 0f)
                assertEquals(-raw[i] / 32768f, signal.stereo.right[i], 0f)
            }
            val copy = PhosphorFrame()
            copy.copyFrom(signal.stereo)
            held.countDown()
            worker.submit {}.get(2, TimeUnit.SECONDS)
            analysis.copyXboxInto(signal)
            assertTrue(signal.active)
            assertTrue(signal.wave.all { it == 128.toByte() }) // Legacy downmix is untouched.
            assertArrayEquals(copy.left, signal.stereo.left, 0f)
            assertArrayEquals(copy.right, signal.stereo.right, 0f)
            assertEquals(copy.epoch, signal.stereo.epoch)
            assertEquals(copy.captureNanos, signal.stereo.captureNanos)
            head(window * 2)
            analysis.copyXboxInto(signal)
            assertTrue(signal.stereo.left.all { it == 24_000 / 32768f })
            assertTrue(signal.stereo.right.all { it == 12_000 / 32768f })
            assertTrue(copy.left.any { it < 0f }) // A capture handed to rendering owns its own arrays.
        } finally { held.countDown() }
    }

    @Test fun enteringLeavingAndReenteringScopeRequiresFreshCompleteWindows() {
        queue(window, { 8192 }, { -8192 })
        head(window)
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)
        requestStereo()
        assertFalse(signal.stereo.available)
        queue(window / 2, { 4096 }, { 16384 })
        head(window + window / 2)
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)
        queue(window / 2, { 4096 }, { 16384 })
        head(window * 2)
        analysis.copyXboxInto(signal)
        assertTrue(signal.stereo.available)
        assertTrue(signal.stereo.left.all { it == .125f })
        assertTrue(signal.stereo.right.all { it == .5f })
        val previousEpoch = signal.stereo.epoch

        signal.wantsStereo = false
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)
        assertTrue(signal.stereo.left.all { it == 0f })
        queue(window, { 22000 }, { 12000 })
        head(window * 3)
        requestStereo()
        assertFalse(signal.stereo.available)
        queue(window, { -16000 }, { -32000 })
        head(window * 4)
        analysis.copyXboxInto(signal)
        assertTrue(signal.stereo.available)
        assertTrue(signal.stereo.epoch != previousEpoch)
        assertTrue(signal.stereo.left.all { it == -16000 / 32768f })
        assertTrue(signal.stereo.right.all { it == -32000 / 32768f })
    }

    @Test fun aFlushInvalidatesCaptureAndLateWorkerResults() {
        val held = CountDownLatch(1)
        worker.submit { held.await(5, TimeUnit.SECONDS) }
        try {
            requestStereo()
            queue(window, { 10000 }, { -10000 })
            head(window)
            analysis.copyXboxInto(signal)
            assertTrue(signal.stereo.available)
            val oldEpoch = signal.stereo.epoch
            analysis.flush()
            analysis.copyXboxInto(signal)
            assertFalse(signal.stereo.available)
            assertTrue(signal.stereo.epoch != oldEpoch)
            assertTrue(signal.stereo.left.all { it == 0f })
            assertTrue(signal.stereo.right.all { it == 0f })
            held.countDown()
            worker.submit {}.get(2, TimeUnit.SECONDS)
            analysis.copyXboxInto(signal)
            assertFalse(signal.stereo.available)
            assertFalse(signal.active)

            analysis.inputPresentationUs = 0L
            queue(window, { 1024 }, { 2048 })
            head(window)
            analysis.copyXboxInto(signal)
            assertTrue(signal.stereo.available)
            assertTrue(signal.stereo.left.all { it == .03125f })
            analysis.setEnabled(false)
            analysis.copyXboxInto(signal)
            assertFalse(signal.stereo.available)
        } finally { held.countDown() }
    }

    @Test fun unknownClockNeverUsesTheQueuedTailAndLateTimestampAnchorsTheCorrectSamples() {
        analysis.inputPresentationUs = C.TIME_UNSET
        requestStereo()
        queue(window, { 16384 }, { -16384 })
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)

        analysis.inputPresentationUs = 2_000_000L
        queue(window, { 8192 }, { 4096 })
        analysis.playbackPositionUs = 2_000_000L + (window * 1_000_000L + 47_999L) / 48_000L
        analysis.copyXboxInto(signal)
        assertTrue(signal.stereo.available)
        assertEquals(2_000_000L + window * 1_000_000L / 48_000L, signal.stereo.positionUs)
        assertTrue(signal.stereo.left.all { it == .25f })
        assertTrue(signal.stereo.right.all { it == .125f })
        clockNanos += 400_000_000L
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available) // A stalled output clock cannot remain a live trace.
        val priorHead = analysis.playbackPositionUs
        queue(window, { 8192 }, { 4096 })
        analysis.playbackPositionUs = priorHead + (window * 1_000_000L + 47_999L) / 48_000L
        analysis.copyXboxInto(signal)
        assertTrue(signal.stereo.available)
        assertEquals(clockNanos, signal.stereo.captureNanos)
        analysis.playbackPositionUs += 500_000L
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)
        analysis.playbackPositionUs = C.TIME_UNSET
        analysis.copyXboxInto(signal)
        assertFalse(signal.stereo.available)
    }

    @Test fun monoMatchesBothCoordinatesAndQuietPcmDoesNotInventASignal() {
        configure(1)
        requestStereo()
        queue(window, { (sin(2 * PI * it / window) * 12345).toInt() }, { -1 })
        head(window)
        analysis.copyXboxInto(signal)
        assertTrue(signal.stereo.available)
        assertEquals(1, signal.stereo.channels)
        assertArrayEquals(signal.stereo.left, signal.stereo.right, 0f)
        val geometry = PhosphorGeometry()
        geometry.project(signal.stereo, 1920, 1080, PhosphorMode.XY, 1f)
        assertTrue(geometry.count > 1)
        repeat(geometry.count) {
            assertEquals(geometry.points[it * 2] * 1920f, geometry.points[it * 2 + 1] * 1080f, .001f)
        }

        analysis.flush()
        analysis.inputPresentationUs = 0L
        queue(window, { 0 }, { 0 })
        head(window)
        analysis.copyXboxInto(signal, parked = true)
        assertTrue(signal.stereo.available)
        assertEquals(0f, signal.stereo.peak, 0f)
        assertEquals(0f, signal.stereo.rms, 0f)
        geometry.project(signal.stereo, 1920, 1080, PhosphorMode.XY, 1f)
        assertEquals(0, geometry.count)
        geometry.project(signal.stereo, 1920, 1080, PhosphorMode.WAVEFORM, 1f)
        assertEquals(window, geometry.count)
        repeat(geometry.count) { assertEquals(0f, geometry.points[it * 2 + 1], 0f) }
        signal.silence()
        geometry.project(signal.stereo, 1920, 1080, PhosphorMode.WAVEFORM, 1f)
        assertEquals(0, geometry.count)
    }

    @Test fun ringWrapAndFullWindowBoundaryNeverExposeOverwrittenSamples() {
        val ring = PlaybackStereo(window * 2, window.toLong())
        val end = window * 5L
        for (i in window.toLong() until end) {
            val value = (i % 30_000).toInt()
            ring.record(i.toInt() and (window * 2 - 1), value, -value)
        }
        val frame = PhosphorFrame()
        ring.copyInto(frame, end, end, 0L, 2, 48_000, 1L, 2L, 3L)
        assertTrue(frame.available)
        repeat(window) {
            val expected = ((end - window + it) % 30_000).toInt() / 32768f
            assertEquals(expected, frame.left[it], 0f)
            assertEquals(-expected, frame.right[it], 0f)
        }
        ring.copyInto(frame, end - 2 * window, end, 0L, 2, 48_000, 1L, 2L, 3L)
        assertFalse(frame.available)
    }

    @Test fun geometryPreservesKnownStereoPhaseAndCrispBoundedRibbon() {
        val frame = PhosphorFrame().apply {
            available = true
            channels = 2
            sampleRate = 48_000
            peak = 1f
        }
        val geometry = PhosphorGeometry()
        val width = 1920
        val height = 1080
        repeat(window) { index ->
            val phase = 2 * PI * index / window
            frame.left[index] = sin(phase).toFloat()
            frame.right[index] = cos(phase).toFloat()
        }
        geometry.project(frame, width, height, PhosphorMode.XY, 1f)
        assertEquals(window, geometry.count)
        assertEquals(.86f * height, geometry.points[1] * height, .001f)
        assertEquals(.86f * height, geometry.points[window / 4 * 2] * width, .001f)
        assertEquals(0f, geometry.points[window / 4 * 2 + 1], .0001f)
        for (index in frame.right.indices) frame.right[index] = -frame.left[index]
        geometry.project(frame, width, height, PhosphorMode.XY, 3.4f)
        repeat(geometry.count) {
            assertEquals(geometry.points[it * 2] * width, -geometry.points[it * 2 + 1] * height, .001f)
            assertTrue(kotlin.math.abs(geometry.points[it * 2]) < 1f)
            assertTrue(kotlin.math.abs(geometry.points[it * 2 + 1]) < 1f)
        }
        val data = ByteBuffer.allocateDirect(window * 2 * PhosphorGeometry.vertexFloats * 4)
            .order(ByteOrder.nativeOrder()).asFloatBuffer()
        val vertices = geometry.ribbon(width, height, data)
        assertEquals(geometry.count * 2, vertices)
        repeat(vertices) {
            repeat(5) { field -> assertTrue(data.get(it * 5 + field).isFinite()) }
            assertTrue(kotlin.math.hypot(data.get(it * 5 + 2), data.get(it * 5 + 3)) <= 1.62f)
        }
        geometry.project(frame, width, height, PhosphorMode.WAVEFORM, 1f)
        assertEquals(-.92f, geometry.points[0], 0f)
        assertEquals(.92f, geometry.points[(window - 1) * 2], .0001f)
        assertEquals(.78f, geometry.points[window / 4 * 2 + 1], .0001f)
        assertTrue(PhosphorGeometry.budgetPixels(0) < PhosphorGeometry.budgetPixels(1))
        assertTrue(PhosphorGeometry.budgetPixels(1) < PhosphorGeometry.budgetPixels(2))
    }

    @Test fun shortPhosphorHaloUsesElapsedDecayRegardlessOfRenderCadence() {
        fun retained(frames: Int, seconds: Float): Float {
            var brightness = 1f
            repeat(frames) { brightness *= PhosphorGeometry.trailRetention(seconds / frames) }
            return brightness
        }
        assertEquals(1f, PhosphorGeometry.trailRetention(0f), 0f)
        assertEquals(retained(15, .25f), retained(5, .25f), .00001f)
        assertTrue(PhosphorGeometry.trailRetention(PhosphorGeometry.trailLifetime) < .012f)
        assertEquals(160_000, PhosphorGeometry.budgetPixels(0))
        assertEquals(320_000, PhosphorGeometry.budgetPixels(1))
        assertEquals(640_000, PhosphorGeometry.budgetPixels(2))
    }
}
