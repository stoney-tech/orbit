package com.example.orbittv

import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** An estimate from the mixed playback signal. Pitch, chord and vocal values carry no source identity. */
internal class NebulaSignal {
    val bands = FloatArray(7)
    val notes = FloatArray(3) { -1f }
    val confidence = FloatArray(3)
    var bassNote = 0f
    var onset = 0f
    var noteOnset = 0f
    var chordChange = 0f
    var vocalActivity = 0f
    var stereo = 0f
    var intensity = 0f
    var dynamics = 0f
    var tempo = 0f
    var beatPhase = 0f
    var timeUs = 0L
    var active = false

    fun copyFrom(source: NebulaSignal) {
        source.bands.copyInto(bands)
        source.notes.copyInto(notes)
        source.confidence.copyInto(confidence)
        bassNote = source.bassNote
        onset = source.onset
        noteOnset = source.noteOnset
        chordChange = source.chordChange
        vocalActivity = source.vocalActivity
        stereo = source.stereo
        intensity = source.intensity
        dynamics = source.dynamics
        tempo = source.tempo
        beatPhase = source.beatPhase
        timeUs = source.timeUs
        active = source.active
    }

    fun silence() {
        bands.fill(0f)
        notes.fill(-1f)
        confidence.fill(0f)
        bassNote = 0f
        onset = 0f
        noteOnset = 0f
        chordChange = 0f
        vocalActivity = 0f
        stereo = 0f
        intensity = 0f
        dynamics = 0f
        tempo = 0f
        beatPhase = 0f
        timeUs = 0L
        active = false
    }
}

/** The Media3 analyser's worker owns these reusable windows and spectral history. */
internal class NebulaAnalysis {
    private val shortFft = OrbitSpectrum(shortSize)
    private val longFft = OrbitSpectrum(longSize)
    private val shortBins = FloatArray(shortSize / 2)
    private val previousBins = FloatArray(shortBins.size)
    private val longBins = FloatArray(longSize / 2)
    private val longWave = FloatArray(longSize)
    private val sustained = FloatArray(7)
    private val fast = FloatArray(7)
    private val chroma = FloatArray(12)
    private val formerChroma = FloatArray(12)
    private val bestNotes = FloatArray(3) { -1f }
    private val bestPeaks = FloatArray(3)
    private val previousNotes = IntArray(3) { -1 }
    private var vocalEstimate = 0f
    private var bassFrequency = 0f
    private var tonalChange = 0f
    private var noteEvent = 0f
    private var fluxMean = 0f
    private var hit = 0f
    private var lastHit = Long.MIN_VALUE
    private var lastFrame = 0L
    private var averageLevel = 0f
    private var beatPeriod = 0f
    private var stableBeats = 0
    private var source = Int.MIN_VALUE
    private var priorRate = 0

