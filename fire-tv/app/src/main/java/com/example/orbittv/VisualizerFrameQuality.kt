package com.example.orbittv

internal class VisualizerFrameQuality(private val maximum: Int) {
    private val steps = IntArray(MusicVisual.entries.size) { maximum }
    private var mode: MusicVisual? = null
    private var average = 1f / 60f
    private var slow = 0
    private var steady = 0

    fun update(next: MusicVisual, preference: VisualQuality, frameSeconds: Float,
               targetSeconds: Float = 1f / 60f, throttled: Boolean = false): Int {
        // Express a missed frame relative to the intended cadence. Ignore deliberate idle waits.
        // A delayed TV invalidation can wait one additional display refresh before drawing.
        val interval = if (targetSeconds >= .033f) minOf(frameSeconds, targetSeconds)
            .coerceAtLeast(frameSeconds - 1f / 60f) else frameSeconds
        val sample = if (throttled) 0f else interval / (60f * targetSeconds)
        if (preference != VisualQuality.AUTO || mode != next || sample <= 0f) {
            mode = next
            average = 1f / 60f
            slow = 0
            steady = 0
        }
        if (preference != VisualQuality.AUTO) return preference.ordinal - 1
        val index = next.ordinal
        if (sample <= 0f) return steps[index]
        average += (sample - average) * .07f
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
