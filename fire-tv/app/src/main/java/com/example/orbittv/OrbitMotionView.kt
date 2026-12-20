package com.example.orbittv

import android.animation.ValueAnimator
import android.content.BroadcastReceiver
import android.content.Context
import android.database.ContentObserver
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** A single drawing layer behind Orbit's shell. Animation time survives navigation. */
internal class OrbitMotionView(context: Context) : View(context) {
    var accent = 0xff62dfbf.toInt()
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var reducedMotion = false
        set(value) {
            if (field == value) return
            field = value
            backdropChanged()
        }
    var cycling = false
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var backgroundEnabled = true
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var targetIntensity = 1f
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var lowDecoration = false
    var decorativeFrameDelay = 32L
    var backgroundSpeed = 1f
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    /** Set while fullscreen video covers the app, so the ambient backdrop stops redrawing underneath it. */
    var videoActive = false
        set(value) {
            if (field == value) return
            field = value
            backdropChanged()
        }
    var tvBackgroundStyle: TvAmbientStyle? = null
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var tvBackgroundBase = OrbitStyle.background
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var tvBackgroundPrimary: Int? = null
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var tvBackgroundSecondary: Int? = null
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) invalidate()
        }
    var tvAccentSource: ((elapsedMillis: Long, animationAllowed: Boolean) -> Int)? = null
    var orbSlot: View? = null
    private val television = BuildConfig.FIRE_TV && context.isOrbitTelevision()
    var visualizerSlot: FrameLayout? = null
        set(value) {
            if (field === value) return
            field = value
            updateVisualizerSurface()
        }
    var visualizer: MusicVisual = MusicVisual.XBOX
        set(value) {
            if (field == value) return
            val previous = effectiveVisualizer
            field = value
            if (previous != effectiveVisualizer) updateVisualizerSurface()
        }
    var visualizerOptions = MusicVisualOptions()
    var inlineTvScope = false
        set(value) {
            if (field == value) return
            field = value
            if (television) updateVisualizerSurface()
        }
    var inlineTvScopeOptions = MusicVisualOptions()
    val effectiveVisualizer: MusicVisual get() = if (television && inlineTvScope) MusicVisual.SCOPE else visualizer
    var visualizerFullscreen = false
        set(value) {
            if (field == value) return
            field = value
            backdrop.release()
            if (value) tvAmbient?.releaseVividArtwork()
            invalidate()
        }
    var running = false
        set(value) {
            if (field == value) return
            field = value
            if (!value) stopMotion()
            if (value) {
                xboxSurface?.onResume()
            } else {
                xboxSurface?.onPause()
                if (visualActive) onVisualActivity?.invoke(false, effectiveVisualizer)
                visualActive = false
            }
            lastFrame = 0L
            invalidate()
        }
    var sampleXbox: ((WebsiteXboxSignal, Boolean) -> Unit)? = null
    var onVisualActivity: ((Boolean, MusicVisual) -> Unit)? = null
    private var visualActive = false
    private var activeMode: MusicVisual? = null
    val visualizerVisible get() = visualActive

    fun saveAnimation(state: android.os.Bundle) {
        state.putDouble("motion-background-phase", backgroundPhase)
        state.putFloatArray("motion-visualizer-phase", renderer?.savePhase() ?: restoredVisualizerPhase)
        state.putFloat("motion-website-xbox-phase", xboxMotion.frame.time)
    }

    fun restoreAnimation(state: android.os.Bundle?) {
        backgroundPhase = state?.getDouble("motion-background-phase") ?: 0.0
        restoredVisualizerPhase = state?.getFloatArray("motion-visualizer-phase")
        xboxMotion.frame.time = state?.getFloat("motion-website-xbox-phase") ?: 0f
    }
    var onColor: ((Int) -> Unit)? = null

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val pos = IntArray(2)
    private val origin = IntArray(2)
    private val signal by lazy(LazyThreadSafetyMode.NONE) { OrbitMusicSignal() }
    private val hue = FloatArray(3)
    private val visible = Rect()
    private val orb by lazy(LazyThreadSafetyMode.NONE) { GlassOrb() }
    private var tvAmbient: TvAmbientRenderer? = null
    private var backdropNode: RenderNode? = null
    private val backdrop = TvBackdropRetention(
        discard = { backdropNode?.discardDisplayList() },
        redraw = { invalidate() }
    )
    private val compactGraphics = context.getSystemService(android.app.ActivityManager::class.java)
        .let { it.isLowRamDevice || it.memoryClass <= 256 }
    private var lastStyle = 0L
    private var lastColor = 0
    private var lastFrame = 0L
    private var backgroundPhase = 0.0
    private var intensity = 1f
    private var renderer: OrbitMusicVisuals? = null
    private var restoredVisualizerPhase: FloatArray? = null
    private val xboxMotion = WebsiteXboxMotion()
    private val xboxSignal by lazy(LazyThreadSafetyMode.NONE) { WebsiteXboxSignal() }
    private var xboxSurface: WebsiteXboxSurface? = null
    private val scopeVisual by lazy(LazyThreadSafetyMode.NONE) {
        OrbitScopeVisual(resources.displayMetrics.density, compactGraphics)
    }
    private var visualizerError: TextView? = null

    private fun updateVisualizerSurface() {
        val slot = visualizerSlot
        val mode = effectiveVisualizer
        if (slot == null || mode != MusicVisual.SCOPE) stopTvScope()
        if (slot != null && !mode.usesCanvas &&
            (visualizerError?.parent === slot && visualizerError?.tag == mode || xboxSurface?.parent === slot)) return
        xboxSurface?.let { (it.parent as? FrameLayout)?.removeView(it) }
        visualizerError?.let { (it.parent as? FrameLayout)?.removeView(it) }
        xboxSurface = null
        visualizerError = null
        if (slot != null && mode == MusicVisual.XBOX) {
            val surface = WebsiteXboxSurface(context, compactGraphics) { failed ->
                if (xboxSurface === failed) {
                    slot.removeView(failed)
                    xboxSurface = null
                    showGraphicsError(slot, MusicVisual.XBOX)
                }
            }
            xboxSurface = surface
            slot.addView(surface, 0, FrameLayout.LayoutParams(-1, -1))
            if (!running) surface.onPause()
        }
        invalidate()
    }

    private fun showGraphicsError(slot: FrameLayout, mode: MusicVisual) {
        visualizerError = TextView(context).apply {
            text = "${mode.label} needs graphics support on this device"
            tag = mode
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }.also { slot.addView(it, FrameLayout.LayoutParams(-1, -1)) }
        invalidate()
    }

    private fun visualRenderer() = renderer ?: OrbitMusicVisuals(resources.displayMetrics.density, compactGraphics).also {
        it.restorePhase(restoredVisualizerPhase)
        renderer = it
    }
    private var frameTime = .016f
    private var screenOn = true
    private var visibleToUser = false
    private var ambientPending = false
    private val ambientFrame = Runnable {
        ambientPending = false
        if (running && screenOn && visibleToUser && isShown) invalidate()
    }

    private fun cancelAmbientFrame() {
        if (ambientPending) removeCallbacks(ambientFrame)
        ambientPending = false
    }

    // The backdrop is fixed to the window. Only these slots use scrolled coordinates.
    fun onPageScrolled() {
        if (orbSlot != null || visualizerSlot != null) invalidate()
    }

    // A stopped animation has no next frame on which to notice a scale change.
    private val scaleObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = refreshMotion()
    }

    private fun stopMotion() {
        backdrop.stop {
            cancelAmbientFrame()
            removeCallbacks(pollAudio)
        }
    }

    private fun backdropChanged() {
        backdrop.invalidate()
        invalidate()
    }

    private fun refreshMotion() {
        lastFrame = 0L
        if (!running || !screenOn || !visibleToUser) {
            stopMotion()
            return
        }
        cancelAmbientFrame()
        removeCallbacks(pollAudio)
        backdropChanged()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        screenOn = display?.state != android.view.Display.STATE_OFF
        context.contentResolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, scaleObserver)
        powerSave = powerManager?.isPowerSaveMode == true
        context.registerReceiver(powerSaveReceiver, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED),
            Context.RECEIVER_NOT_EXPORTED)
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        visibleToUser = isVisible
        refreshMotion()
    }

    override fun onScreenStateChanged(screenState: Int) {
        super.onScreenStateChanged(screenState)
        screenOn = screenState == SCREEN_STATE_ON
        refreshMotion()
    }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private val powerManager by lazy(LazyThreadSafetyMode.NONE) { context.getSystemService(PowerManager::class.java) }
    private var powerSave = false
    private val powerSaveReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            powerSave = powerManager?.isPowerSaveMode == true
            backdropChanged()
        }
    }

    override fun onDetachedFromWindow() {
        visibleToUser = false
        stopMotion()
        context.contentResolver.unregisterContentObserver(scaleObserver)
        tvAmbient?.releaseVividArtwork()
        stopTvScope()
        runCatching { context.unregisterReceiver(powerSaveReceiver) }
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility != VISIBLE) {
            stopMotion()
            tvAmbient?.releaseVividArtwork()
            stopTvScope()
        } else invalidate()
    }

    private val gate = VisualizerIdle()
    private val pollAudio = object : Runnable {
        override fun run() {
            if (!running || !screenOn || !visibleToUser || !visualActive || !gate.idle || activeMode == MusicVisual.XBOX ||
                windowVisibility != VISIBLE || !isShown) return
            if (visualizerSlot?.getGlobalVisibleRect(visible) != true) {
                invalidate()
                return
            }
            sampleXbox?.invoke(xboxSignal, gate.idle) ?: xboxSignal.silence()
            if (gate.update(SystemClock.elapsedRealtime(), xboxSignal.pcmRms)) postDelayed(this, idlePollMs)
            else invalidate()
        }
    }

    private fun scheduleIdle(mode: MusicVisual) {
        if (mode == MusicVisual.XBOX) postInvalidateDelayed(idleXboxFrameMs)
        else if (handler?.hasCallbacks(pollAudio) != true) postDelayed(pollAudio, idlePollMs)
    }

    private fun stopTvScope() {
        if (television && visualActive && activeMode == MusicVisual.SCOPE) {
            onVisualActivity?.invoke(false, MusicVisual.SCOPE)
            visualActive = false
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val now = SystemClock.elapsedRealtime()
        val canAnimate = running && screenOn && visibleToUser && windowVisibility == VISIBLE && isShown
        val animationAllowed = !reducedMotion && ValueAnimator.areAnimatorsEnabled()
        val motion = canAnimate && animationAllowed
        val tvStyle = if (BuildConfig.FIRE_TV) tvBackgroundStyle else null
        val movingTvBackground = tvStyle?.animated == true && backgroundEnabled &&
            backgroundSpeed > 0f && !visualizerFullscreen
        val wallDelta = if (lastFrame == 0L) .016f else ((now - lastFrame) / 1000f).coerceIn(0f, .2f)
        frameTime = wallDelta.coerceAtMost(.067f)
        lastFrame = now
        val seconds = if (motion) now / 1000.0 else 0.0
        // The decorative backdrop and accent cycling hold still in battery saver and under fullscreen video.
        val ambientMotion = ambientMotionAllowed(motion, powerSave, videoActive)
        val animateBackdrop = ambientMotion && (tvStyle == null || movingTvBackground)
        backgroundPhase = nextBackdropPhase(backgroundPhase, wallDelta, backgroundSpeed, animateBackdrop)
        intensity += (targetIntensity - intensity) * if (animateBackdrop) (frameTime * 8f).coerceIn(0f, 1f) else 1f
        val cyclingNow = cycling && ambientMotion
        val measuredColor = when {
            cyclingNow && lastColor != 0 && now - lastStyle < 120 -> lastColor
            BuildConfig.FIRE_TV && tvAccentSource != null ->
                tvAccentSource?.invoke(now, animationAllowed && !powerSave && !videoActive) ?: accent
            cyclingNow -> OrbitStyle.cycledAccent(accent, seconds, hue)
            else -> accent
        }

        if (measuredColor != lastColor && (now - lastStyle >= 120 || lastColor == 0 || !cyclingNow)) {
            onColor?.invoke(measuredColor)
            lastStyle = now
            lastColor = measuredColor
        }
        val color = lastColor
        if (tvStyle != null) {
            drawTvBackdrop(canvas, tvStyle, color, canAnimate, animateBackdrop)
        } else if (!visualizerFullscreen && backgroundEnabled) {
            drawAmbient(canvas, color, if (ambientMotion) backgroundPhase else 0.0)
        }
        val visibleOrb = !visualizerFullscreen && drawInSlot(canvas, orbSlot) { width, height ->
            orb.draw(canvas, width, height, color, seconds)
        }
        val slot = visualizerSlot
        val mode = effectiveVisualizer
        val usingTvScope = television && mode == MusicVisual.SCOPE
        var scopeLive = false
        val visibleVisualizer = when (mode) {
            MusicVisual.XBOX -> {
                val surface = xboxSurface
                val showing = surface != null && slot?.isShown == true && slot.getGlobalVisibleRect(visible)
                if (showing && canAnimate) {
                    if (motion) sampleXbox?.invoke(xboxSignal, gate.idle) else xboxSignal.silence()
                    gate.update(now, xboxSignal.pcmRms)
                    val frame = xboxMotion.advance(xboxSignal, if (motion) wallDelta else 0f, color, visualizerOptions)
                    frame.throttled = !xboxSignal.active || gate.idle
                    surface.render(frame, visualizerOptions.quality)
                }
                showing
            }
            MusicVisual.LINES, MusicVisual.SCOPE -> drawInSlot(canvas, slot) { width, height ->
                if (canAnimate) sampleXbox?.invoke(xboxSignal, gate.idle) ?: xboxSignal.silence()
                else xboxSignal.silence()
                val idle = gate.update(now, xboxSignal.pcmRms)
                if (idle) signal.silence() else signal.readDesktopAudio(xboxSignal)
                scopeLive = xboxSignal.active
                // Once paused or silent for a while the scene is frozen and only polled for audio returning.
                val elapsed = if (idle) 0f
                    else if (motion) wallDelta.coerceAtMost(.1f) else if (running) .067f else 0f
                if (mode == MusicVisual.SCOPE) {
                    // TV and phone share the approved particle-free Oscilloscope; inline draws over the now-playing page.
                    val options = if (television && inlineTvScope) inlineTvScopeOptions else visualizerOptions
                    // postInvalidateDelayed runs on the next vsync after the requested delay.
                    val target = if (!television) 1f / 60f else if (inlineTvScope) .042f else .033f
                    scopeVisual.draw(canvas, width, height, color, signal, elapsed, options,
                        motion && scopeLive, television && inlineTvScope, target)
                } else visualRenderer().draw(canvas, width, height, color, mode, signal, elapsed, visualizerOptions, motion, idle = idle)
            }
        }
        val active = canAnimate && visibleVisualizer &&
            (mode != MusicVisual.XBOX || motion)
        if (active != visualActive || (active && activeMode != mode)) {
            visualActive = active
            activeMode = mode
            onVisualActivity?.invoke(active, mode)
        }
        // Stop once the last visible alpha step has faded. Only one ambient tick may be queued.
        val hasLight = targetIntensity > 0f || intensity > .0001f
        val drifting = if (tvStyle == null) backgroundEnabled && backgroundSpeed > 0f else movingTvBackground
        val delay = if (ambientMotion && !visualizerFullscreen && !active && !visibleOrb)
            ambientFrameDelay(drifting && hasLight, cycling, backgroundSpeed, compactGraphics || lowDecoration,
                television = tvStyle != null)
        else null
        if (delay == null) cancelAmbientFrame()
        val idle = gate.idle
        if (active) {
            // Scope shares this draw with the TV background. Keep the live music page
            // from driving that whole surface at display refresh rate.
            if (idle && (motion || mode != MusicVisual.XBOX)) {
                // Paused or silent: Xbox keeps its slow ambient drift at about 30 fps, 2D scenes just poll for audio.
                scheduleIdle(mode)
            } else if (usingTvScope) {
                postInvalidateDelayed(scopeDelay(scopeLive, motion, inlineTvScope))
            } else if (motion) {
                postInvalidateOnAnimation()
            } else if (mode != MusicVisual.XBOX) {
                postInvalidateDelayed(80)
            }
        } else if (motion && visibleOrb) {
            val interval = orbDelay(compactGraphics || lowDecoration, decorativeFrameDelay)
            if (interval == null) postInvalidateOnAnimation() else postInvalidateDelayed(interval)
        } else if (delay != null && !ambientPending) {
            ambientPending = postDelayed(ambientFrame, delay)
        }
    }

    // Record only the backdrop. The orb and visualizer still draw above it in the glass scene.
    private fun drawTvBackdrop(canvas: Canvas, style: TvAmbientStyle, color: Int, active: Boolean, moving: Boolean) {
        val pass = backdrop.pass(visualizerFullscreen, moving, active && canvas.isHardwareAccelerated,
            !moving && backdropNode?.hasDisplayList() == true, width, height, style, tvBackgroundBase,
            tvBackgroundPrimary, tvBackgroundSecondary, color, intensity, backgroundPhase)
        if (pass == BackdropPass.SKIP) return
        val ambient = tvAmbient ?: TvAmbientRenderer(context, onReady = backdrop::artworkReady).also { tvAmbient = it }
        fun render(target: Canvas) {
            ambient.draw(target, width.toFloat(), height.toFloat(), style, tvBackgroundBase,
                tvBackgroundPrimary ?: color, tvBackgroundSecondary, tvBackgroundPrimary == null, intensity, backgroundPhase)
        }
        if (pass == BackdropPass.DIRECT) return render(canvas)
        val node = backdropNode ?: RenderNode("Orbit TV backdrop").also { backdropNode = it }
        if (pass == BackdropPass.RECORD) {
            node.setPosition(0, 0, width, height)
            val recording = node.beginRecording()
            try {
                render(recording)
            } finally {
                node.endRecording()
            }
        }
        canvas.drawRenderNode(node)
    }

    private inline fun drawInSlot(canvas: Canvas, slot: View?, render: (Float, Float) -> Unit): Boolean {
        if (slot?.isShown != true || slot.width <= 0 || slot.height <= 0) return false
        getLocationInWindow(origin)
        slot.getLocationInWindow(pos)
        val x = (pos[0] - origin[0]).toFloat()
        val y = (pos[1] - origin[1]).toFloat()
        if (!slot.getGlobalVisibleRect(visible)) return false
        canvas.save()
        canvas.clipRect(visible.left - origin[0], visible.top - origin[1],
            visible.right - origin[0], visible.bottom - origin[1])
        canvas.translate(x, y)
        canvas.clipRect(0f, 0f, slot.width.toFloat(), slot.height.toFloat())
        render(slot.width.toFloat(), slot.height.toFloat())
        canvas.restore()
        return true
    }

    private var ambientColor = Color.TRANSPARENT
    private var ambientRadius = 0f
    private var ambientGlow: RadialGradient? = null

    private fun drawAmbient(canvas: Canvas, accent: Int, seconds: Double) {
        val w = width.toFloat()
        val h = height.toFloat()
        val radius = maxOf(w, h) * .78f
        if (radius <= 0f) return
        if (ambientColor != accent || ambientRadius != radius) {
            ambientColor = accent
            ambientRadius = radius
            ambientGlow = RadialGradient(0f, 0f, radius,
                intArrayOf(ink(accent, 112), ink(accent, 38), Color.TRANSPARENT),
                floatArrayOf(0f, .48f, 1f), Shader.TileMode.CLAMP)
        }
        val phase = seconds * .28
        val centerX = w * (.20f + .036f * sin(phase).toFloat())
        val centerY = h * (.16f + .026f * cos(phase * .72).toFloat())
        canvas.save()
        canvas.translate(centerX, centerY)
        paint.color = Color.WHITE
        paint.shader = ambientGlow
        paint.alpha = (86 * intensity).toInt().coerceIn(0, 180)
        canvas.drawRect(-centerX, -centerY, w - centerX, h - centerY, paint)
        paint.shader = null
        canvas.restore()

        canvas.save()
        canvas.rotate(-24f + 3f * sin(phase).toFloat(), w / 2, h / 2)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = resources.displayMetrics.density * 1.4f
        val ringWidth = maxOf(w, h) * .46f
        for (ring in 0..if (lowDecoration) 3 else 6) {
            val offset = ring * ringWidth * .19f
            paint.color = ink(accent, ((23 - ring * 2) * intensity).toInt().coerceIn(0, 64))
            canvas.drawOval(w * .63f - ringWidth - offset, h * .92f - ringWidth * 1.36f - offset,
                w * .63f + ringWidth + offset, h * .92f + ringWidth * 1.36f + offset, paint)
        }
        canvas.restore()
        paint.style = Paint.Style.FILL
    }

    companion object {
        private fun ink(color: Int, alpha: Int) = (color and 0xffffff) or (alpha shl 24)
        internal const val idlePollMs = VisualizerIdle.pollMs
        internal const val idleXboxFrameMs = 33L

        internal fun ambientMotionAllowed(motion: Boolean, powerSave: Boolean, video: Boolean) =
            motion && !powerSave && !video

        internal fun nextBackdropPhase(phase: Double, elapsed: Float, speed: Float, moving: Boolean) =
            if (moving) phase + elapsed * speed else phase

        internal fun scopeDelay(live: Boolean, motion: Boolean, inline: Boolean) = when {
            !live || !motion -> 90L
            inline -> 42L
            else -> 33L
        }

        internal fun orbDelay(compact: Boolean, delay: Long): Long? = if (compact) delay else null

        /**
         * Next ambient redraw, or null when nothing on the backdrop changes.
         * The drift keeps its previous cadence at normal speed (58 ms TV scenes, 50 ms phone, 80 ms low-detail) and
         * slows in step with a slower background speed; accent cycling alone only changes colour every 120 ms.
         * A still backdrop never redraws.
         */
        internal fun ambientFrameDelay(drifting: Boolean, cycling: Boolean, speed: Float, low: Boolean,
                                       television: Boolean = false): Long? {
            val colourStep = if (cycling) 120L else null
            if (!drifting) return colourStep
            val base = if (television) 58f else if (low) 80f else 50f
            val drift = (base / speed.coerceAtLeast(.05f)).toLong().coerceIn(base.toLong(), 1000L)
            return if (colourStep != null) minOf(drift, colourStep) else drift
        }
    }

    private class GlassOrb {
        private data class Vertex(val x: Float, val y: Float, val z: Float)
        private data class Point(var x: Float = 0f, var y: Float = 0f, var z: Float = 0f)
        private data class Face(val a: Int, val b: Int, val c: Int, var depth: Float = 0f)
        private val t = 1.618034f
        private val vertices = arrayOf(
            Vertex(0f, 1f, t), Vertex(0f, -1f, t), Vertex(0f, 1f, -t), Vertex(0f, -1f, -t),
            Vertex(1f, t, 0f), Vertex(-1f, t, 0f), Vertex(1f, -t, 0f), Vertex(-1f, -t, 0f),
            Vertex(t, 0f, 1f), Vertex(t, 0f, -1f), Vertex(-t, 0f, 1f), Vertex(-t, 0f, -1f)
        )
        private val points = Array(vertices.size) { Point() }
        private val edges = mutableListOf<Pair<Int, Int>>()
        private val faces = mutableListOf<Face>()
        private val byDepth = compareByDescending(Face::depth)
        private val path = Path()
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            strokeCap = Paint.Cap.ROUND
            style = Paint.Style.STROKE
        }
        private val rearEdges = Path()
        private val shoulderEdges = Path()
        private val metalEdges = Path()
        private val highlights = Path()
        private val edgeReflections = Path()
        private var glow: Shader? = null
        private var glowTint = 0
        private var glowSize = 0f
        private var facetTint = 0
        private var facetShaders = emptyArray<LinearGradient>()
        private val facetMatrix = Matrix()
        private val facetTransform = floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f)

        private fun facetPalette(color: Int) {
            val tint = (color and 0xfff8f8f8.toInt()) or 0x00030303
            if (facetShaders.isNotEmpty() && facetTint == tint) return
            facetTint = tint
            facetShaders = Array(5) { light ->
                LinearGradient(0f, 0f, 1f, 0f,
                    intArrayOf(ink(0xf0f9fb, 105 + light * 22), ink(tint, 76 + light * 15),
                        ink(0x061013, 212), ink(tint, 95 + light * 24)),
                    floatArrayOf(0f, .20f, .64f, 1f), Shader.TileMode.CLAMP)
            }
        }

        init {
            val link = Array(vertices.size) { BooleanArray(vertices.size) }
            for (a in vertices.indices) {
                for (b in a + 1 until vertices.size) {
                    val dx = vertices[a].x - vertices[b].x
                    val dy = vertices[a].y - vertices[b].y
                    val dz = vertices[a].z - vertices[b].z
                    if (abs(dx * dx + dy * dy + dz * dz - 4f) < .02f) {
                        link[a][b] = true
                        edges.add(a to b)
                    }
                }
            }
            for ((a, b) in edges) {
                for (c in b + 1 until vertices.size) {
                    if (link[a][c] && link[b][c]) faces.add(Face(a, b, c))
                }
            }
        }

        fun draw(canvas: Canvas, width: Float, height: Float, color: Int, seconds: Double) {
            val size = minOf(width, height)
            if (size <= 0) return
            val cx = width / 2f
            val cy = height / 2f - size * .045f + sin(seconds * PI / 3).toFloat() * size * .012f
            val turn = -.54 + seconds * PI / 12
            val c = cos(turn).toFloat()
            val s = sin(turn).toFloat()
            val pitchSin = .174f
            val pitchCos = .985f
            for (i in vertices.indices) {
                val (x, y, z) = vertices[i]
                val xTurn = x * c - z * s
                val depth = x * s + z * c
                val projected = points[i]
                val vertical = y * pitchCos - depth * pitchSin
                projected.z = y * pitchSin + depth * pitchCos
                val scale = size * .226f * 5.8f / (5.8f + projected.z)
                projected.x = cx + (xTurn * .987f + vertical * .159f) * scale
                projected.y = cy + (-xTurn * .159f + vertical * .987f) * scale
            }
            if (glowSize != size || glowTint != color) {
                glow = RadialGradient(0f, 0f, size * .34f,
                    intArrayOf(ink(color, 115), ink(color, 48), ink(color, 0)), null, Shader.TileMode.CLAMP)
                glowSize = size
                glowTint = color
            }
            canvas.save()
            canvas.translate(cx, cy + size * .43f)
            canvas.scale(1f, .12f)
            fill.shader = glow
            canvas.drawCircle(0f, 0f, size * .34f, fill)
            fill.shader = null
            canvas.restore()
            facetPalette(color)
            for (face in faces) face.depth = (points[face.a].z + points[face.b].z + points[face.c].z) / 3
            faces.sortWith(byDepth)
            for (face in faces) {
                val a = points[face.a]
                val b = points[face.b]
                val cPoint = points[face.c]
                path.reset()
                path.moveTo(a.x, a.y)
                path.lineTo(b.x, b.y)
                path.lineTo(cPoint.x, cPoint.y)
                path.close()
                fill.color = if (face.depth > .2f) ink(color, 22) else ink(0x06151a, 133)
                canvas.drawPath(path, fill)
                if (face.depth <= .25f && (abs(b.x - a.x) + abs(cPoint.y - a.y) > .3f)) {
                    val light = ((cy - (a.y + b.y + cPoint.y) / 3) / size + .48f).coerceIn(0f, .99f)
                    val shader = facetShaders[(light * facetShaders.size).toInt()]
                    val dx = (b.x + cPoint.x) / 2 - a.x
                    val dy = (b.y + cPoint.y) / 2 - a.y
                    if (dx * dx + dy * dy < 1f) continue
                    facetTransform[0] = dx
                    facetTransform[1] = -dy
                    facetTransform[2] = a.x
                    facetTransform[3] = dy
                    facetTransform[4] = dx
                    facetTransform[5] = a.y
                    facetMatrix.setValues(facetTransform)
                    shader.setLocalMatrix(facetMatrix)
                    fill.shader = shader
                    fill.alpha = 255
                    canvas.drawPath(path, fill)
                    fill.shader = null
                }
            }
            drawEdges(canvas, size, color)
        }

        private fun drawEdges(canvas: Canvas, size: Float, color: Int) {
            rearEdges.rewind()
            shoulderEdges.rewind()
            metalEdges.rewind()
            highlights.rewind()
            edgeReflections.rewind()
            for ((first, second) in edges) {
                val a = points[first]
                val b = points[second]
                val depth = (a.z + b.z) * .5f
                val front = ((.55f - depth) / .8f).coerceIn(0f, 1f)
                when {
                    front < .45f -> addEdge(rearEdges, a, b)
                    front < .67f -> addEdge(shoulderEdges, a, b)
                    else -> {
                        addEdge(metalEdges, a, b)
                        addEdge(edgeReflections, a, b, size * .004f)
                    }
                }
                if (front >= .45f) addEdge(highlights, a, b)
            }
            edge.strokeWidth = (size * .0022f).coerceAtLeast(1f)
            edge.color = ink(color, 77)
            canvas.drawPath(rearEdges, edge)
            edge.strokeWidth = (size * .013f).coerceAtLeast(2f)
            edge.color = ink(0x385154, 198)
            canvas.drawPath(highlights, edge)
            edge.strokeWidth = (size * .004f).coerceAtLeast(1f)
            edge.color = ink(0xe5f2f3, 149)
            canvas.drawPath(shoulderEdges, edge)
            edge.strokeWidth = (size * .0045f).coerceAtLeast(1.2f)
            edge.color = ink(0xf4fafa, 221)
            canvas.drawPath(metalEdges, edge)
            edge.strokeWidth = (size * .0014f).coerceAtLeast(.6f)
            edge.color = ink(color, 126)
            canvas.drawPath(edgeReflections, edge)
        }

        private fun addEdge(path: Path, a: Point, b: Point, yOffset: Float = 0f) {
            path.moveTo(a.x, a.y + yOffset)
            path.lineTo(b.x, b.y + yOffset)
        }
    }
}

