package com.example.orbittv

import android.animation.ValueAnimator
import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.widget.ScrollView
import java.lang.management.ManagementFactory
import java.security.MessageDigest
import java.time.Duration
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowSystemClock

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AmbientHarness {
    private val context get() = RuntimeEnvironment.getApplication()
    private val tv = TV_VARIANT
    private val width = if (tv) 640 else 360
    private val height = if (tv) 360 else 640

    // Run the real view drawing code. Only the frame queue, visibility and scroll
    // input are simulated. Coalesce dirty requests at a 60 Hz traversal boundary.
    private class Probe(context: Context) : OrbitMotionView(context) {
        var shown = true
        var focused = true
        var now = 0L
        var requests = 0
        var dirty = false
        private val times = LongArray(16)
        private val tasks = arrayOfNulls<Runnable>(16)
        private val redraw = Runnable { invalidate() }
        override fun isShown() = shown
        override fun getWindowVisibility() = if (shown) VISIBLE else GONE
        override fun hasWindowFocus() = focused
        val pending get() = tasks.count { it != null }
        override fun invalidate() { requests++; dirty = true }
        override fun postInvalidateDelayed(delay: Long) { postDelayed(redraw, delay) }
        override fun postInvalidateOnAnimation() = postInvalidateDelayed(1)
        override fun postDelayed(action: Runnable, delay: Long): Boolean {
            val i = tasks.indexOf(null)
            times[i] = now + delay
            tasks[i] = action
            return true
        }
        override fun removeCallbacks(action: Runnable): Boolean {
            for (i in tasks.indices) if (tasks[i] === action) tasks[i] = null
            return true
        }
        fun advance(time: Long) {
            ShadowSystemClock.advanceBy(Duration.ofMillis(time - now))
            now = time
            for (i in tasks.indices) {
                val task = tasks[i] ?: continue
                if (times[i] <= now) {
                    tasks[i] = null
                    task.run()
                }
            }
        }
        fun render(canvas: Canvas) { dirty = false; super.onDraw(canvas) }
        fun hide(hidden: Boolean) {
            shown = !hidden
            onWindowVisibilityChanged(windowVisibility)
            onVisibilityAggregated(shown)
        }
    }

    private class Home(context: Context, motion: Probe) : ScrollView(context) {
        init { HOME_LISTENER }
        fun scroll(frame: Int) = onScrollChanged(0, frame, 0, frame - 1)
    }

    private fun view() = Probe(context).apply {
        layout(0, 0, this@AmbientHarness.width, this@AmbientHarness.height)
        TV_SETUP
        onVisibilityAggregated(true)
        running = true
    }

    private fun setScale(scale: Float) {
        ValueAnimator::class.java.getDeclaredMethod("setDurationScale", Float::class.javaPrimitiveType)
            .invoke(null, scale)
        assertEquals(scale != 0f, ValueAnimator.areAnimatorsEnabled())
    }

    private fun optimizedView(): Probe {
        org.junit.Assume.assumeTrue(System.getProperty("ambient.check") == "true")
        setScale(1f)
        return view()
    }

    @Test fun lifecycleCancelsAndRearmsOneTick() {
        val probe = optimizedView()
        val canvas = Canvas(Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888))
        fun armed() {
            assertTrue(probe.dirty)
            repeat(3) { probe.render(canvas) }
            assertEquals(1, probe.pending)
        }
        armed()
        probe.running = false
        assertEquals(0, probe.pending)
        probe.render(canvas)
        probe.running = true
        armed()
        probe.hide(true)
        assertEquals(0, probe.pending)
        probe.hide(false)
        armed()
        probe.onScreenStateChanged(View.SCREEN_STATE_OFF)
        assertEquals(0, probe.pending)
        probe.onScreenStateChanged(View.SCREEN_STATE_ON)
        armed()
        probe.targetIntensity = 0f
        repeat(45) {
            probe.advance(probe.now + 100)
            if (probe.dirty) probe.render(canvas)
        }
        assertEquals(0, probe.pending)
        probe.cycling = true
        probe.render(canvas)
        assertEquals(1, probe.pending)
    }

    @Test fun attachedViewReactsToAnimatorScaleAndDetachesCleanly() {
        val probe = optimizedView()
        val activity = org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
        val container = android.widget.FrameLayout(activity)
        activity.setContentView(container)
        container.addView(probe)
        assertTrue(probe.isAttachedToWindow)
        val canvas = Canvas(Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888))
        fun scale(value: Float) {
            setScale(value)
            android.provider.Settings.Global.putFloat(context.contentResolver,
                android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, value)
            shadowOf(android.os.Looper.getMainLooper()).idle()
            assertTrue("Scale change must wake the view", probe.dirty)
            probe.render(canvas)
        }
        scale(0f)
        assertEquals(0, probe.pending)
        scale(1f)
        assertEquals(1, probe.pending)
        container.removeView(probe)
        assertEquals(0, probe.pending)
        container.addView(probe)
        probe.render(canvas)
        assertEquals(1, probe.pending)
        container.removeView(probe)
    }

    @Test fun scrollOnlyInvalidatesPositionedSlots() {
        val probe = optimizedView()
        val home = Home(context, probe)
        probe.requests = 0
        home.scroll(1)
        assertEquals(0, probe.requests)
        probe.orbSlot = View(context)
        home.scroll(2)
        assertEquals(1, probe.requests)
        probe.orbSlot = null
        probe.visualizer = MusicVisual.LINES
        probe.visualizerSlot = android.widget.FrameLayout(context)
        probe.requests = 0
        home.scroll(3)
        assertEquals(1, probe.requests)
    }

    @Test fun measure() {
        shadowOf(context.getSystemService(ActivityManager::class.java)).setMemoryClass(512)
        ShadowSystemClock.advanceBy(Duration.ofSeconds(2))
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val optimized = System.getProperty("ambient.check") == "true"
        for (case in listOf("idle","scroll","paused","hidden","unfocused","screenOff","reduced","scaleZero","reducedScroll","static")) {
            setScale(if (case == "scaleZero") 0f else 1f)
            val probe = view()
            val home = Home(context, probe)
            probe.reducedMotion = case.startsWith("reduced")
            if (case == "static") { STATIC_SETUP }
            probe.render(canvas) // settle the initial paint and prime one delayed tick
            probe.requests = 0
            when (case) {
                "paused" -> probe.running = false
                "hidden" -> probe.hide(true)
                "unfocused" -> { probe.focused = false; probe.onWindowFocusChanged(false) }
                "screenOff" -> probe.onScreenStateChanged(View.SCREEN_STATE_OFF)
            }
            var draws = 0
            for (frame in 1..600) {
                probe.advance(frame * 1000L / 60)
                if (case == "scroll" || case == "reducedScroll") home.scroll(frame)
                if (probe.shown && probe.dirty) { probe.render(canvas); draws++ }
            }
            println("AMBIENT $case requests=${probe.requests} draws=$draws requestedPixels=${probe.requests.toLong()*width*height}")
            if (optimized) {
                when (case) {
                    "idle","scroll","unfocused" -> assertEquals(if (tv) 150 else 200, draws)
                    "paused" -> assertTrue(probe.requests <= 1)
                    else -> assertEquals(0, probe.requests)
                }
                if (case == "scroll") assertEquals(draws, probe.requests)
            }
        }
        setScale(1f)
        val sample = view()
        for (ms in listOf(0L, 50L, 1000L, 3500L)) {
            sample.advance(ms)
            bitmap.eraseColor(0)
            sample.render(canvas)
            val bytes = java.nio.ByteBuffer.allocate(bitmap.byteCount)
            bitmap.copyPixelsToBuffer(bytes)
            assertTrue(bytes.array().any { it != 0.toByte() })
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes.array())
            println("AMBIENT pixels $ms " + digest.joinToString("") { "%02x".format(it) })
        }
        // Keep scheduler allocations out of the draw proxy by draining outside each sample.
        var nanos = 0L
        check(bean.isThreadAllocatedMemoryEnabled && bean.isThreadCpuTimeEnabled)
        var allocatingDraws = 0
        var bytes = 0L
        repeat(400) {
            sample.advance(sample.now + 70)
            val before = bean.currentThreadAllocatedBytes
            val start = bean.currentThreadCpuTime
            sample.render(canvas)
            if (it >= 100) {
                nanos += bean.currentThreadCpuTime - start
                val allocated = bean.currentThreadAllocatedBytes - before
                if (allocated > 0) allocatingDraws++
                bytes += allocated
            }
        }
        println("AMBIENT proxy cpuNsPerDraw=${nanos/300} heapBytes=$bytes allocatingDraws=$allocatingDraws samples=300")
    }
}
