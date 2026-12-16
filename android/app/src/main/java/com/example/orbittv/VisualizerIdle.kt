package com.example.orbittv

/** Gate on playback PCM before 8-bit waveform quantization. A pause supplies zero. */
internal class VisualizerIdle {
    private var quietSince = -1L
    var idle = false
        private set

    fun update(now: Long, rms: Float): Boolean {
        if (rms >= .003f || (quietSince < 0 && rms > .001f)) {
            quietSince = -1L
            idle = false
        } else {
            if (quietSince < 0) quietSince = now
            idle = now - quietSince >= 3000L
        }
        return idle
    }
}

internal fun clearFallingHistory(wave: FloatArray, history: Array<FloatArray>, dirty: BooleanArray) {
    wave.fill(0f)
    for (row in history) row.fill(0f)
    dirty.fill(true)
}
