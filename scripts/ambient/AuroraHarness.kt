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

    private data class Palette(val name: String, val base: Int, val key: Int, val other: Int?, val follow: Boolean)

    private fun palettes() = buildList {
        for (theme in TvTheme.entries) {
            add(Palette(theme.name, theme.backdrop, theme.accent, null, true))
            for (spectrum in TvSpectrum.entries) {
                val rgb = TvColorSettings(theme = theme, rgbEnabled = true, spectrum = spectrum)
                for (angle in listOf(0, 120, 240)) {
                    add(Palette("$theme-$spectrum-$angle", theme.backdrop, rgb.withPhase(angle.toDouble()), null, true))
                }
            }
            add(Palette("$theme-single", theme.backdrop, theme.accent, null, false))
            add(Palette("$theme-dual", theme.backdrop, theme.accent, theme.accent xor 0xffffff, false))
        }
        val base = 0xff080810.toInt()
        val defaults = TvColorSettings()
        add(Palette("default-single", base, defaults.primary, null, false))
        add(Palette("default-dual", base, defaults.primary, defaults.secondary, false))
        add(Palette("original", base, 0xff28ccb0.toInt(), secondary, false))
        add(Palette("black-white", base, 0xff000000.toInt(), -1, false))
        add(Palette("white-black", base, -1, 0xff000000.toInt(), false))
        add(Palette("red-blue", base, 0xffff0000.toInt(), 0xff0000ff.toInt(), false))
        add(Palette("custom-accent", base, 0xff808080.toInt(), null, true))
    }

    private inner class Surface(val w: Int, val h: Int) {
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val target = Canvas(bitmap)
        fun draw(r: TvAmbientRenderer, p: Palette, phase: Double) {
            r.draw(target, w.toFloat(), h.toFloat(), TvAmbientStyle.AURORA, p.base, p.key, p.other, p.follow, 1f, phase)
        }
        fun read(out: IntArray) = bitmap.getPixels(out, 0, w, 0, 0, w, h)
    }

    // Keep the pixel sweep and compulsory-miss benchmark on A, independent of host speed.
    private fun activeTint(): TvAmbientRenderer {
        var now = 0L
        return TvAmbientRenderer(experiment = AuroraExperiment.CACHED_TINT,
            clock = AuroraClock { now += 250_000_000L; now })
    }

    // Use identical prebuilt inputs. Pixel reads, comparisons and reflection stay outside timed loops.
    private fun benchmark(s: Surface, label: String, cycle: List<Palette>) {
        val renderers = arrayOf(TvAmbientRenderer(), activeTint())
        val times = Array(2) { LongArray(5) }
        val heap = Array(2) { LongArray(5) }
        repeat(12) { i -> for (r in renderers) s.draw(r, cycle[i % cycle.size], i * .058) }
        repeat(5) { batch ->
            repeat(2) { order ->
                val index = (order + batch) % 2
                val start = clock.currentThreadCpuTime
                val before = clock.currentThreadAllocatedBytes
                repeat(10) {
                    val frame = 12 + batch * 10 + it
                    s.draw(renderers[index], cycle[frame % cycle.size], frame * .058)
                }
                heap[index][batch] = clock.currentThreadAllocatedBytes - before
                times[index][batch] = clock.currentThreadCpuTime - start
            }
        }
        for (i in renderers.indices) {
            val name = if (i == 0) "OFF" else "A"
            println("BENCH ${s.w} $label $name ms=${times[i].sorted()[2] / 1e7} " +
                "B=${heap[i].sorted()[2] / 10.0} peakBatchB=${heap[i].max() / 10.0}")
        }
    }

    private fun cached(r: TvAmbientRenderer): List<Bitmap> {
        val slots = r.javaClass.getDeclaredField("palettes").apply { isAccessible = true }.get(r) as Array<*>
        return slots.mapNotNull { slot ->
            slot!!.javaClass.getDeclaredField("baked").apply { isAccessible = true }.get(slot) as Bitmap?
        }
    }

    @Test fun stressFallbackAndRecovery() {
        val gate = AuroraChurn()
        gate.update(0, true)
        for (i in 1..32) {
            gate.update(i * 125_000_000L, true)
            check(!gate.fallback)
        }
        gate.update(4_100_000_000L, true)
        check(gate.fallback)
        gate.update(4_599_999_999L, false)
        check(gate.fallback)
        gate.update(4_600_000_000L, false)
        check(!gate.fallback)

        val s = Surface(640, 360)
        val a = IntArray(s.w * s.h)
        val b = IntArray(a.size)
        val colors = palettes()
        var now = 0L
        val r = TvAmbientRenderer(experiment = AuroraExperiment.CACHED_TINT, clock = AuroraClock { now })
        repeat(9) { i ->
            now = i * 50_000_000L
            s.draw(r, colors[i], 1.0)
        }
        val slots = cached(r)
        val generations = slots.map { it.generationId }
        check(slots.size == 4)
        for (i in 9..24) {
            now = i * 50_000_000L
            s.draw(r, colors[i], 1.0)
            s.read(a)
            s.draw(TvAmbientRenderer(), colors[i], 1.0)
            s.read(b)
            check(a.contentEquals(b))
        }
        check(slots.map { it.generationId } == generations)
        now += 500_000_000L
        s.draw(r, colors[24], 1.0)
        s.read(a)
        s.draw(activeTint(), colors[24], 1.0)
        s.read(b)
        check(a.contentEquals(b) && cached(r) == slots && slots.map { it.generationId } != generations)
    }

    @Test fun stress() {
        check(clock.isThreadAllocatedMemoryEnabled && clock.isThreadCpuTimeEnabled)
        val colors = palettes()
        val original = colors.single { it.name == "original" }
        for (w in listOf(640, 1920, 3840)) {
            val surface = Surface(w, w * 9 / 16)
            try {
                benchmark(surface, "steady", listOf(original))
                if (w == 640) continue
                val fixed = colors.filter { p -> TvTheme.entries.any { it.name == p.name } }
                benchmark(surface, "hits", fixed)
                benchmark(surface, "evict", fixed + original)
                comparePalettes(surface, colors)
            } finally {
                surface.bitmap.recycle()
            }
        }
    }

    // Keep in sync with the color picker's quick choices in OrbitTvAppearance.
    @Test fun stressSwatches() {
        val quick = listOf("Emerald" to TvTheme.EMERALD.accent, "Blue" to 0xff63a2fa.toInt(),
            "Purple" to 0xffa278ee.toInt(), "Rose" to TvTheme.ROSE.accent,
            "Amber" to TvTheme.AMBER.accent, "Silver" to 0xffcdd9e5.toInt())
        val colors = buildList {
            val base = TvTheme.EMERALD.backdrop
            for ((name, key) in quick) add(Palette("accent-$name", base, key, null, true))
            for ((name, key) in quick) {
                add(Palette("single-$name", base, key, null, false))
                for ((other, value) in quick) add(Palette("pair-$name-$other", base, key, value, false))
            }
        }
        for (w in listOf(1920, 3840)) {
            val surface = Surface(w, w * 9 / 16)
            try {
                comparePalettes(surface, colors)
            } finally {
                surface.bitmap.recycle()
            }
        }
    }

    private fun comparePalettes(s: Surface, colors: List<Palette>) {
        val ref = TvAmbientRenderer()
        val test = activeTint()
        val a = IntArray(s.w * s.h)
        val b = IntArray(a.size)
        var count = 0
        for (phase in listOf(0.0, 3.25, 15.75)) {
            for (p in colors) {
                s.draw(ref, p, phase)
                s.read(a)
                s.draw(test, p, phase)
                s.read(b)
                var max = 0
                for (i in a.indices) {
                    if (a[i] == b[i]) continue
                    for (shift in 0..16 step 8) {
                        max = maxOf(max, abs((a[i] ushr shift and 255) - (b[i] ushr shift and 255)))
                    }
                }
                val score = ssim(a, b, s.w, s.h)
                println("PAIR ${s.w} ${p.name} $phase SSIM=$score max=$max")
                count++
            }
        }
        // Revisit the first four FIFO entries, then require a fresh tint in the same buffer.
        val fresh = activeTint()
        val keys = colors.take(5)
        for (p in keys.take(4)) s.draw(fresh, p, 1.0)
        val full = cached(fresh)
        check(full.distinct().size == 4)
        for (p in keys.take(4)) s.draw(fresh, p, 2.0)
        check(cached(fresh) == full)
        val generation = full.first().generationId
        s.draw(fresh, keys.last(), 1.0)
        check(cached(fresh) == full && generation != full.first().generationId)
        s.draw(fresh, keys.first(), 2.0)
        s.read(a)
        s.draw(activeTint(), keys.first(), 2.0)
        s.read(b)
        check(a.contentEquals(b))
        check(cached(fresh) == full)
        val live = cached(test)
        check(live.size == 4 && cached(ref).isEmpty())
        println("VERIFIED ${s.w} pairs=$count bytes=${live.sumOf { it.allocationByteCount }}")
    }

    // Mean of non-overlapping 8x8 luma blocks, population moments, 8-bit range.
    private fun ssim(a: IntArray, b: IntArray, width: Int = this.width, height: Int = this.height): Double {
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
