package com.example.orbittv

import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.pow

/** The mutable, reusable snapshot accompanies the existing PCM/FFT result. */
internal class ReactiveAudioFrame {
    val bands = FloatArray(6)
    val spectrum = FloatArray(OrbitReactiveCore.reactiveSpectrumSize)
    var epoch = -1
    var positionUs = 0L
    var captureNanos = 0L
    var sampleRate = 0
    var available = false
    var rms = 0f
    var peak = 0f
    var flux = 0f
    var onset = 0f

    fun current(now: Long) = available && now - captureNanos in 0L..350_000_000L

    fun copyFrom(source: ReactiveAudioFrame) {
        source.bands.copyInto(bands)
        source.spectrum.copyInto(spectrum)
        epoch = source.epoch
        positionUs = source.positionUs
        captureNanos = source.captureNanos
        sampleRate = source.sampleRate
        available = source.available
        rms = source.rms
        peak = source.peak
        flux = source.flux
        onset = source.onset
    }

    fun clear() {
        bands.fill(0f)
        spectrum.fill(0f)
        epoch = -1
        available = false
        rms = 0f
        peak = 0f
        flux = 0f
        onset = 0f
        captureNanos = 0L
    }
}

/** Six band envelopes and a compact logarithmic spectrum, from the one legacy FFT calculation. */
internal class ReactiveAudioFeatures(private val fftSize: Int = WebsiteXboxMath.xboxFftSize) {
    private val edges = intArrayOf(OrbitReactiveCore.reactiveSubBassHz, OrbitReactiveCore.reactiveBassHz,
        OrbitReactiveCore.reactiveLowMidHz, OrbitReactiveCore.reactiveMidHz, OrbitReactiveCore.reactiveUpperMidHz,
        OrbitReactiveCore.reactiveTrebleHz, OrbitReactiveCore.reactiveTopHz)
    private val attack = floatArrayOf(OrbitReactiveCore.reactiveSubBassAttack, OrbitReactiveCore.reactiveBassAttack,
        OrbitReactiveCore.reactiveLowMidAttack, OrbitReactiveCore.reactiveMidAttack, OrbitReactiveCore.reactiveUpperMidAttack,
        OrbitReactiveCore.reactiveTrebleAttack)
    private val release = floatArrayOf(OrbitReactiveCore.reactiveSubBassRelease, OrbitReactiveCore.reactiveBassRelease,
        OrbitReactiveCore.reactiveLowMidRelease, OrbitReactiveCore.reactiveMidRelease, OrbitReactiveCore.reactiveUpperMidRelease,
        OrbitReactiveCore.reactiveTrebleRelease)
    private val bandMap = IntArray(fftSize / 2)
    private val spectrumMap = IntArray(fftSize / 2)
    private val hasBin = BooleanArray(OrbitReactiveCore.reactiveSpectrumSize)
    private val centerBin = FloatArray(hasBin.size)
    private val rawBands = FloatArray(6)
    private val rawSpectrum = FloatArray(hasBin.size)
    private val previous = FloatArray(hasBin.size)
    private val envelope = FloatArray(6)
    private val spatial = FloatArray(hasBin.size)
    private var reference = OrbitReactiveCore.reactiveReference
    private var lastRate = 0
    private var lastEpoch = -1
    private var lastPosition = -1L
    private var lastCaptureNanos = 0L
    private var onset = 0f

