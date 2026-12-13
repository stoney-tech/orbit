package com.example.orbittv

internal class VisualizerFrameQuality(private val maximum: Int) {
    private val steps = IntArray(MusicVisual.entries.size) { maximum }
    private var mode: MusicVisual? = null
    private var average = 1f / 60f
    private var slow = 0
    private var steady = 0

    fun update(next: MusicVisual, preference: VisualQuality, frameSeconds: Float): Int {
        if (preference != VisualQuality.AUTO || mode != next || frameSeconds <= 0f) {
            mode = next
            average = 1f / 60f
            slow = 0
            steady = 0
        }
        if (preference != VisualQuality.AUTO) return preference.ordinal - 1
        val index = next.ordinal
        if (frameSeconds <= 0f) return steps[index]
        average += (frameSeconds - average) * .07f
        slow = if (average > .023f) slow + 1 else 0
        steady = if (average < .0185f) steady + 1 else 0
        if (slow >= 45) {
            steps[index] = (steps[index] - 1).coerceAtLeast(0)
            slow = 0
        }
        if (steady >= 240) {
            steps[index] = (steps[index] + 1).coerceAtMost(maximum)
            steady = 0
        }
        return steps[index]
    }
}
