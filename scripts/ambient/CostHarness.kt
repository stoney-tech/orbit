package com.example.orbittv

import android.graphics.*
import java.lang.management.ManagementFactory
import kotlin.math.sin
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Optional JVM proxy. No device timing thresholds. See scripts/ambient/run.py --cost. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CostHarness {
    private val bitmap = Bitmap.createBitmap(640, 360, Bitmap.Config.ARGB_8888)
    private val canvas = Counter(bitmap)
    private val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
    private val color = 0xff28ccb0.toInt()
    private var result = 0f

    private class Counter(bitmap: Bitmap) : Canvas(bitmap) {
        // Select the two-pass glow code while retaining a raster target. This never times a GPU.
        var twoPass = false
        override fun isHardwareAccelerated() = twoPass
        var calls = 0
        override fun drawColor(color: Int) { calls++; super.drawColor(color) }
        override fun drawRect(l: Float, t: Float, r: Float, b: Float, p: Paint) {
            calls++; super.drawRect(l, t, r, b, p)
        }
        override fun drawOval(l: Float, t: Float, r: Float, b: Float, p: Paint) {
            calls++; super.drawOval(l, t, r, b, p)
        }
        override fun drawCircle(x: Float, y: Float, radius: Float, p: Paint) {
            calls++; super.drawCircle(x, y, radius, p)
        }
        override fun drawPath(path: Path, p: Paint) { calls++; super.drawPath(path, p) }
        override fun drawBitmap(b: Bitmap, src: Rect?, dst: RectF, p: Paint?) {
            calls++; super.drawBitmap(b, src, dst, p)
        }
    }

    private inline fun measure(label: String, count: Int = 30, render: (Int) -> Unit) {
        bitmap.eraseColor(0)
        repeat(count * 2) { render(it) }
        val ns = LongArray(5)
        val bytes = DoubleArray(5)
        canvas.calls = 0
        for (batch in ns.indices) {
            val start = bean.currentThreadCpuTime
            val heap = bean.currentThreadAllocatedBytes
            repeat(count) { render(batch * count + it) }
            bytes[batch] = (bean.currentThreadAllocatedBytes - heap).toDouble() / count
            ns[batch] = (bean.currentThreadCpuTime - start) / count
        }
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        println("COST $label ns=${ns.sorted()[2]} B=${bytes.sorted()[2]} calls=${canvas.calls / (5.0 * count)} pixels=${pixels.contentHashCode()}")
    }

    @Test fun profile() {
        check(bean.isThreadCpuTimeEnabled && bean.isThreadAllocatedMemoryEnabled)
        val pcm = FloatArray(1024) { (sin(it * .071) * .45).toFloat() }
        val power = PlaybackPower(131072)
        val fft = WebsiteXboxAudio()
        val audio = WebsiteXboxSignal()
        // Warm up the short DSP operations independently of the graphics workload.
        repeat(15000) {
            result = power.rms(1024, 0)
            fft.measure(pcm, 48000, 0, audio)
        }
        measure("parked-rms", 2000) { result = power.rms(1024, 0) }
        for (i in pcm.indices) power.record(i, pcm[i] * pcm[i] * 1073741824f, 1)
        measure("live-rms", 2000) { result = power.rms(1024, 0) }
        check(result > 0f)
        measure("live-fft", 500) { fft.measure(pcm, 48000, 0, audio) }
        val options = MusicVisualOptions(quality = VisualQuality.HIGH)
        val xbox = WebsiteXboxMotion()
        val frame = WebsiteXboxFrame()
        measure("xbox-motion", 2000) { frame.copyFrom(xbox.advance(audio, .033f, color, options)) }
        audio.silence()
        measure("xbox-drift", 2000) { frame.copyFrom(xbox.advance(audio, .033f, color, options)) }
        fft.measure(pcm, 48000, 0, audio)
        val signal = OrbitMusicSignal()
        signal.readDesktopAudio(audio)
        val scope = OrbitScopeVisual(1f, true)
        for (inline in listOf(false, true)) {
            measure(if (inline) "inline" else "scope") {
                scope.draw(canvas, 640f, 360f, color, signal, .033f, options, true, inline)
            }
        }
        measure("inline-accent") {
            scope.draw(canvas, 640f, 360f, color + it, signal, .033f, options, true, true)
        }
        measure("scope-return") { scope.draw(canvas, 640f, 360f, color, signal, .033f, options, true) }
        val lines = OrbitMusicVisuals(1f, true)
        for (settings in listOf(options, options.copy(quality = VisualQuality.LOW))) {
            measure("lines-${settings.quality}") {
                lines.draw(canvas, 640f, 360f, color, MusicVisual.LINES, signal, .033f, settings, true)
            }
        }
        canvas.twoPass = true
        measure("scope-two-pass") { scope.draw(canvas, 640f, 360f, color, signal, .033f, options, true) }
        measure("lines-two-pass") {
            lines.draw(canvas, 640f, 360f, color, MusicVisual.LINES, signal, .033f, options, true)
        }
        canvas.twoPass = false
        val view = OrbitMotionView(RuntimeEnvironment.getApplication())
        view.layout(0, 0, 640, 360)
        measure("mobile") { view.drawAmbient(canvas, color, it * .05) }
        view.lowDecoration = true
        measure("mobile-low") { view.drawAmbient(canvas, color, it * .08) }
        measure("mobile-accent") { view.drawAmbient(canvas, color + it, it * .12) }
        measure("orb") { view.orb.draw(canvas, 240f, 240f, color, it * .033) }
        // TV_COST
    }
}
