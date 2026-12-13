package com.example.orbittv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(UnstableApi::class)
class TvMusicScopeTest {
    @Test fun illuminatedTraceAmplifiesQuietPcmAndRemainsInsideItsViewport() {
        val center = TvMusicScope.centerY(0f)
        val quiet = TvMusicScope.centerY(.03f)
        assertTrue(center - quiet > .02f)
        assertTrue(TvMusicScope.centerY(1f) in 0f..quiet)
        assertTrue(TvMusicScope.centerY(-1f) in center..1f)
        assertEquals(center - quiet, TvMusicScope.centerY(-.03f) - center, .0001f)
    }

    @Test fun quietAndBrightHighPcmStayJoinedWithoutChangingAudioBytes() {
        PcmFeed().use { feed ->
            for ((frequency, amplitude) in listOf(86 to .018, 1_350 to .56, 2_550 to .43)) {
                val scope = TvMusicScope()
                repeat(14) {
                    val signal = feed.next(frequency, amplitude)
                    assertTrue(signal.active && signal.rms > 0f)
                    scope.advance(signal, frameSeconds, MusicVisualOptions(), false)
                    assertJoined(scope)
                }
                assertTrue("The shared line lost actual PCM detail at $frequency Hz", tracePower(scope) > .000025f)
            }
        }
    }

    @Test fun tenMeasuredBassBurstsOpenHoldAndRejoinAroundOneCenter() {
        PcmFeed().use { feed ->
            val scope = TvMusicScope()
            val opts = MusicVisualOptions()
            repeat(14) { scope.advance(feed.next(1_550, .10), frameSeconds, opts, true) }
            assertJoined(scope)
            repeat(10) { burst ->
                val strength = .17 + (burst % 5) * .044
                val bassHz = 70 + 4 * burst
                var onset = -1
                repeat(12) { frame ->
                    scope.advance(feed.next(bassHz, strength, 1_550, .10), frameSeconds, opts, true)
                    if (onset < 0 && scope.opening > .07f) onset = frame
                    assertGeometry(scope)
                    if (frame >= 8) assertTrue("Sustained bass flashed closed", scope.opening > .32f)
                }
                assertTrue("Burst $burst onset was $onset frames", onset in 0..2)
                var previous = scope.opening
                var settle = -1
                repeat(13) { frame ->
                    scope.advance(feed.next(1_550, .10), frameSeconds, opts, true)
                    assertTrue("Burst $burst opened during the decay", scope.opening <= previous + .00001f)
                    previous = scope.opening
                    if (settle < 0 && scope.opening == 0f) settle = frame
                    assertGeometry(scope)
                }
                assertTrue("Burst $burst remained open for $settle frames", settle in 4..9)
                assertJoined(scope)
                assertTrue("Upper-band detail vanished after the bass ended", tracePower(scope) > .00002f)
            }
        }
    }

    @Test fun strongerBassIncreasesPeakOpeningWithoutMovingMidpoint() {
        val weak = peakOpening(.18)
        val strong = peakOpening(.37)
        assertTrue(weak in .31f.. .68f)
        assertTrue(strong > weak + .25f && strong <= 1f)
    }

    @Test fun smoothingChangesResponseAndIntensityChangesAmplitude() {
        val moving = signal()
        val silent = OrbitMusicSignal().apply { active = true }
        val quick = TvMusicScope()
        val smooth = TvMusicScope()
        quick.advance(silent, .017f, MusicVisualOptions(), false)
        smooth.advance(silent, .017f, MusicVisualOptions(), false)
        quick.advance(moving, .017f, MusicVisualOptions(smoothing = 0f), false)
        smooth.advance(moving, .017f, MusicVisualOptions(smoothing = 1f), false)
        assertTrue(tracePower(quick) > 3 * tracePower(smooth))

        val quiet = TvMusicScope()
        val intense = TvMusicScope()
        quiet.advance(moving, .017f, MusicVisualOptions(sensitivity = .5f), false)
        intense.advance(moving, .017f, MusicVisualOptions(sensitivity = 1.5f), false)
        assertTrue(tracePower(intense) > 2 * tracePower(quiet))
    }

