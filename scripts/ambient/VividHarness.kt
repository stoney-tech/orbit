package com.example.orbittv

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VividHarness {
    // Saturate the real one-worker, two-entry loader without depending on packaged artwork.
    @Test fun rejectedSceneRetriesAndReleaseCancels() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val backdrop = TvVividBackdrop(activity.get(), false) { fail("stale completion") }
        val canvas = Canvas(Bitmap.createBitmap(64, 36, Bitmap.Config.ARGB_8888))
        fun draw() = backdrop.draw(canvas, 64f, 36f, TvVividScene.VELVET_NEBULA, 0, null, false, 1f, 0.0)
        val shared = Class.forName("com.example.orbittv.TvVividArtwork\$Shared")
        val worker = shared.getDeclaredField("worker").apply { isAccessible = true }.get(null) as ThreadPoolExecutor
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val art = backdrop.javaClass.getDeclaredField("art").apply { isAccessible = true }.get(backdrop)!!
        val blocker = worker.submit { entered.countDown(); release.await(30, TimeUnit.SECONDS) }
        val filler = Runnable {}
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            repeat(2) { worker.execute(filler) }
            draw()
            assertTrue(worker.remove(filler))
            draw()
            assertEquals("same scene must retry after rejection", 2, worker.queue.size)
            val ready = art.javaClass.getDeclaredField("ready").apply { isAccessible = true }
            assertNotNull(ready.get(art))
            val queued = worker.queue.last() as java.util.concurrent.Future<*>
            backdrop.releaseArtwork()
            assertTrue(queued.isCancelled)
            assertNull(ready.get(art))
            assertEquals("release removes queued decode", 1, worker.queue.size)
            draw()
            assertEquals(2, worker.queue.size)
            activity.pause().stop()
            assertNull(ready.get(art))
            assertEquals("stop removes queued decode", 1, worker.queue.size)
        } finally {
            while (worker.remove(filler)) Unit
            release.countDown()
            blocker.get(5, TimeUnit.SECONDS)
            activity.destroy()
        }
    }

    @Test fun fullRgbCycleReusesRoundedPaints() {
        val settings = TvColorSettings(rgbEnabled = true)
        val colors = IntArray(360) { settings.withPhase(it.toDouble()) }
        val image = Bitmap.createBitmap(64, 36, Bitmap.Config.ARGB_8888)
        val objects = arrayOfNulls<Any>(4)
        val canvas = object : Canvas(image) {
            var layer = 0
            override fun drawRect(l: Float, t: Float, r: Float, b: Float, p: Paint) {
                objects[0] = p.shader
                layer = 0
                super.drawRect(l, t, r, b, p)
            }
            override fun drawBitmap(b: Bitmap, src: Rect?, dst: RectF, p: Paint?) {
                when (++layer) {
                    1 -> objects[1] = p?.colorFilter
                    2 -> objects[2] = p?.colorFilter
                    4 -> objects[3] = p?.colorFilter
                }
                super.drawBitmap(b, src, dst, p)
            }
        }
        val renderer = TvAmbientRenderer()
        fun draw(color: Int) = renderer.draw(canvas, 64f, 36f, TvAmbientStyle.AURORA,
            settings.theme.backdrop, color, null, true, 1f, .75)
        val seen = objects.map { java.util.IdentityHashMap<Any, Boolean>() }
        val pixels = IntArray(64 * 36)
        // A hit requires the gradient and all three filters to have been used before.
        fun lap(): Int {
            var hits = 0
            var checksum = 1
            for (color in colors) {
                draw(color)
                var hit = true
                for (i in objects.indices) {
                    val paint = checkNotNull(objects[i])
                    if (seen[i].put(paint, true) == null) hit = false
                }
                if (hit) hits++
                image.getPixels(pixels, 0, 64, 0, 0, 64, 36)
                checksum = 31 * checksum + pixels.contentHashCode()
            }
            println("RGB hits=$hits/360 distinct=${seen.map { it.size }} pixels=$checksum")
            assertEquals(-33930202, checksum)
            return hits
        }
        lap()
        val gradients = seen[0].size
        val reflected = seen[2].size
        val hits = lap()
        // Keep reflection, readback, inputs and counters outside the allocation window.
        val clock = java.lang.management.ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val batches = LongArray(5)
        repeat(batches.size) { i ->
            val start = clock.currentThreadAllocatedBytes
            for (color in colors) draw(color)
            batches[i] = clock.currentThreadAllocatedBytes - start
        }
        println("RGB heap/cycle=${batches.contentToString()}")
        assertEquals(360, hits)
        assertTrue("different accents should share rounded gradient stops", gradients < 360)
        assertTrue("different accents should share rounded reflections", reflected < 360)
        assertTrue(batches.sorted()[2] <= 360 * 2L)

        // More distinct inputs than fit, then two complete revolutions after eviction.
        val slots = renderer.javaClass.getDeclaredField("palettes").apply { isAccessible = true }
            .get(renderer) as List<*>
        repeat(400) { draw(0xff001000.toInt() + it) }
        assertEquals(360, slots.size)
        seen.forEach { it.clear() }
        lap()
        assertEquals(360, lap())
        assertEquals(360, slots.size)
    }
}
