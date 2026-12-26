package com.example.orbittv

import android.content.Context
import android.opengl.EGL14
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.os.SystemClock
import android.util.Log
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLDisplay
import javax.microedition.khronos.opengles.GL10
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** A single render thread which consumes the latest frame and drops superseded UI updates. */
internal class WebsiteXboxSurface(context: Context, compact: Boolean, val terrainMode: Boolean = false, onFailure: (WebsiteXboxSurface) -> Unit) : GLSurfaceView(context) {
    private val pending = WebsiteXboxFrame()
    private val current = WebsiteXboxFrame()
    private var pendingQuality = VisualQuality.AUTO
    private val adaptive = VisualizerFrameQuality(if (compact) 1 else 2)
    private val terrainAdaptive = ReactiveTerrainQuality(if (compact) 1 else 2)
    @Volatile private var requestedTerrainTier = if (compact) 1 else 2
    @Volatile private var terrainConfigQualified = false
    @Volatile private var releaseTerrainResources: (() -> Unit)? = null
    private var requestedBuffer: TerrainSurfaceBudget.BufferSize? = null
    private val resizeTerrain = Runnable { applyTerrainBuffer(width, height) }
    @Volatile var renderedFrames = 0
        private set
    @Volatile var frameObserver: ((Long) -> Unit)? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setEGLContextClientVersion(2)
        if (terrainMode) {
            setEGLConfigChooser(::terrainConfig)
            setPreserveEGLContextOnPause(false)
        } else setEGLConfigChooser(8, 8, 8, 8, 0, 0)
        setRenderer(object : Renderer {
            private var width = 0
            private var height = 0
            private var previous = 0L
            private var oversizedFrames = 0
            private var xbox: WebsiteXboxRenderer? = null
            private var terrain: OrbitTerrainRenderer? = null

            private fun disposeResources() {
                xbox?.dispose()
                terrain?.dispose()
                xbox = null
                terrain = null
                releaseTerrainResources = null
            }

            private fun failure(error: Exception) {
                disposeResources()
                Log.w("OrbitXbox", "The website Xbox shader could not render", error)
                post { onFailure(this@WebsiteXboxSurface) }
            }

            override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
                previous = 0L
                xbox = null
                terrain = null
                releaseTerrainResources = null
                try {
                    if (terrainMode) {
                        val actual = TerrainSurfaceBudget.ConfigBits(
                            glValue(GLES20.GL_RED_BITS), glValue(GLES20.GL_GREEN_BITS), glValue(GLES20.GL_BLUE_BITS),
                            glValue(GLES20.GL_ALPHA_BITS), glValue(GLES20.GL_DEPTH_BITS), glValue(GLES20.GL_STENCIL_BITS),
                            glValue(GLES20.GL_SAMPLES), glValue(GLES20.GL_SAMPLE_BUFFERS))
                        val rgba = "${actual.red}/${actual.green}/${actual.blue}/${actual.alpha}"
                        Log.i("OrbitTerrain", "GL default buffer rgba=$rgba depth=${actual.depth} stencil=${actual.stencil} " +
                            "samples=${actual.samples} sampleBuffers=${actual.sampleBuffers}")
                        check(terrainConfigQualified && actual.rank != null) {
                            "Bounded non-multisampled terrain depth buffer is unavailable"
                        }
                    }
                    xbox = WebsiteXboxRenderer(context.assets)
                    if (terrainMode) {
                        terrain = OrbitTerrainRenderer()
                        val ownedXbox = xbox
                        val ownedTerrain = terrain
                        // Ignore a late GL event after a replacement EGL context is created.
                        releaseTerrainResources = {
                            if (xbox === ownedXbox && terrain === ownedTerrain) disposeResources()
                        }
                        Log.i("OrbitTerrain", "GLES backend: " + GLES20.glGetString(GLES20.GL_RENDERER))
                    }
                } catch (error: Exception) { failure(error) }
            }

            override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
                this.width = width
                this.height = height
                previous = 0L
                oversizedFrames = 0
                if (terrainMode) Log.i("OrbitTerrain", "Surface buffer ${width}x$height (${width.toLong() * height} pixels)")
            }