    @Test fun pixelsUseFixedObjectsDriftAtTheSelectedSpeedAndClear() {
        val signal = signal()
        val slow = TvMusicScope()
        val fast = TvMusicScope()
        val slowOptions = MusicVisualOptions(speed = .5f, trailDensity = 1f)
        val fastOptions = MusicVisualOptions(speed = 1.5f, trailDensity = 1f)
        val retained = slow.pixels.copyOf()
        var onContour = false
        repeat(8) {
            slow.advance(signal, .1f, slowOptions, true)
            fast.advance(signal, .1f, fastOptions, true)
            for (particle in slow.pixels) {
                if (particle.remaining <= 0f || particle.remaining != particle.lifetime) continue
                val point = ((particle.x - TvMusicScope.inset) * (slow.pointCount - 1) /
                    (1f - 2f * TvMusicScope.inset)).roundToInt()
                assertEquals("Particle originated outside the drawn vertices", 0, point % 2)
                assertEquals(slow.contourY(point, particle.secondary), particle.y, .000001f)
                onContour = true
            }
        }
        assertTrue("No particle emerged from the trace", onContour)
        val index = slow.pixels.indexOfFirst { it.remaining > 0f }
        assertTrue(index >= 0)
        val first = slow.pixels[index]
        val faster = fast.pixels[index]
        val firstY = first.y
        val fastY = faster.y
        val alpha = first.opacity
        slow.advance(signal, .1f, slowOptions, true)
        fast.advance(signal, .1f, fastOptions, true)
        assertTrue(first.y > firstY)
        assertEquals((first.y - firstY) * 3f, faster.y - fastY, .0001f)
        assertTrue(first.opacity < alpha && first.lifetime in 2.7f..4.25f)

        repeat(120) { slow.advance(signal, .1f, slowOptions, true) }
        assertEquals(48, slow.pixels.size)
        slow.pixels.forEachIndexed { point, pixel -> assertSame(retained[point], pixel) }
        slow.advance(signal, .017f, slowOptions.copy(trailDensity = 0f), true)
        assertFalse(slow.pixels.any { it.remaining > 0f })

        repeat(15) { slow.advance(signal, .1f, slowOptions, true) }
        assertTrue(slow.pixels.any { it.remaining > 0f })
        slow.advance(signal, .017f, slowOptions, false)
        assertFalse(slow.pixels.any { it.remaining > 0f })
        assertTrue(tracePower(slow) > .001f)

        repeat(15) { slow.advance(signal, .1f, slowOptions, true) }
        assertTrue(slow.opening > .1f)
        val nextTrack = OrbitMusicSignal().apply {
            active = true
            generation = signal.generation + 1
        }
        slow.advance(nextTrack, .042f, slowOptions, true)
        assertJoined(slow)
        assertFalse(slow.pixels.any { it.remaining > 0f })

        repeat(15) { slow.advance(signal, .1f, slowOptions, true) }
        signal.silence()
        slow.advance(signal, .017f, slowOptions, true)
        assertJoined(slow)
        assertEquals(0f, tracePower(slow), 0f)
        assertFalse(slow.pixels.any { it.remaining > 0f })
    }

    @Test fun actualSilentPcmSettlesAndExistingParticlesExpire() {
        PcmFeed().use { feed ->
            val scope = TvMusicScope()
            val opts = MusicVisualOptions(trailDensity = 1f)
            repeat(15) { scope.advance(feed.next(85, .32), frameSeconds, opts, true) }
            assertTrue(scope.opening > .50f)
            assertTrue(scope.pixels.any { it.remaining > 0f })
            repeat(125) { scope.advance(feed.next(85, 0.0), frameSeconds, opts, true) }
            assertJoined(scope)
            assertTrue(tracePower(scope) < .0000001f)
            assertFalse(scope.pixels.any { it.remaining > 0f })
        }
    }

