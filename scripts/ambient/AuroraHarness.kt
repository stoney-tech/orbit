package com.example.orbittv

import android.graphics.Bitmap
import android.graphics.Canvas
import java.awt.image.BufferedImage
import java.io.File
import java.lang.management.ManagementFactory
import javax.imageio.ImageIO
import kotlin.math.abs
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuroraHarness {
    private val width = 1920
    private val height = 1080
    private val secondary: Int? = 0xff9149ee.toInt()
    private val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    private val canvas = Canvas(image)
    private val clock = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean

    private fun render(renderer: TvAmbientRenderer, phase: Double, key: Int = 0xff28ccb0.toInt(), w: Int = width) {
        renderer.draw(canvas, w.toFloat(), height.toFloat(), TvAmbientStyle.AURORA,
            0xff080810.toInt(), key, secondary, false, 1f, phase)
    }

    private fun pixels() = IntArray(width * height).also {
        image.getPixels(it, 0, width, 0, 0, width, height)
    }

    @Test fun compare() {
        val folder = File(requireNotNull(System.getenv("ORBIT_AURORA_DIR")))
        folder.mkdirs()
        render(TvAmbientRenderer(), 3.25)
        val reference = pixels()
        for (mode in AuroraExperiment.entries) {
            val renderer = TvAmbientRenderer(experiment = mode)
            repeat(12) { render(renderer, it * .058) }
            val times = LongArray(5)
            val heap = LongArray(5)
            repeat(5) { batch ->
                val start = clock.currentThreadCpuTime
                val bytes = clock.currentThreadAllocatedBytes
                repeat(10) { render(renderer, (batch * 10 + it) * .058) }
                heap[batch] = clock.currentThreadAllocatedBytes - bytes
                times[batch] = clock.currentThreadCpuTime - start
            }
            render(renderer, 3.25)
            val result = pixels()
            if (mode == AuroraExperiment.OFF) check(reference.contentEquals(result))
            val max = result.indices.maxOf { i ->
                var diff = 0
                for (shift in 0..16 step 8) {
                    diff = maxOf(diff, abs((reference[i] ushr shift and 255) - (result[i] ushr shift and 255)))
                }
                diff
            }
            println("AURORA $mode ms=${times.sorted()[2] / 1e7} B=${heap.sorted()[2] / 10.0} " +
                "SSIM=${ssim(reference, result)} max=$max")
            if (mode != AuroraExperiment.OFF) {
                check(max > 0) { "Experiment did not affect output: $mode" }
                val pair = BufferedImage(width * 2, height, BufferedImage.TYPE_INT_RGB)
                pair.setRGB(0, 0, width, height, reference, 0, width)
                pair.setRGB(width, 0, width, height, result, 0, width)
                check(ImageIO.write(pair, "png", File(folder, "${mode.name.lowercase()}.png")))
            }
            // Fill and evict the original slot, including a resize. No stale palette may survive.
            repeat(5) { render(renderer, .2, 0xffe03215.toInt() + it * 100, width - it) }
            render(renderer, 3.25)
            check(result.contentEquals(pixels())) { "Stale $mode after eviction" }
        }
    }

    // Mean of non-overlapping 8x8 luma blocks, population moments, 8-bit range.
    private fun ssim(a: IntArray, b: IntArray): Double {
        fun luma(c: Int) = .299 * (c ushr 16 and 255) + .587 * (c ushr 8 and 255) + .114 * (c and 255)
        var sum = 0.0
        for (y in 0 until height step 8) for (x in 0 until width step 8) {
            var u = 0.0
            var v = 0.0
            var aa = 0.0
            var bb = 0.0
            var ab = 0.0
            for (j in 0..7) for (i in 0..7) {
                val index = (y + j) * width + x + i
                val p = luma(a[index])
                val q = luma(b[index])
                u += p
                v += q
                aa += p * p
                bb += q * q
                ab += p * q
            }
            u /= 64
            v /= 64
            sum += (2 * u * v + 6.5025) * (2 * (ab / 64 - u * v) + 58.5225) /
                ((u * u + v * v + 6.5025) * (aa / 64 - u * u + bb / 64 - v * v + 58.5225))
        }
        return sum / (width * height / 64)
    }
}
