package com.example.orbittv

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import java.io.File
import java.lang.management.ManagementFactory
import java.util.concurrent.locks.LockSupport
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Real-time host run. The three original 112x80 placements share one source each frame. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuroraCycleTest {
    private class Probe(image: Bitmap) : Canvas(image) {
        val buffers = arrayOfNulls<Bitmap>(4)
        var created = 0
        var originalDraws = 0
        var placements = 0
        override fun drawBitmap(b: Bitmap, src: Rect?, dst: RectF, p: Paint?) {
            if (b.width == 112 && b.height == 80) {
                placements++
                if (p?.colorFilter != null) {
                    originalDraws++
                } else if (buffers.none { it === b }) {
                    check(b.allocationByteCount == 35840)
                    buffers[created++ % 4] = b
                }
            }
            super.drawBitmap(b, src, dst, p)
        }
    }

    @Test fun rgbMinutes() {
        val matrix = System.getenv("ORBIT_AURORA_MATRIX") == "1"
        if (!matrix) {
            measure(640, 18, AuroraExperiment.CACHED_TINT)
            return
        }
        for (width in intArrayOf(640, 1920)) {
            val modes = listOf(AuroraExperiment.OFF, AuroraExperiment.CACHED_TINT)
            for (period in intArrayOf(18, 45)) {
                for (mode in if (period == 18) modes else modes.reversed()) {
                    measure(width, period, mode)
                }
            }
        }
    }

    private fun measure(width: Int, period: Int, mode: AuroraExperiment) {
        val height = width * 9 / 16
        val fps = if (width == 640) 30 else 10
        val frames = fps * 60
        val settings = TvColorSettings(rgbEnabled = true, cycleSeconds = period)
        val colors = IntArray(frames) { settings.withPhase(it * 360.0 / fps / period) }
        val changes = (1 until frames).count { colors[it] != colors[it - 1] }
        val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val target = Probe(output)
        val renderer = TvAmbientRenderer(experiment = mode)
        fun draw(i: Int) = renderer.draw(target, width.toFloat(), height.toFloat(), TvAmbientStyle.AURORA,
            settings.theme.backdrop, colors[i], null, true, 1f, i.toDouble() / fps)
        val clock = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        check(clock.isThreadAllocatedMemoryEnabled && clock.isThreadCpuTimeEnabled)
        val beans = ManagementFactory.getGarbageCollectorMXBeans()
        val durations = LongArray(frames)
        val runtime = ManagementFactory.getRuntimeMXBean()
        repeat(60) { draw(0) }
        target.placements = 0
        target.originalDraws = 0
        val initial = target.created
        val gc = beans.sumOf { it.collectionCount }
        var cpu = 0L
        var heap = 0L
        val from = runtime.uptime
        val start = System.nanoTime()
        for (i in 0 until frames) {
            val due = start + i * 1_000_000_000L / fps
            while (System.nanoTime() < due) LockSupport.parkNanos(due - System.nanoTime())
            val t = System.nanoTime()
            val c = clock.currentThreadCpuTime
            val h = clock.currentThreadAllocatedBytes
            draw(i)
            heap += clock.currentThreadAllocatedBytes - h
            cpu += clock.currentThreadCpuTime - c
            durations[i] = System.nanoTime() - t
        }
        val end = start + 60_000_000_000L
        while (System.nanoTime() < end) LockSupport.parkNanos(end - System.nanoTime())
        val to = runtime.uptime
        val collections = beans.sumOf { it.collectionCount } - gc
        // Count stop-the-world phases only, excluding concurrent work and harness startup.
        val pattern = Regex("""^\[(\d+)ms] GC\(\d+\) Pause .* ([0-9.]+)ms$""")
        val pauses = File("aurora-gc.log").readLines().mapNotNull { line ->
            val match = pattern.matchEntire(line) ?: return@mapNotNull null
            match.groupValues[2].toDouble().takeIf { match.groupValues[1].toLong() in from until to }
        }
        check(collections == 0L || pauses.isNotEmpty())
        durations.sort()
        check(target.placements == frames * 3)
        val off = mode == AuroraExperiment.OFF
        check(target.originalDraws == if (off) frames * 3 else 0)
        check(target.created == if (off) 0 else 4)
        val created = target.created - initial
        output.recycle()
        println("RGB width=$width period=$period arm=$mode changes=$changes frames=$frames uptimeMs=$from..$to " +
            "heap=$heap bitmapBytes=${created * 35840} gc=$collections pauses=${pauses.size} pauseMs=${pauses.sum()} " +
            "cpuMs=${cpu/frames/1e6} " +
            "wallMs=${durations.average()/1e6} p95Ms=${durations[frames*95/100-1]/1e6} " +
            "maxMs=${durations.last()/1e6}")
    }
}
