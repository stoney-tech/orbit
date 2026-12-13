package com.example.orbittv

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Reusable radix-2 FFT. One worker owns an instance. */
internal class OrbitSpectrum(private val length: Int = size, webAudio: Boolean = false) {
    private val real = FloatArray(length)
    private val imaginary = FloatArray(length)
    private val weights = FloatArray(length) {
        if (webAudio) (.42 - .5 * cos(2 * PI * it / length) + .08 * cos(4 * PI * it / length)).toFloat()
        else (.5 - .5 * cos(2 * PI * it / (length - 1))).toFloat()
    }
    private val scale = (if (webAudio) 1f else 4f) / length
    private val shift = 32 - Integer.numberOfTrailingZeros(length)
    private val cosine = FloatArray(length / 2) { cos(-2 * PI * it / length).toFloat() }
    private val sine = FloatArray(length / 2) { sin(-2 * PI * it / length).toFloat() }

    fun calculate(wave: FloatArray, bins: FloatArray, offset: Int = 0) {
        for (i in 0 until length) real[Integer.reverse(i) ushr shift] = wave[offset + i] * weights[i]
        imaginary.fill(0f)
        var span = 2
        while (span <= length) {
            val half = span / 2
            val stride = length / span
            for (start in 0 until length step span) {
                for (i in 0 until half) {
                    val left = start + i
                    val right = left + half
                    val twiddle = i * stride
                    val re = real[right] * cosine[twiddle] - imaginary[right] * sine[twiddle]
                    val im = real[right] * sine[twiddle] + imaginary[right] * cosine[twiddle]
                    real[right] = real[left] - re
                    imaginary[right] = imaginary[left] - im
                    real[left] += re
                    imaginary[left] += im
                }
            }
            span *= 2
        }
        for (i in bins.indices) bins[i] = sqrt(real[i] * real[i] + imaginary[i] * imaginary[i]) * scale
    }

    companion object {
        const val size = 512
    }
}
