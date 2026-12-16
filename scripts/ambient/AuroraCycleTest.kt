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
        var original = false
        var placements = 0
        override fun drawBitmap(b: Bitmap, src: Rect?, dst: RectF, p: Paint?) {
            if (b.width == 112 && b.height == 80) {
                placements++
                original = p?.colorFilter != null
                if (!original && buffers.none { it === b }) {
                    check(b.allocationByteCount == 35840)
                    buffers[created++ % 4] = b
                }
            }
            super.drawBitmap(b, src, dst, p)
        }
    }

    @Test fun rgbMinute() {
        val frames = 1800
        val settings = TvColorSettings(rgbEnabled = true)
        fun ramp(seconds: Int) = settings.copy(cycleSeconds = seconds).let { config ->
            IntArray(frames) { config.withPhase(it * 12.0 / config.cycleSeconds) }
        }
        for (period in intArrayOf(90, 60, 45, 30, 18, 6)) {
            val c = ramp(period)
            println("RAMP period=$period changes=" + (1 until frames).count { c[it] != c[it - 1] })
        }
        val colors = ramp(settings.cycleSeconds)
        val target = Probe(Bitmap.createBitmap(640, 360, Bitmap.Config.ARGB_8888))
        val renderer = TvAmbientRenderer(experiment = AuroraExperiment.CACHED_TINT)
        fun draw(i: Int) = renderer.draw(target, 640f, 360f, TvAmbientStyle.AURORA, settings.theme.backdrop,
            colors[i], null, true, 1f, i / 30.0)
        val clock = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        check(clock.isThreadAllocatedMemoryEnabled && clock.isThreadCpuTimeEnabled)
        val beans = ManagementFactory.getGarbageCollectorMXBeans()
        val durations = LongArray(frames)
        val runtime = ManagementFactory.getRuntimeMXBean()
        repeat(60) { draw(0) }
        target.placements = 0
        val initial = target.created
        val gc = beans.sumOf { it.collectionCount }
        var cpu = 0L
        var heap = 0L
        var fallback = 0
        var transitions = 0
        var previous = false
        val from = runtime.uptime
        val start = System.nanoTime()
        for (i in 0 until frames) {
            val due = start + i * 1_000_000_000L / 30
            while (System.nanoTime() < due) LockSupport.parkNanos(due - System.nanoTime())
            val t = System.nanoTime()
            val c = clock.currentThreadCpuTime
            val h = clock.currentThreadAllocatedBytes
            draw(i)
            heap += clock.currentThreadAllocatedBytes - h
            cpu += clock.currentThreadCpuTime - c
            durations[i] = System.nanoTime() - t
            if (target.original) {
                fallback++
                if (!previous) transitions++
            }
            previous = target.original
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
        println("RGB frames=$frames uptimeMs=$from..$to " +
            "heap=$heap buffers=${target.created-initial} gc=$collections pauses=${pauses.size} pauseMs=${pauses.sum()} " +
            "cpuMs=${cpu/frames/1e6} " +
            "wallMs=${durations.average()/1e6} p95Ms=${durations[frames*95/100-1]/1e6} " +
            "fallback=$fallback transitions=$transitions")
    }
}