    fun measure(magnitude: FloatArray, rate: Int, epoch: Int, positionUs: Long, rms: Float, peak: Float,
                now: Long, output: ReactiveAudioFrame) {
        if (rate <= 0 || magnitude.size != bandMap.size) {
            output.clear()
            return
        }
        val rateChanged = rate != lastRate
        if (rateChanged) prepareBins(rate)
        val mediaDelta = positionUs - lastPosition
        val captureDelta = now - lastCaptureNanos
        val discontinuity = rateChanged || epoch != lastEpoch || mediaDelta < 0L || mediaDelta > 350_000L ||
            captureDelta < 0L || captureDelta > 350_000_000L
        lastCaptureNanos = now
        val dt = if (discontinuity) 1f / 60f else (mediaDelta / 1e6f).coerceIn(0f, .2f)
        lastEpoch = epoch
        lastPosition = positionUs
        rawBands.fill(0f)
        rawSpectrum.fill(0f)
        var highest = 0f
        val level = if (rms.isFinite()) rms.coerceIn(0f, 1f) else 0f
        val quiet = level < .001f
        if (!quiet) {
            for (index in 1 until magnitude.size) {
                val value = magnitude[index].finiteMagnitude()
                val band = bandMap[index]
                if (band >= 0) rawBands[band] = maxOf(rawBands[band], value)
                val spatialBin = spectrumMap[index]
                if (spatialBin >= 0) {
                    rawSpectrum[spatialBin] = maxOf(rawSpectrum[spatialBin], value)
                    highest = maxOf(highest, value)
                }
            }
            // Log buckets narrower than one FFT bin use a bounded interpolation of their neighbours.
            // Broad band energies keep their measured bin ranges, so an empty band stays zero.
            for (index in rawSpectrum.indices) {
                if (hasBin[index]) continue
                val centre = centerBin[index]
                if (centre < 1f || centre > magnitude.lastIndex) continue
                val floor = centre.toInt()
                val left = magnitude[floor].finiteMagnitude()
                val right = magnitude[minOf(magnitude.lastIndex, floor + 1)].finiteMagnitude()
                rawSpectrum[index] = left + (right - left) * (centre - floor)
            }
        }
        val targetReference = maxOf(OrbitReactiveCore.reactiveReference, highest * 1.25f)
        if (discontinuity) {
            envelope.fill(0f)
            spatial.fill(0f)
            reference = targetReference
            onset = 0f
        } else if (!quiet) {
            val tau = if (targetReference > reference) .08f else 2f
            reference = OrbitReactiveCore.reactiveFollow(reference, targetReference, dt, tau)
        }
        val gain = (1f / reference).coerceIn(OrbitReactiveCore.reactiveMinGain, OrbitReactiveCore.reactiveMaxGain.toFloat())
        for (bin in rawBands.indices) {
            val target = OrbitReactiveCore.reactiveAmplitude(rawBands[bin], gain)
            envelope[bin] = OrbitReactiveCore.reactiveFollow(envelope[bin], target, dt,
                if (target > envelope[bin]) attack[bin] else release[bin])
            output.bands[bin] = envelope[bin]
        }
        var flux = 0f
        for (bin in rawSpectrum.indices) {
            val raw = rawSpectrum[bin]
            if (!discontinuity && !quiet) flux += maxOf(0f, raw - previous[bin])
            previous[bin] = raw
            val target = OrbitReactiveCore.reactiveAmplitude(raw, gain)
            spatial[bin] = OrbitReactiveCore.reactiveFollow(spatial[bin], target, dt,
                if (target > spatial[bin]) .035f else .16f)
            output.spectrum[bin] = spatial[bin]
        }
        // Flux compares raw magnitudes, rather than gain-adjusted values, to avoid artificial onsets from gain changes.
        val normalizedFlux = (flux * gain / rawSpectrum.size).coerceIn(0f, 1f)
        onset = if (discontinuity) 0f else OrbitReactiveCore.reactiveFollow(onset,
            (normalizedFlux * 5f).coerceAtMost(1f), dt, if (normalizedFlux * 5f > onset) .022f else .13f)
        output.epoch = epoch
        output.positionUs = positionUs
        output.captureNanos = now
        output.sampleRate = rate
        output.available = true
        output.rms = level
        output.peak = peak.finiteMagnitude()
        output.flux = normalizedFlux
        output.onset = onset
    }

    private fun Float.finiteMagnitude() = if (isFinite()) coerceIn(0f, 1f) else 0f

    private fun prepareBins(rate: Int) {
        lastRate = rate
        hasBin.fill(false)
        val binHz = rate.toFloat() / fftSize
        val low = edges.first().toFloat()
        val high = edges.last().toFloat()
        val logSpan = ln(high / low)
        bandMap.fill(-1)
        spectrumMap.fill(-1)
        for (index in 1 until bandMap.size) {
            val hz = index * binHz
            if (hz < low || hz >= high) continue
            for (band in rawBands.indices) {
                if (hz >= edges[band] && hz < edges[band + 1]) {
                    bandMap[index] = band
                    break
                }
            }
            val bucket = floor(ln(hz / low) / logSpan * rawSpectrum.size).toInt().coerceIn(0, rawSpectrum.lastIndex)
            spectrumMap[index] = bucket
            hasBin[bucket] = true
        }
        for (index in centerBin.indices) centerBin[index] = low * (high / low).pow((index + .5f) / centerBin.size) / binHz
    }
}
