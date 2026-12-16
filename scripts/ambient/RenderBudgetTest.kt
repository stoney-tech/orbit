package com.example.orbittv

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import java.lang.management.ManagementFactory
import kotlin.math.sin
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Host JVM heap only. No timing thresholds or production instrumentation. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RenderBudgetTest {
    private val canvas = Canvas(Bitmap.createBitmap(320, 180, Bitmap.Config.ARGB_8888))
    private val color = 0xff28ccb0.toInt()
    private val options = MusicVisualOptions(quality = VisualQuality.HIGH)
    private val signal = OrbitMusicSignal().apply {
        sampleRate = 48000
        active = true
        bass = .6f
        for (i in waveform.indices) waveform[i] = sin(i * .08).toFloat()
    }

    // Inline the loop so the measurement itself doesn't box frame numbers.
    // Main allocates ~9.6 B/frame even amortized over clean rows, and 48+ for scope.
    private inline fun assertBudget(label: String, draw: (Int) -> Unit) {
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        check(bean.isThreadAllocatedMemoryEnabled)
        repeat(180) { draw(it) }
        val samples = LongArray(5)
        for (batch in samples.indices) {
            val start = bean.currentThreadAllocatedBytes
            repeat(30) { draw(batch * 30 + it) }
            samples[batch] = bean.currentThreadAllocatedBytes - start
        }
        samples.sort()
        val bytes = samples[2] / 30.0
        println("$label median JVM bytes/frame=$bytes")
        check(bytes in 0.0..2.0) { "$label allocated $bytes B/frame, budget 2 B/frame" }
    }

    private fun drawLines(lines: OrbitMusicVisuals) {
        lines.draw(canvas, 320f, 180f, color, MusicVisual.LINES, signal, .033f, options, true)
    }

    @Test fun fallingLinesRebuildsRowsWithinBudget() {
        val lines = OrbitMusicVisuals(1f, true)
        assertBudget("Falling Lines") { drawLines(lines) }
    }

    @Test fun inlineTraceWithinBudget() {
        val scope = OrbitScopeVisual(1f, true)
        assertBudget("Inline trace") {
            scope.draw(canvas, 320f, 180f, color, signal, .033f, options, true, true)
        }
    }

    @Test fun inlineAccentChangesWithinBudget() {
        val scope = OrbitScopeVisual(1f, true)
        assertBudget("Inline accent") {
            scope.draw(canvas, 320f, 180f, color + it, signal, .033f, options, true, true)
        }
    }

    // Count direct renderer calls only. Android can implement clear via a zero-radius set.
    private class ShadowCounter : Paint() {
        var sets = 0
        var clears = 0
        override fun setShadowLayer(radius: Float, dx: Float, dy: Float, color: Int) {
            check(radius > 0f)
            sets++
        }
        override fun clearShadowLayer() { clears++ }
    }

    @Test fun softwareGlowSetsAndClearsOncePerFrame() {
        val lines = OrbitMusicVisuals(1f, true)
        val brush = ShadowCounter()
        OrbitMusicVisuals::class.java.getDeclaredField("stroke").apply {
            isAccessible = true
            set(lines, brush)
        }
        repeat(30) { frame ->
            brush.sets = 0
            brush.clears = 0
            drawLines(lines)
            check(brush.sets == 1 && brush.clears == 1) {
                "frame=$frame setShadowLayer=${brush.sets} clearShadowLayer=${brush.clears}, expected 1 each"
            }
        }
    }
}