    @Test fun settingsExposeScopeTrailControlsWithoutChangingXboxOrFallingLines() {
        assertEquals(listOf("Intensity", "Audio smoothing", "Particle speed", "Pixel density", "Glow intensity"),
            VisualAdjustment.available(MusicVisual.SCOPE, true).map { it.label(MusicVisual.SCOPE, true) })
        assertEquals(listOf("Movement speed", "Audio sensitivity", "Brightness"),
            VisualAdjustment.available(MusicVisual.XBOX, true).map { it.label(MusicVisual.XBOX, true) })
        assertFalse(VisualAdjustment.TRAIL_DENSITY in VisualAdjustment.available(MusicVisual.LINES, true))
        assertEquals(45, VisualAdjustment.TRAIL_DENSITY.default(MusicVisual.SCOPE))
    }

    private fun signal() = OrbitMusicSignal().apply {
        active = true
        rms = .3f
        bass = .79f
        intensity = .85f
        for (i in waveform.indices) {
            waveform[i] = (.36 * sin(2 * PI * 125 * i / sampleRate) +
                .27 * sin(2 * PI * 2_550 * i / sampleRate)).toFloat()
        }
    }

    private fun peakOpening(amplitude: Double): Float = PcmFeed().use { feed ->
        val scope = TvMusicScope()
        repeat(18) {
            scope.advance(feed.next(85, amplitude, 1_850, .10), frameSeconds, MusicVisualOptions(), false)
            assertGeometry(scope)
        }
        scope.opening
    }

    private fun assertJoined(scope: TvMusicScope) {
        assertEquals(0f, scope.opening, 0f)
        repeat(scope.pointCount) { point ->
            assertEquals(scope.centerAt(point), scope.contourY(point, secondary = false), 0f)
            assertEquals(scope.centerAt(point), scope.contourY(point, secondary = true), 0f)
        }
    }

    private fun assertGeometry(scope: TvMusicScope) {
        for (point in 0 until scope.pointCount) {
            val upper = scope.contourY(point, secondary = false)
            val lower = scope.contourY(point, secondary = true)
            assertTrue(upper in .11f..lower && lower <= .89f)
            assertTrue(lower - upper <= .300001f)
            assertEquals(scope.centerAt(point), (upper + lower) * .5f, .000001f)
            if (point == 0 || point == scope.pointCount - 1) assertEquals(upper, lower, 0f)
        }
    }

    private fun tracePower(scope: TvMusicScope) = (0 until scope.pointCount).sumOf { point ->
        val deflection = abs(scope.centerAt(point) - .5f).toDouble()
        deflection * deflection
    }.toFloat() / scope.pointCount

    private class PcmFeed : AutoCloseable {
        private val rate = 48_000
        private val samples = (rate * frameSeconds).roundToInt()
        private val pcm = ByteBuffer.allocateDirect(samples * 2).order(ByteOrder.LITTLE_ENDIAN)
        private val analysis = OrbitAudioAnalysis()
        private val signal = OrbitMusicSignal()
        private var frame = 0

        init {
            analysis.setEnabled(true)
            analysis.configure(AudioProcessor.AudioFormat(rate, 1, C.ENCODING_PCM_16BIT))
            analysis.flush()
        }

        fun next(frequency: Int, amplitude: Double, other: Int = 0, otherAmplitude: Double = 0.0): OrbitMusicSignal {
            pcm.clear()
            repeat(samples) {
                val phase = 2 * PI * frame++ / rate
                val value = amplitude * sin(frequency * phase) + otherAmplitude * sin(other * phase)
                pcm.putShort((value * 32_767).roundToInt().toShort())
            }
            pcm.flip()
            val expected = pcm.duplicate()
            analysis.queueInput(pcm)
            assertEquals(expected, analysis.output)
            analysis.copyInto(signal)
            return signal
        }

        override fun close() = analysis.close()
    }

    private companion object {
        const val frameSeconds = .042f
    }
}