    fun measure(pcm: FloatArray, count: Int, rate: Int, stereo: Float, timeUs: Long,
                generation: Int, includeLong: Boolean, target: NebulaSignal) {
        if (source != generation || priorRate != rate) reset(generation, rate)
        val shortOffset = count - shortSize
        var sumSquares = 0f
        for (index in shortOffset until count) sumSquares += pcm[index] * pcm[index]
        val level = (sqrt(sumSquares / shortSize) * 2.45f).coerceIn(0f, 1f)
        val dt = if (lastFrame > 0L) ((timeUs - lastFrame) * .000001f).coerceIn(.008f, .15f) else .035f
        lastFrame = timeUs
        averageLevel += (level - averageLevel) * dt * 1.15f
        noteEvent *= (1f - dt * 4.5f).coerceAtLeast(0f)
        tonalChange *= (1f - dt * 1.8f).coerceAtLeast(0f)

        shortFft.calculate(pcm, shortBins, shortOffset)
        spectrumBands(shortBins, rate.toFloat() / shortSize, fast)
        transients(timeUs, dt, level, rate)
        if (includeLong) {
            val stride = if (rate > 64_000) 2 else 1
            val offset = count - longSize * stride
            for (i in longWave.indices) {
                val cursor = offset + i * stride
                longWave[i] = if (stride == 2) (pcm[cursor] + pcm[cursor + 1]) * .5f else pcm[cursor]
            }
            longFft.calculate(longWave, longBins)
            val hzPerBin = rate.toFloat() / (longSize * stride)
            spectrumBands(longBins, hzPerBin, sustained)
            harmonics(hzPerBin, stereo, level)
        }
        for (index in target.bands.indices) {
            // Fast treble preserves short cymbal accents. Long bass resolves separate notes below 60 Hz.
            val energy = if (index < 2) sustained[index] else maxOf(sustained[index] * .86f, fast[index])
            target.bands[index] = (energy * if (index < 2) 2.8f else 2.1f).coerceAtMost(1f)
        }
        for (index in bestNotes.indices) {
            target.notes[index] = bestNotes[index]
            target.confidence[index] = bestPeaks[index]
        }
        target.bassNote = bassFrequency
        target.onset = hit
        target.noteOnset = noteEvent
        target.chordChange = tonalChange
        target.vocalActivity = vocalEstimate * (1f - hit * .25f)
        target.stereo = stereo
        target.intensity = level
        target.dynamics = (abs(level - averageLevel) * 1.8f).coerceIn(0f, 1f)
        target.tempo = if (stableBeats >= 3 && beatPeriod > 0f) 60f / beatPeriod else 0f
        target.beatPhase = if (target.tempo > 0f && lastHit > 0) ((timeUs - lastHit) * .000001f / beatPeriod) % 1f else 0f
        target.timeUs = timeUs
        target.active = true
    }

    private fun spectrumBands(bins: FloatArray, hzPerBin: Float, result: FloatArray) {
        result.fill(0f)
        var band = 0
        for (i in 1 until bins.size) {
            val frequency = i * hzPerBin
            if (frequency < edges[0]) continue
            while (band < result.lastIndex && frequency >= edges[band + 1]) band++
            result[band] += bins[i] * bins[i]
        }
        for (i in result.indices) result[i] = sqrt(result[i] / 1.5f)
    }

    private fun transients(timeUs: Long, dt: Float, level: Float, rate: Int) {
        var flux = 0f
        for (i in 2 until shortBins.size) {
            val magnitude = sqrt(shortBins[i])
            val weight = when {
                i * rate < shortSize * 240 -> 1.5f
                i * rate > shortSize * 4500 -> .8f
                else -> 1f
            }
            flux += (magnitude - previousBins[i]).coerceAtLeast(0f) * weight
            previousBins[i] = magnitude
        }
        flux /= shortBins.size
        hit *= (1f - dt * 6.5f).coerceAtLeast(0f)
        val threshold = .0035f + fluxMean * 2.25f
        if (level > .035f && flux > threshold && (lastHit == Long.MIN_VALUE || timeUs - lastHit > 115_000L)) {
            hit = ((flux - threshold) * 22f).coerceIn(.2f, 1f)
            if (lastHit != Long.MIN_VALUE) {
                var interval = (timeUs - lastHit) * .000001f
                if (interval < .32f) interval *= 2f
                if (interval > 1.05f) interval *= .5f
                if (interval in .28f..1.05f) {
                    if (beatPeriod == 0f || abs(interval - beatPeriod) > beatPeriod * .25f) {
                        beatPeriod = interval
                        stableBeats = 1
                    } else {
                        beatPeriod += (interval - beatPeriod) * .18f
                        stableBeats = minOf(stableBeats + 1, 8)
                    }
                } else stableBeats = 0
            }
            lastHit = timeUs
        } else if (lastHit != Long.MIN_VALUE && timeUs - lastHit > 3_000_000L) stableBeats = 0
        fluxMean += (flux - fluxMean) * dt * 2f
    }