internal enum class BackdropPass { SKIP, DIRECT, RECORD, REPLAY }

// Keep the exact renderer inputs without allocating a cache key per foreground frame.
internal class TvBackdropRetention(private val discard: () -> Unit, private val redraw: () -> Unit) {
    private var valid = false
    private var width = 0
    private var height = 0
    private var style: TvAmbientStyle? = null
    private var base = 0
    private var primary: Int? = null
    private var secondary: Int? = null
    private var accent = 0
    private var intensity = 0f
    private var phase = 0.0

    fun invalidate() { valid = false }

    fun artworkReady() {
        invalidate()
        redraw()
    }

    fun release() {
        invalidate()
        discard()
    }

    inline fun stop(cancel: () -> Unit) {
        cancel()
        release()
    }

    fun pass(fullscreen: Boolean, moving: Boolean, hardware: Boolean, displayList: Boolean, width: Int, height: Int,
             style: TvAmbientStyle, base: Int, primary: Int?, secondary: Int?, accent: Int,
             intensity: Float, phase: Double): BackdropPass {
        if (fullscreen) {
            invalidate()
            return BackdropPass.SKIP
        }
        // Even a zero-delta tick belongs to the animated path. Never record it.
        if (moving) {
            if (valid) release()
            return BackdropPass.DIRECT
        }
        if (!hardware || width <= 0 || height <= 0) return BackdropPass.DIRECT
        if (valid && displayList && this.width == width && this.height == height && this.style == style &&
            this.base == base && this.primary == primary && this.secondary == secondary && this.accent == accent &&
            this.intensity == intensity && this.phase == phase) return BackdropPass.REPLAY
        this.width = width
        this.height = height
        this.style = style
        this.base = base
        this.primary = primary
        this.secondary = secondary
        this.accent = accent
        this.intensity = intensity
        this.phase = phase
        valid = true
        return BackdropPass.RECORD
    }
}
