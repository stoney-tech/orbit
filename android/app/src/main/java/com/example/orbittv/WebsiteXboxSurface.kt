package com.example.orbittv

import android.content.Context
import android.opengl.GLSurfaceView
import android.os.SystemClock
import android.util.Log
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** A single render thread which consumes the latest frame and drops superseded UI updates. */
internal class WebsiteXboxSurface(context: Context, compact: Boolean, onFailure: (WebsiteXboxSurface) -> Unit) : GLSurfaceView(context) {
    private val pending = WebsiteXboxFrame()
    private val current = WebsiteXboxFrame()
    private var pendingQuality = VisualQuality.AUTO
    private val adaptive = VisualizerFrameQuality(if (compact) 1 else 2)
    @Volatile var renderedFrames = 0
        private set
    @Volatile var frameObserver: ((Long) -> Unit)? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8, 8, 8, 8, 0, 0)
        setRenderer(object : Renderer {
            private var width = 0
            private var height = 0
            private var previous = 0L
            private var xbox: WebsiteXboxRenderer? = null

            private fun failure(error: Exception) {
                xbox?.dispose()
                xbox = null
                Log.w("OrbitXbox", "The website Xbox shader could not render", error)
                post { onFailure(this@WebsiteXboxSurface) }
            }

            override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
                previous = 0L
                xbox = null
                try { xbox = WebsiteXboxRenderer(context.assets) } catch (error: Exception) { failure(error) }
            }

            override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
                this.width = width
                this.height = height
                previous = 0L
            }

            override fun onDrawFrame(gl: GL10?) {
                val renderer = xbox ?: return
                if (width <= 0 || height <= 0) return
                val quality = synchronized(pending) { current.copyFrom(pending); pendingQuality }
                val now = SystemClock.elapsedRealtimeNanos()
                val elapsed = if (previous > 0L && now - previous < 250_000_000L) (now - previous) / 1e9f else 0f
                previous = now
                val step = adaptive.update(MusicVisual.XBOX, quality, if (current.dt > 0f) elapsed else 0f,
                    throttled = current.throttled)
                if (current.dt > 0f && elapsed > 0f) current.dt = WebsiteXboxMath.xboxDelta(elapsed)
                val density = resources.displayMetrics.density
                val area = width.toFloat() * height / (density * density)
                val dpr = when (step) {
                    0 -> WebsiteXboxMath.xboxBalancedScale(density, area) * .65f
                    1 -> WebsiteXboxMath.xboxBalancedScale(density, area)
                    2 -> WebsiteXboxMath.xboxHighScale(density, area)
                    else -> minOf(density, 2.2f, sqrt(6_000_000f / area))
                }
                val scale = dpr / density
                try {
                    renderer.draw(current, (width * scale).roundToInt().coerceAtLeast(1),
                        (height * scale).roundToInt().coerceAtLeast(1), width, height)
                    renderedFrames++
                    frameObserver?.invoke(SystemClock.elapsedRealtimeNanos())
                } catch (error: Exception) { failure(error) }
            }
        })
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    fun render(frame: WebsiteXboxFrame, quality: VisualQuality) {
        synchronized(pending) {
            pending.copyFrom(frame)
            pendingQuality = quality
        }
        requestRender()
    }
}