    private fun harmonics(hzPerBin: Float, stereo: Float, level: Float) {
        chroma.fill(0f)
        bestNotes.fill(-1f)
        bestPeaks.fill(0f)
        var bassPeak = 0f
        var lowFormants = 0f
        var upperFormants = 0f
        var tonalPower = 0f
        var power = 0f
        var weighting = 0f
        for (index in 2 until minOf(longBins.lastIndex, (4700f / hzPerBin).toInt())) {
            val frequency = index * hzPerBin
            val magnitude = longBins[index]
            val squared = magnitude * magnitude
            power += squared
            if (frequency in 320f..960f) lowFormants += squared
            if (frequency in 960f..3200f) upperFormants += squared
            val before = longBins[index - 1]
            val after = longBins[index + 1]
            if (magnitude < .006f || magnitude < before || magnitude <= after) continue
            val parabola = before - 2f * magnitude + after
            val delta = if (parabola < -.000001f) (.5f * (before - after) / parabola).coerceIn(-.5f, .5f) else 0f
            val pitch = (index + delta) * hzPerBin
            if (pitch in 20f..150f && magnitude > bassPeak) {
                bassPeak = magnitude
                bassFrequency = pitch
            }
            if (pitch < 42f) continue
            val note = 69f + 12f * (ln(pitch / 440f) * 1.442695f)
            val rounded = note.roundToInt()
            val chromatic = rounded % 12
            val nextHarmonic = longBins.getOrElse((pitch * 2f / hzPerBin).roundToInt()) { 0f }
            val score = squared * (1f + (nextHarmonic / magnitude).coerceAtMost(.5f))
            chroma[chromatic] += score
            weighting += score
            tonalPower += squared
            if (rounded !in 28..100) continue
            for (position in bestPeaks.indices) {
                if (score <= bestPeaks[position]) continue
                for (move in bestPeaks.lastIndex downTo position + 1) {
                    bestNotes[move] = bestNotes[move - 1]
                    bestPeaks[move] = bestPeaks[move - 1]
                }
                bestPeaks[position] = score
                bestNotes[position] = note
                break
            }
        }
        if (bassPeak == 0f) bassFrequency *= .7f
        val tone = (tonalPower / (power + .00008f) / .63f).coerceIn(0f, 1f)
        val vowelBalance = (minOf(lowFormants, upperFormants) * 3.4f / (power + .001f)).coerceIn(0f, 1f)
        val estimate = vowelBalance * tone * (1f - stereo * .8f) * (level * 2.2f).coerceAtMost(1f)
        vocalEstimate += (estimate - vocalEstimate) * .38f
        if (weighting <= .0001f) {
            bestNotes.fill(-1f)
            bestPeaks.fill(0f)
            previousNotes.fill(-1)
            return
        }
        var divergence = 0f
        for (i in chroma.indices) {
            chroma[i] /= weighting
            divergence += abs(chroma[i] - formerChroma[i])
            formerChroma[i] += (chroma[i] - formerChroma[i]) * .65f
        }
        tonalChange = maxOf(tonalChange, (divergence * .65f * tone).coerceAtMost(1f))
        for (i in bestPeaks.indices) bestPeaks[i] = (sqrt(bestPeaks[i] / weighting) * tone).coerceIn(0f, 1f)
        for (i in bestNotes.indices) {
            val note = bestNotes[i].roundToInt()
            if (note >= 0 && note !in previousNotes && bestPeaks[i] > .24f) {
                noteEvent = maxOf(noteEvent, bestPeaks[i])
            }
        }
        for (i in previousNotes.indices) previousNotes[i] = if (bestPeaks[i] > .24f) bestNotes[i].roundToInt() else -1
    }

    private fun reset(generation: Int, rate: Int) {
        source = generation
        priorRate = rate
        previousBins.fill(0f)
        formerChroma.fill(0f)
        sustained.fill(0f)
        bestNotes.fill(-1f)
        bestPeaks.fill(0f)
        vocalEstimate = 0f
        bassFrequency = 0f
        tonalChange = 0f
        noteEvent = 0f
        previousNotes.fill(-1)
        fluxMean = 0f
        hit = 0f
        lastHit = Long.MIN_VALUE
        lastFrame = 0L
        averageLevel = 0f
        beatPeriod = 0f
        stableBeats = 0
    }

    companion object {
        const val shortSize = 1024
        const val longSize = 8192
        private val edges = intArrayOf(20, 60, 150, 400, 2000, 5000, 12000)
        fun longFrames(rate: Int) = if (rate > 64_000) longSize * 2 else longSize
    }
}
