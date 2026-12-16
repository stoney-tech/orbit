package com.example.orbittv

import android.graphics.*
import java.lang.management.ManagementFactory
import org.junit.Assert.assertArrayEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** TV only. Timings describe synchronous raster draws, excluding texture upload and GPU work. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackdropHarness {
    private val clock = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
    private val image = Bitmap.createBitmap(640, 360, Bitmap.Config.ARGB_8888)
    private val paint = TvAmbientRenderer()
    private val base = 0xff080810.toInt()
    private val key = 0xff28ccb0.toInt()
    private val layers = LongArray(7)
    private var calls = 0
    private var timing = false
    private val target = object : Canvas(image) {
        override fun drawRect(l: Float, t: Float, r: Float, b: Float, p: Paint) {
            val start = if (timing) clock.currentThreadCpuTime else 0L
            super.drawRect(l, t, r, b, p)
            if (timing) layers[calls] += clock.currentThreadCpuTime - start
            calls++
        }
        override fun drawBitmap(b: Bitmap, src: Rect?, dst: RectF, p: Paint?) {
            val start = if (timing) clock.currentThreadCpuTime else 0L
            super.drawBitmap(b, src, dst, p)
            if (timing) layers[calls] += clock.currentThreadCpuTime - start
            calls++
        }
        override fun drawCircle(x: Float, y: Float, radius: Float, p: Paint) {
            super.drawCircle(x, y, radius, p)
            calls++
        }
    }

    private fun frame(style: TvAmbientStyle, color: Int, phase: Double) {
        calls = 0
        paint.draw(target, 640f, 360f, style, base, color, null, false, 1f, phase)
    }

    @Test fun auroraLayers() {
        val style = TvAmbientStyle.AURORA
        repeat(30) { frame(style, key, it * .058) }
        timing = true
        val samples = Array(7) { LongArray(5) }
        repeat(5) { batch ->
            layers.fill(0)
            repeat(20) {
                frame(style, key, (batch * 20 + it) * .058)
                check(calls == 7)
            }
            for (i in layers.indices) samples[i][batch] = layers[i] / 20
        }
        println("LAYERS ns=" + samples.joinToString(",") { it.sorted()[2].toString() })
    }

    @Test fun paletteCost() {
        check(clock.isThreadAllocatedMemoryEnabled && clock.isThreadCpuTimeEnabled)
        for (style in listOf(TvAmbientStyle.AURORA, TvAmbientStyle.CLOUD_DRIFT, TvAmbientStyle.ORBITAL_WAVES,
            TvAmbientStyle.STARFIELD, TvAmbientStyle.STATIC_GRADIENT, TvAmbientStyle.VELVET_NEBULA)) {
            for (cycle in intArrayOf(1, 4, 150)) {
                fun render(i: Int) = frame(style, key xor ((i % cycle) * 0x10307), i * .058)
                repeat(30) { render(it) }
                val cpu = LongArray(5)
                val heap = DoubleArray(5)
                repeat(5) { batch ->
                    val start = clock.currentThreadCpuTime
                    val bytes = clock.currentThreadAllocatedBytes
                    repeat(20) { render(30 + batch * 20 + it) }
                    heap[batch] = (clock.currentThreadAllocatedBytes - bytes) / 20.0
                    cpu[batch] = (clock.currentThreadCpuTime - start) / 20
                }
                println("PALETTE $style $cycle ns=${cpu.sorted()[2]} B=${heap.sorted()[2]} calls=$calls")
            }
        }
    }

    @Test fun switchingAndEvictionMatchFreshRenderers() {
        val actual = IntArray(640 * 360)
        val expected = IntArray(actual.size)
        var checksum = 1
        for (style in TvAmbientStyle.entries) {
            for (i in intArrayOf(0, 1, 2, 3, 0, 4, 5, 6, 1, 1, 7, 0)) {
                fun render(renderer: TvAmbientRenderer, pixels: IntArray): Int {
                    image.eraseColor(0)
                    calls = 0
                    renderer.draw(target, if (i == 5) 480f else 640f, 360f, style, base + i % 2,
                        key + i % 3, if (i == 4) -1 else null, i == 3, if (i == 7) .3f else 1f, .75)
                    image.getPixels(pixels, 0, 640, 0, 0, 640, 360)
                    return calls
                }
                val count = render(paint, actual)
                check(render(TvAmbientRenderer(), expected) == count)
                assertArrayEquals("$style case $i", expected, actual)
                checksum = 31 * checksum + actual.contentHashCode() + count
            }
        }
        // API 34 native Canvas reference from abb134f, including draw counts.
        check(checksum == -712185853) { "Backdrop pixels or counts changed: $checksum" }
        println("SWITCH pixels=$checksum")
    }
}
