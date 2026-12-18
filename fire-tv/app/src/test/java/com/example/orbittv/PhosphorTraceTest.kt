package com.example.orbittv

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

class PhosphorTraceTest {
    private val options = MusicVisualOptions()

    private fun tone(rate: Int = 48000) = OrbitMusicSignal().apply {
        active = true
        sampleRate = rate
        for (i in waveform.indices) waveform[i] = (.6 * sin(2 * PI * 220 * i / rate)).toFloat()
    }

    private fun checkBounds(trace: PhosphorTrace) {
        val xy = trace.frame(0)
        for (p in 0 until trace.points) {
            val x = xy[2 * p]
            val y = xy[2 * p + 1]
            assertTrue(x.isFinite() && y.isFinite() && x * x + y * y <= 1f)
        }
    }

    @Test fun silentSineAndClippedWindowsStayInsideScreen() {
        for (rate in intArrayOf(12000, 44100, 48000, 96000, 384000)) {
            val trace = PhosphorTrace()
            val signal = tone(rate)
            trace.advance(OrbitMusicSignal(), .033f, options, true, false)
            assertTrue(trace.settled)
            checkBounds(trace)
            repeat(10) { trace.advance(signal, .033f, options, true, false) }
            checkBounds(trace)
            val xy = trace.frame(0)
            // A quarter-cycle pair encloses area, unlike a diagonal mono trace.
            var area = 0f
            for (i in 2 until xy.size step 2) area += xy[i - 2] * xy[i + 1] - xy[i - 1] * xy[i]
            assertTrue(abs(area) > .1f)
            for (i in signal.waveform.indices) signal.waveform[i] = if (i % 2 == 0) 1f else -1f
            repeat(10) { trace.advance(signal, .042f, options.copy(sensitivity = 3f), true, false) }
            checkBounds(trace)
        }
    }

    @Test fun slowTurnsGetBrighterBucketsThanFastJumps() {
        assertEquals(2, PhosphorTrace.bucket(.0001f))
        assertEquals(1, PhosphorTrace.bucket(.01f))
        assertEquals(0, PhosphorTrace.bucket(.25f))
    }

    @Test fun bassExpandsQuicklyAndReleasesGradually() {
        val trace = PhosphorTrace()
        val signal = tone()
        val rest = trace.scale
        signal.bass = 1f
        signal.peak = 1f
        trace.advance(signal, .033f, options, true, false)
        val hit = trace.scale
        assertTrue(hit > rest + .15f)
        signal.bass = 0f
        signal.peak = 0f
        trace.advance(signal, .033f, options, true, false)
        assertTrue(trace.scale > rest && trace.scale < hit)
        repeat(60) { trace.advance(signal, .033f, options, true, false) }
        assertEquals(rest, trace.scale, .001f)
    }

    @Test fun persistenceReusesFramesAndSettlesWithoutRevivingOldTrails() {
        val trace = PhosphorTrace()
        val signal = tone()
        trace.advance(signal, .033f, options, true, false)
        val first = trace.frame(0)
        repeat(6) { trace.advance(signal, .033f, options, true, false) }
        assertSame(first, trace.frame(0))
        assertEquals(6, trace.count)
        for (age in 1..5) assertTrue(trace.fade(age) < trace.fade(age - 1))
        assertTrue(trace.fade(5) < .04f)
        signal.waveform.fill(0f)
        trace.advance(signal, .033f, options, true, false)
        assertFalse(trace.settled)
        repeat(85) { trace.advance(signal, .033f, options, true, false) }
        assertTrue(trace.settled)
        val live = tone()
        trace.advance(live, .033f, options, true, false)
        assertEquals(1, trace.count)
        repeat(50) { trace.advance(live, .067f, options, false, false) }
        assertTrue(trace.settled)
        trace.advance(live, .033f, options, true, false)
        live.active = false
        trace.advance(live, 0f, options, true, false)
        assertTrue(trace.settled)
    }

    @Test fun lowQualityHalvesPointsSkipsBloomAndDiscardsIncompatibleHistory() {
        val trace = PhosphorTrace()
        val signal = tone()
        repeat(8) { trace.advance(signal, .033f, options, true, false) }
        assertEquals(208, trace.points)
        assertTrue(trace.bloom)
        trace.advance(signal, .042f, options, true, true)
        assertEquals(104, trace.points)
        assertFalse(trace.bloom)
        assertEquals(1, trace.count)
        checkBounds(trace)
        trace.advance(signal, .033f, options, true, false)
        assertEquals(1, trace.count)
        checkBounds(trace)
    }

    @Test fun sensitivityAndSmoothingControlInitialDeflection() {
        fun extent(options: MusicVisualOptions): Float {
            val trace = PhosphorTrace()
            trace.advance(tone(), .033f, options, true, false)
            return trace.frame(0).maxOf { abs(it) }
        }
        assertTrue(extent(options.copy(sensitivity = .2f)) < extent(options))
        assertTrue(extent(options.copy(smoothing = 1f)) < extent(options.copy(smoothing = 0f)))
    }
}