            override fun onDrawFrame(gl: GL10?) {
                val renderer = xbox ?: return
                if (width <= 0 || height <= 0) return
                // The holder can report its initial view-size buffer before a fixed-size resize arrives.
                // Do not allocate feedback targets for that oversized transient.
                if (terrainMode && width.toLong() * height > TerrainSurfaceBudget.maxPixels) {
                    if (++oversizedFrames == 8) failure(IllegalStateException("Terrain surface did not adopt the bounded buffer size"))
                    return
                }
                val quality = synchronized(pending) { current.copyFrom(pending); pendingQuality }
                val now = SystemClock.elapsedRealtimeNanos()
                val elapsed = if (previous <= 0L) 0f
                    else if (terrainMode) ((now - previous) / 1e9f).coerceAtMost(.6f)
                    else if (now - previous < 250_000_000L) (now - previous) / 1e9f else 0f
                previous = now
                val step = if (terrainMode) terrainAdaptive.update(quality, elapsed, current.targetSeconds,
                    current.throttled || current.dt == 0f)
                else adaptive.update(MusicVisual.XBOX, quality, if (current.dt > 0f) elapsed else 0f,
                    throttled = current.throttled)
                if (current.dt > 0f && elapsed > 0f) current.dt = WebsiteXboxMath.xboxDelta(elapsed)
                try {
                    if (terrainMode) {
                        val tierChanged = synchronized(pending) {
                            if (pendingQuality != quality || requestedTerrainTier == step) false else {
                                requestedTerrainTier = step
                                true
                            }
                        }
                        if (tierChanged) {
                            Log.i("OrbitTerrain", "Quality tier=$step reason=${terrainAdaptive.lastChangeReason}")
                            post(resizeTerrain)
                        }
                        // The actual SurfaceHolder buffer has already received the tier's linear scale.
                        // Limit both feedback targets to the plasma region without applying that scale twice.
                        val texture = renderer.draw(current, width, TerrainSurfaceBudget.feedbackHeight(height),
                            width, height, present = false)
                        terrain?.draw(texture, width, height, current, step)
                    } else {
                        val density = resources.displayMetrics.density
                        val area = width.toFloat() * height / (density * density)
                        val dpr = when (step) {
                            0 -> WebsiteXboxMath.xboxBalancedScale(density, area) * .65f
                            1 -> WebsiteXboxMath.xboxBalancedScale(density, area)
                            2 -> WebsiteXboxMath.xboxHighScale(density, area)
                            else -> minOf(density, 2.2f, sqrt(6_000_000f / area))
                        }
                        val scale = dpr / density
                        renderer.draw(current, (width * scale).roundToInt().coerceAtLeast(1),
                            (height * scale).roundToInt().coerceAtLeast(1), width, height)
                    }
                    renderedFrames++
                    frameObserver?.invoke(SystemClock.elapsedRealtimeNanos())
                } catch (error: Exception) { failure(error) }
            }
        })
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        // Set the drawing buffer, not layout parameters: the SurfaceView remains match-parent.
        if (terrainMode) applyTerrainBuffer(w, h)
        super.onSizeChanged(w, h, oldw, oldh)
    }

    private fun applyTerrainBuffer(viewWidth: Int, viewHeight: Int) {
        if (viewWidth <= 0 || viewHeight <= 0) return
        val size = TerrainSurfaceBudget.windowSize(viewWidth, viewHeight, requestedTerrainTier)
        if (requestedBuffer == size) return
        requestedBuffer = size
        holder.setFixedSize(size.width, size.height)
        Log.i("OrbitTerrain", "Requested buffer ${size.width}x${size.height} for view ${viewWidth}x$viewHeight tier=$requestedTerrainTier")
    }

    override fun onPause() {
        if (terrainMode) releaseBeforeTeardown()
        super.onPause()
    }

    override fun onDetachedFromWindow() {
        if (terrainMode) {
            removeCallbacks(resizeTerrain)
            releaseBeforeTeardown()
        }
        super.onDetachedFromWindow()
    }

    private fun releaseBeforeTeardown() {
        val release = releaseTerrainResources ?: return
        if (!holder.surface.isValid) return
        val completed = CountDownLatch(1)
        queueEvent {
            try {
                if (EGL14.eglGetCurrentContext() != EGL14.EGL_NO_CONTEXT) release()
            } finally {
                completed.countDown()
            }
        }
        // Do not extend GLSurfaceView's standard lifecycle teardown with an unbounded UI wait.
        // EGL context destruction releases resources if the GL thread cannot handle this in time.
        val released = try { completed.await(16L, TimeUnit.MILLISECONDS) }
            catch (_: InterruptedException) { Thread.currentThread().interrupt(); false }
        if (!released) Log.d("OrbitTerrain", "Explicit GL disposal deferred to EGL teardown")
    }

    private fun glValue(attribute: Int): Int {
        val value = IntArray(1)
        GLES20.glGetIntegerv(attribute, value, 0)
        return value[0]
    }

    private fun terrainConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
        // Query ES2 window configurations, then inspect actual values; eglChooseConfig only checks minima.
        val attributes = intArrayOf(0x3040, 4, EGL10.EGL_SURFACE_TYPE, EGL10.EGL_WINDOW_BIT, EGL10.EGL_NONE)
        val count = IntArray(1)
        check(egl.eglChooseConfig(display, attributes, null, 0, count) && count[0] > 0) { "No GLES2 window configuration" }
        val configs = arrayOfNulls<EGLConfig>(count[0])
        check(egl.eglChooseConfig(display, attributes, configs, configs.size, count) && count[0] > 0)
        fun bit(config: EGLConfig, attribute: Int): Int {
            val value = IntArray(1)
            return if (egl.eglGetConfigAttrib(display, config, attribute, value)) value[0] else -1
        }
        val choices = configs.filterNotNull().map { config ->
            config to TerrainSurfaceBudget.ConfigBits(
                bit(config, EGL10.EGL_RED_SIZE), bit(config, EGL10.EGL_GREEN_SIZE), bit(config, EGL10.EGL_BLUE_SIZE),
                bit(config, EGL10.EGL_ALPHA_SIZE), bit(config, EGL10.EGL_DEPTH_SIZE), bit(config, EGL10.EGL_STENCIL_SIZE),
                bit(config, EGL10.EGL_SAMPLES), bit(config, EGL10.EGL_SAMPLE_BUFFERS))
        }
        val preferred = choices.filter { it.second.rank != null }.minByOrNull { requireNotNull(it.second.rank) }
        terrainConfigQualified = preferred != null
        // Still create a minimal ordinary context if no safe terrain config is available; onSurfaceCreated will signal
        // the Canvas fallback before allocating either feedback texture or the terrain mesh.
        val selected = preferred ?: choices.minWith(compareBy({ it.second.sampleBuffers }, { it.second.samples },
            { it.second.depth }, { it.second.stencil }))
        Log.i("OrbitTerrain", "EGL config ${selected.second}; terrainQualified=$terrainConfigQualified")
        return selected.first
    }

    fun render(frame: WebsiteXboxFrame, quality: VisualQuality) {
        val resize = synchronized(pending) {
            pending.copyFrom(frame)
            pendingQuality = quality
            if (terrainMode && quality != VisualQuality.AUTO) {
                val tier = (quality.ordinal - 1).coerceIn(0, 2)
                if (requestedTerrainTier != tier) {
                    requestedTerrainTier = tier
                    true
                } else false
            } else false
        }
        // The normal caller is OrbitMotionView.onDraw on the UI thread.
        if (resize) applyTerrainBuffer(width, height)
        requestRender()
    }
}

