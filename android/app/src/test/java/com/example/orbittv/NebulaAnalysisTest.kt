package com.example.orbittv

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NebulaAnalysisTest {
    @Test fun separatesSubBassNotesAcrossNativeSampleRates() {
        for (rate in listOf(44_100,48_000,96_000)) {
            val analyzer = NebulaAnalysis()
            val output = NebulaSignal()
            for (frequency in listOf(29.0,46.0)) {
                val wave = tones(rate, frequency to .64)
                analyzer.measure(wave, wave.size, rate, 0f, 1_000_000L, frequency.toInt(), true, output)
                assertTrue(output.bands[0] > output.bands[1] * 3f)
                assertTrue(abs(output.bassNote - frequency) < 2.0)
            }
        }
    }

    @Test fun identifiesPitchesAndTracksAChangedChord() {
        val rate = 48_000
        val analyzer = NebulaAnalysis()
        val output = NebulaSignal()
        val minor = tones(rate, 220.0 to .34, 261.626 to .28, 329.628 to .26)
        repeat(5) { i -> analyzer.measure(minor, minor.size, rate, 0f, 1_000_000L + 120_000L * i, 1, true, output) }
        assertTrue(output.confidence.all { it > .16f })
        for (note in listOf(57f,60f,64f)) assertTrue(output.notes.any { abs(it - note) < .45f })
        assertTrue(output.bands[2] > output.bands[1])
        val major = tones(rate, 220.0 to .28, 277.183 to .39, 329.628 to .26)
        analyzer.measure(major, major.size, rate, .3f, 1_650_000L, 1, true, output)
        assertTrue(output.notes.any { abs(it - 61f) < .45f })
        assertTrue(output.noteOnset > .24f)
        assertTrue(output.chordChange > .12f)
        assertEquals(.3f, output.stereo, .001f)
    }

    @Test fun distinguishesAFormantEstimateAndAccompanimentFromSilence() {
        val rate = 48_000
        val analyzer = NebulaAnalysis()
        val output = NebulaSignal()
        val vowels = tones(rate, 240.0 to .30, 480.0 to .16, 720.0 to .17, 1440.0 to .144, 1920.0 to .12)
        repeat(6) { index -> analyzer.measure(vowels, vowels.size, rate, .06f, 1_000_000L + index*120_000L, 2, true, output) }
        val estimate = output.vocalActivity
        assertTrue(estimate > .12f)
        repeat(6) { index -> analyzer.measure(vowels, vowels.size, rate, .85f, 2_000_000L + index*120_000L, 2, true, output) }
        assertTrue(output.vocalActivity < estimate * .6f)
        val silence = FloatArray(vowels.size)
        analyzer.measure(silence, silence.size, rate, 0f, 3_000_000L, 3, true, output)
        assertEquals(0f, output.vocalActivity, .0001f)
        assertEquals(0f, output.intensity, .0001f)
        assertTrue(output.notes.all { it == -1f } && output.bands.all { it == 0f })
    }

    @Test fun separatesPercussionFromSustainedMusicAndEstimatesTempo() {
        val rate = 48_000
        val analyzer = NebulaAnalysis()
        val output = NebulaSignal()
        val still = FloatArray(NebulaAnalysis.shortSize)
        val burst = FloatArray(still.size)
        var random = 91
        for (i in burst.indices) {
            random = random * 1_103_515_245 + 12_345
            burst[i] = (((random ushr 16) and 0x7fff) / 16384f - 1f) * .6f
        }
        var time = 1_000_000L
        repeat(9) {
            analyzer.measure(burst, burst.size, rate, .4f, time, 5, false, output)
            assertTrue(output.onset > .23f)
            repeat(12) {
                time += 40_000L
                analyzer.measure(still, still.size, rate, 0f, time, 5, false, output)
            }
            time += 20_000L
        }
        assertTrue(output.onset < .1f)
        assertEquals(120f, output.tempo, 8f)
    }

    @Test fun aSweepTraversesMidsPresenceTrebleAndAir() {
        val rate = 48_000
        val analyzer = NebulaAnalysis()
        val output = NebulaSignal()
        val block = FloatArray(NebulaAnalysis.shortSize)
        val measured = mutableListOf<Int>()
        val slope = 14_000.0
        for (part in 0 until rate / block.size) {
            for (i in block.indices) {
                val t = (part * block.size + i).toDouble() / rate
                block[i] = (.43 * sin(2.0 * PI * (500.0 * t + .5 * slope * t * t))).toFloat()
            }
            analyzer.measure(block, block.size, rate, 0f, 1_000_000L + part * 21_333L, 6, false, output)
            if (part in listOf(2, 10, 21, 42)) measured += output.bands.indices.maxBy { output.bands[it] }
        }
        assertEquals(listOf(3, 4, 5, 6), measured)
    }

    @Test fun usesAContinuousClockAndAllowsAStationaryCamera() {
        val signal = NebulaSignal().apply {
            bands[0] = .7f
            intensity = .7f
            onset = .8f
            timeUs = 1_000_000L
        }
        val slow = NebulaMotion()
        val fast = NebulaMotion()
        val settings = NebulaTuning(stationaryCamera = true)
        repeat(60) { slow.advance(signal, 1f/60f, 0xff62dfbf.toInt(), true, settings) }
        repeat(120) { fast.advance(signal, 1f/120f, 0xff62dfbf.toInt(), true, settings) }
        assertEquals(slow.phase, fast.phase, .002)
        assertTrue(slow.frame.camera.all { it == 0f })
        assertTrue(slow.frame.lowBands[0] > .6f)
        val phase = slow.phase
        repeat(12) { slow.advance(signal, .016f, 0xff62dfbf.toInt(), false, settings) }
        assertEquals(phase, slow.phase, .000001)
        assertTrue(slow.frame.rhythm[0] <= .38f)
    }

    private fun tones(rate: Int, vararg parts: Pair<Double,Double>) =
        FloatArray(NebulaAnalysis.longFrames(rate)) { index ->
            parts.sumOf { (frequency, gain) -> gain * sin(2 * PI * frequency * index / rate) }.toFloat()
        }
}
