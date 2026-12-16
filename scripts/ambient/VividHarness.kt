package com.example.orbittv

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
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
}