/** Pure budget and EGL selection policy, independent of the renderer lifecycle. */
internal object TerrainSurfaceBudget {
    const val maxPixels = 1_300_000L
    data class BufferSize(val width: Int, val height: Int)

    fun windowSize(width: Int, height: Int, tier: Int): BufferSize {
        require(width > 0 && height > 0)
        val scale = minOf(when (tier) { 0 -> .5; 1 -> .67; else -> .85 },
            sqrt(maxPixels.toDouble() / (width.toDouble() * height)))
        return BufferSize((width * scale).toInt().coerceAtLeast(1), (height * scale).toInt().coerceAtLeast(1))
    }

    fun feedbackHeight(surfaceHeight: Int) = (surfaceHeight * .65f).roundToInt().coerceAtLeast(1)

    data class ConfigBits(val red: Int, val green: Int, val blue: Int, val alpha: Int, val depth: Int, val stencil: Int,
                          val samples: Int, val sampleBuffers: Int) {
        val rank: Int?
            get() {
                if (red != 8 || green != 8 || blue != 8 || (alpha != 0 && alpha != 8) ||
                    samples != 0 || sampleBuffers != 0) return null
                val depthRank = when {
                    stencil == 0 && depth == 16 -> 0
                    stencil == 0 && depth in 17..24 -> 1
                    // A packed 24-bit depth / 8-bit stencil configuration remains bounded without MSAA.
                    // Prefer every qualifying stencil-free configuration before accepting packed depth/stencil.
                    stencil == 8 && depth == 24 -> 8
                    else -> return null
                }
                return (if (alpha == 8) 0 else 4) + depthRank
            }
    }
}
