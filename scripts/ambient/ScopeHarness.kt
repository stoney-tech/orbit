package com.example.orbittv

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Exercise the production PCM tap, worker, byte conversion and Canvas path with native Skia. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@OptIn(UnstableApi::class)
class ScopeHarness {
    private val bitmap = Bitmap.createBitmap(800, 400, Bitmap.Config.ARGB_8888)
    private val canvas = Canvas(bitmap)
    private val options = MusicVisualOptions(glow = 0f, quality = VisualQuality.HIGH)
    private val pixels = IntArray(bitmap.width * bitmap.height)

    private class Feed : AutoCloseable {
        private val analysis = OrbitAudioAnalysis()
        private val sample = WebsiteXboxSignal()
        private var frames = 0L
        val signal = OrbitMusicSignal()

        init {
            analysis.setEnabled(true, xbox = true)
            analysis.configure(AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT))
            analysis.flush()
            analysis.inputPresentationUs = 0
        }

        fun next(amplitude: Int, rightGain: Double = 1.0, frequency: Int = 440) {
            val pcm = ByteBuffer.allocateDirect(4096).order(ByteOrder.LITTLE_ENDIAN)
            repeat(1024) {
                val value = (amplitude * sin(2 * PI * frequency * frames++ / 48000)).toInt()
                pcm.putShort(value.toShort()).putShort((value * rightGain).toInt().toShort())
            }
            pcm.flip()
            val original = pcm.duplicate()
            analysis.queueInput(pcm)
            assertEquals(original, analysis.output)
            val end = (frames * 1000000 + 47999) / 48000
            analysis.playbackPositionUs = end
            val deadline = System.nanoTime() + 2_000_000_000L
            do {
                analysis.copyXboxInto(sample)
                if (sample.audioTimeUs == end) break
                Thread.sleep(1)
            } while (System.nanoTime() < deadline)
            assertEquals(end, sample.audioTimeUs)
            signal.readDesktopAudio(sample)
        }

        override fun close() = analysis.close()
    }

    private fun paint(scope: OrbitScopeVisual, signal: OrbitMusicSignal, settings: MusicVisualOptions = options,
                      elapsed: Float = 1024f / 48000) {
        bitmap.eraseColor(0)
        // Inline omits the background and grid, leaving the actual stroked path for measurement.
        scope.draw(canvas, 800f, 400f, -1, signal, elapsed, settings, true, inline = true)
    }

    private fun extent(): IntRange {
        bitmap.getPixels(pixels, 0, 800, 0, 0, 800, 400)
        val first = pixels.indexOfFirst { it ushr 24 > 32 }
        val last = pixels.indexOfLast { it ushr 24 > 32 }
        assertTrue("missing trace", first >= 0)
        return first / 800..last / 800
    }

    @Test fun fullscreenGridAndGradientSurviveInlineSizeAndAccentChanges() {
        val scope = OrbitScopeVisual(1f, false)
        val signal = OrbitMusicSignal()
        fun frame(renderer: OrbitScopeVisual, width: Float, tint: Int, inline: Boolean): IntArray {
            bitmap.eraseColor(0)
            renderer.draw(canvas, width, 400f, tint, signal, 0f, options, true, inline)
            bitmap.getPixels(pixels, 0, 800, 0, 0, 800, 400)
            return pixels.copyOf()
        }
        val first = frame(scope, 800f, -1, false)
        frame(scope, 320f, 0xff22ccaa.toInt(), true)
        assertArrayEquals(first, frame(scope, 800f, -1, false))
        frame(scope, 640f, 0xff4455ff.toInt(), true)
        assertArrayEquals(frame(OrbitScopeVisual(1f, false), 640f, 0xff4455ff.toInt(), false),
            frame(scope, 640f, 0xff4455ff.toInt(), false))
    }

    @Test fun paintedTraceHasBoundsSymmetryAndWaveDetail() = Feed().use { feed ->
        val scope = OrbitScopeVisual(1f, false)
        feed.next(28000)
        repeat(24) { paint(scope, feed.signal) }
        val rows = extent()
        assertTrue(rows.first >= 106 && rows.last <= 285)
        assertEquals(196.0, (rows.first + rows.last + 1) / 2.0, 2.0)
        assertTrue(rows.last - rows.first > 130)
        val columns = (0 until 800).filter { x -> rows.any { y -> pixels[y * 800 + x] ushr 24 > 32 } }
        assertTrue(columns.first() in 58..61 && columns.last() in 738..741)
        assertTrue(columns.size >= 680)
        val crossings = columns.filter { pixels[196 * 800 + it] ushr 24 > 32 }
        // 440 Hz times a 14 ms window spans just over six cycles.
        assertTrue(crossings.zipWithNext().count { (a,b) -> b - a > 1 } in 10..13)
    }

    @Test fun smoothingSlowsAttackAndSensitivityChangesAmplitude() = Feed().use { feed ->
        feed.next(2400)
        fun span(smoothing: Float, sensitivity: Float): Int {
            paint(OrbitScopeVisual(1f, false), feed.signal,
                options.copy(smoothing = smoothing, sensitivity = sensitivity))
            return extent().let { it.last - it.first }
        }
        assertTrue(span(0f, 1f) > 2 * span(1f, 1f))
        assertTrue(span(.2f, 1.5f) > 2 * span(.2f, .5f))
    }

    @Test fun livePlaybackSettlesToFlatTraceAfterThreeSecondsOfSilentPcm() = Feed().use { feed ->
        val scope = OrbitScopeVisual(1f, false)
        repeat(8) { feed.next(16000); paint(scope, feed.signal) }
        assertTrue(extent().count() > 40)
        repeat(141) { feed.next(0); paint(scope, feed.signal) }
        paint(scope, feed.signal, elapsed = 0f)
        val rows = extent()
        assertTrue(rows.first >= 195 && rows.last <= 196)
    }

    @Test fun compareNormalStereoInPhaseAndOppositeChannels() {
        for (gain in listOf(.5, 1.0, -1.0)) Feed().use { feed ->
            val scope = OrbitScopeVisual(1f, false)
            val digest = MessageDigest.getInstance("SHA-256")
            val bytes = ByteBuffer.allocate(bitmap.byteCount)
            repeat(12) {
                feed.next(if (it < 6) 2200 else 23000, gain, if (it < 6) 220 else 1350)
                paint(scope, feed.signal)
                bytes.clear()
                bitmap.copyPixelsToBuffer(bytes)
                digest.update(bytes.array())
            }
            if (gain == -1.0) assertTrue(extent().count() <= 2) else assertTrue(extent().count() > 40)
            println("SCOPE pixels gain=$gain " + digest.digest().joinToString("") { "%02x".format(it) })
        }
    }
}
