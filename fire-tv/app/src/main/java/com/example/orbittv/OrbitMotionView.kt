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
    var reducedMotion = false
    var cycling = false
    var backgroundEnabled = true
        set(value) { if (field != value) { field = value; scheduleDimensionBackdrop() } }
    var targetIntensity = 1f
    var lowDecoration = false
    var decorativeFrameDelay = 32L
    var backgroundSpeed = 1f
    var reactiveBackground = ReactiveBackground.EXISTING
        set(value) {
            if (field == value) return
            field = value
            backdropFailed = null
            scheduleDimensionBackdrop()
        }
    var reactiveBackgroundEnabled = false
    var reactiveEffectsEnabled = true
        set(value) { if (field != value) { field = value; scheduleDimensionBackdrop() } }
    var reactivePalette = DimensionPalette.ORIGINAL
    var dimensionSeed: () -> Float = { .31f }
    var musicPlaying: () -> Boolean = { false }
    var reactiveSensitivity = 1f
    var reactiveIntensity = 1f
        set(value) { if (field != value) { field = value; scheduleDimensionBackdrop() } }
    var reactiveQuality = VisualQuality.AUTO
    /** Set while fullscreen video covers the app, so the ambient backdrop stops redrawing underneath it. */
    var videoActive = false
        set(value) {
            if (field == value) return
            field = value
            if (value) {
                removeDimensionBackdrop()
                stopVisualAnalysis()
            } else scheduleDimensionBackdrop()
            invalidate()
        }
    var tvBackgroundStyle: TvAmbientStyle? = null
    var tvBackgroundBase = OrbitStyle.background
    var tvBackgroundPrimary: Int? = null
    var tvBackgroundSecondary: Int? = null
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
            if (value) {
                tvAmbient?.releaseVividArtwork()
                removeDimensionBackdrop()
            } else scheduleDimensionBackdrop()
        }
    var running = false
        set(value) {
            if (field == value) return
            field = value
            if (!value) {
                cancelAmbientFrame()
                removeCallbacks(pollAudio)
            }
            if (value) {
                xboxSurface?.onResume()
                dimensionStage?.onResume()
                scheduleDimensionBackdrop()
            } else {
                xboxSurface?.onPause()
                dimensionStage?.onPause()
                removeDimensionBackdrop()
                stopVisualAnalysis()
            }
            lastFrame = 0L
            invalidate()
        }
    var sampleXbox: ((WebsiteXboxSignal, Boolean) -> Unit)? = null
    var onVisualActivity: ((Boolean, MusicVisual) -> Unit)? = null
    private var visualActive = false
    private var activeMode: MusicVisual? = null
    private var terrainFallbackSlot: FrameLayout? = null
    private val terrainHistoryDelegate = lazy(LazyThreadSafetyMode.NONE) { ReactiveTerrainHistory() }
    private val terrainHistory by terrainHistoryDelegate
    private val reactiveBackdrop by lazy(LazyThreadSafetyMode.NONE) { ReactiveBackdropVisual() }
    private val fallbackBackdrop by lazy(LazyThreadSafetyMode.NONE) { ReactiveBackdropVisual() }
    private val backdropQuality by lazy(LazyThreadSafetyMode.NONE) { ReactiveTerrainQuality(if (compactGraphics) 1 else 2) }
    private val fallbackQuality by lazy(LazyThreadSafetyMode.NONE) { ReactiveTerrainQuality(if (compactGraphics) 1 else 2) }
    private var reactiveLight = 0f
    private var backgroundNeedsAudio = false
    private var lastReactivePoll = -idlePollMs

    private fun stopVisualAnalysis() {
        if (visualActive) onVisualActivity?.invoke(false, activeMode ?: visualizer)
        visualActive = false
        activeMode = null
        backgroundNeedsAudio = false
        lastReactivePoll = -idlePollMs
        reactiveLight = 0f
        if (terrainHistoryDelegate.isInitialized()) terrainHistory.reset()
        cancelAmbientFrame()
        removeCallbacks(pollAudio)
    }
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
    private var dimensionStage: OrbitDimensionSurface? = null
    private var dimensionBackdrop: OrbitDimensionSurface? = null
    private var backdropFailed: ReactiveBackground? = null
    private var phosphorHint: TextView? = null
    private var dimensionQuietSince = 0L
    private val dimensionMotion by lazy(LazyThreadSafetyMode.NONE) { DimensionMotion() }
    private val dimensionBackgroundMotion by lazy(LazyThreadSafetyMode.NONE) { DimensionMotion() }
    private val reconcileBackdrop = Runnable { updateDimensionBackdrop() }

    private fun scheduleDimensionBackdrop() {
        removeCallbacks(reconcileBackdrop)
        if (isAttachedToWindow) post(reconcileBackdrop)
    }

    private fun removeDimensionBackdrop() {
        val surface = dimensionBackdrop ?: return
        dimensionBackdrop = null
        (surface.parent as? FrameLayout)?.removeView(surface)
    }

    private fun updateDimensionBackdrop() {
        val selected = reactiveBackground.dimension
        val host = parent as? FrameLayout
        val foregroundGpu = visualizerSlot != null && !effectiveVisualizer.usesCanvas
        val visible = selected != null && host != null && backgroundEnabled && reactiveEffectsEnabled &&
            reactiveIntensity > 0f && !visualizerFullscreen && !videoActive && !foregroundGpu &&
            running && screenOn && visibleToUser && windowVisibility == VISIBLE && isShown &&
            backdropFailed != reactiveBackground
        if (!visible) {
            if (dimensionBackdrop != null) { removeDimensionBackdrop(); invalidate() }
            return
        }
        if (dimensionBackdrop?.scene == selected && dimensionBackdrop?.parent === host) return
        removeDimensionBackdrop()
        val surface = OrbitDimensionSurface(context, requireNotNull(selected), compactGraphics, true) { failed ->
            if (dimensionBackdrop === failed) {
                backdropFailed = reactiveBackground
                removeDimensionBackdrop()
                android.widget.Toast.makeText(context, "This background needs graphics support. Using the theme backdrop.",
                    android.widget.Toast.LENGTH_SHORT).show()
                invalidate()
            }
        }
        dimensionBackdrop = surface
        requireNotNull(host).addView(surface, 0, FrameLayout.LayoutParams(-1, -1))
        tvAmbient?.releaseVividArtwork()
        invalidate()
    }
    private val scopeVisual by lazy(LazyThreadSafetyMode.NONE) {
        OrbitScopeVisual(resources.displayMetrics.density, compactGraphics)
    }
    private var visualizerError: TextView? = null

    private fun updateVisualizerSurface() {
        val slot = visualizerSlot
        val mode = effectiveVisualizer
        if (slot == null || mode != MusicVisual.SCOPE) stopTvScope()
        val terrainMode = mode == MusicVisual.PLASMA_TERRAIN
        val gpu = !mode.usesCanvas
        if (terrainFallbackSlot !== slot || !terrainMode) terrainFallbackSlot = null
        if (slot != null && terrainMode && terrainFallbackSlot === slot) return
        if (slot != null && gpu &&
            (visualizerError?.parent === slot && visualizerError?.tag == mode ||
                (mode.dimensionGpu && dimensionStage?.parent === slot && dimensionStage?.scene == mode) ||
                (!mode.dimensionGpu && xboxSurface?.parent === slot && xboxSurface?.terrainMode == terrainMode))) return
        xboxSurface?.let { (it.parent as? FrameLayout)?.removeView(it) }
        dimensionStage?.let { (it.parent as? FrameLayout)?.removeView(it) }
        visualizerError?.let { (it.parent as? FrameLayout)?.removeView(it) }
        phosphorHint?.let { (it.parent as? FrameLayout)?.removeView(it) }
        xboxSurface = null; dimensionStage = null; visualizerError = null; phosphorHint = null
        if (slot != null && gpu) {
            removeDimensionBackdrop()
            if (mode.dimensionGpu) {
                val surface = OrbitDimensionSurface(context, mode, compactGraphics, false) { failed ->
                    if (dimensionStage === failed) {
                        slot.removeView(failed)
                        dimensionStage = null
                        phosphorHint?.let(slot::removeView)
                        phosphorHint = null
                        showGraphicsError(slot, mode)
                    }
                }
                // A GLSurfaceView may draw before the parent receives onDraw.
                surface.prime(dimensionMotion, visualizerOptions, dimensionSeed())
                dimensionStage = surface
                slot.addView(surface, 0, FrameLayout.LayoutParams(-1, -1))
                if (mode == MusicVisual.PHOSPHOR) phosphorHint = TextView(context).apply {
                    text = "Play music to trace decoded audio"
                    setTextColor(0xffc5d6d2.toInt())
                    gravity = Gravity.CENTER
                    textSize = 15f
                    isFocusable = false
                }.also { slot.addView(it, FrameLayout.LayoutParams(-1, -1)) }
                if (!running) surface.onPause()
            } else {
                val surface = WebsiteXboxSurface(context, compactGraphics, terrainMode) { failed ->
                    if (xboxSurface === failed) {
                        slot.removeView(failed)
                        xboxSurface = null
                        if (terrainMode) {
                            terrainFallbackSlot = slot
                            invalidate()
                        } else showGraphicsError(slot, mode)
                    }
                }
                xboxSurface = surface
                slot.addView(surface, 0, FrameLayout.LayoutParams(-1, -1))
                if (!running) surface.onPause()
            }
        }
        scheduleDimensionBackdrop()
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

    private fun refreshMotion() {
        cancelAmbientFrame()
        removeCallbacks(pollAudio)
        lastFrame = 0L
        scheduleDimensionBackdrop()
        if (running && screenOn && visibleToUser) invalidate()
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
        if (!isVisible) stopVisualAnalysis()
        refreshMotion()
    }

    override fun onScreenStateChanged(screenState: Int) {
        super.onScreenStateChanged(screenState)
        screenOn = screenState == SCREEN_STATE_ON
        if (!screenOn) stopVisualAnalysis()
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
            invalidate()
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(reconcileBackdrop)
        dimensionBackdrop = null
        visibleToUser = false
        stopVisualAnalysis()
        cancelAmbientFrame()
        context.contentResolver.unregisterContentObserver(scaleObserver)
        removeCallbacks(pollAudio)
        tvAmbient?.releaseVividArtwork()
        stopTvScope()
        runCatching { context.unregisterReceiver(powerSaveReceiver) }
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility != VISIBLE) {
            removeDimensionBackdrop()
            stopVisualAnalysis()
            tvAmbient?.releaseVividArtwork()
            stopTvScope()
        } else { scheduleDimensionBackdrop(); invalidate() }
    }

    private val gate = VisualizerIdle()
    private val pollAudio = object : Runnable {
        override fun run() {
            if (!running || !screenOn || !visibleToUser || !visualActive || !gate.idle || activeMode?.usesCanvas != true || backgroundNeedsAudio ||
                windowVisibility != VISIBLE || !isShown) return
            if (visualizerSlot?.getGlobalVisibleRect(visible) != true) {
                invalidate()
                return
            }
            val now = SystemClock.elapsedRealtime()
            lastReactivePoll = now
            xboxSignal.wantsReactive = false
            xboxSignal.wantsStereo = false
            sampleXbox?.invoke(xboxSignal, gate.idle) ?: xboxSignal.silence()
            if (gate.update(now, xboxSignal.pcmRms)) postDelayed(this, idlePollMs)
            else invalidate()
        }
    }

    private fun scheduleIdle(mode: MusicVisual) {
        if (!mode.usesCanvas) postInvalidateDelayed(idleXboxFrameMs)
        else if (handler?.hasCallbacks(pollAudio) != true) postDelayed(pollAudio, idlePollMs)
    }

    private fun stopTvScope() {
        if (television && visualActive && activeMode == MusicVisual.SCOPE && !backgroundNeedsAudio) {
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
        val ambientMotion = motion && !powerSave && !videoActive && reactiveEffectsEnabled
        if (ambientMotion && (tvStyle == null || movingTvBackground || reactiveBackground != ReactiveBackground.EXISTING && reactiveEffectsEnabled))
            backgroundPhase += wallDelta * backgroundSpeed
        val animateIntensity = ambientMotion && (tvStyle == null || movingTvBackground)
        intensity += (targetIntensity - intensity) * if (animateIntensity) (frameTime * 8f).coerceIn(0f, 1f) else 1f
        val cyclingNow = cycling && ambientMotion
        val measuredColor = when {
            cyclingNow && lastColor != 0 && now - lastStyle < 120 -> lastColor
            BuildConfig.FIRE_TV && tvAccentSource != null ->
                tvAccentSource?.invoke(now, animationAllowed && !powerSave && !videoActive && reactiveEffectsEnabled) ?: accent
            cyclingNow -> OrbitStyle.cycledAccent(accent, seconds, hue)
            else -> accent
        }

        if (measuredColor != lastColor && (now - lastStyle >= 120 || lastColor == 0 || !cyclingNow)) {
            onColor?.invoke(measuredColor)
            lastStyle = now
            lastColor = measuredColor
        }
        val color = lastColor
        val slot = visualizerSlot
        val mode = effectiveVisualizer
        val terrainSelected = mode == MusicVisual.PLASMA_TERRAIN
        val stageVisible = !videoActive && slot?.isShown == true && slot.getGlobalVisibleRect(visible) &&
            (mode.usesCanvas || xboxSurface != null || dimensionStage != null || terrainFallbackSlot === slot)
        val canvasStage = mode == MusicVisual.SCOPE || mode == MusicVisual.LINES
        val stageMotion = motion && (!mode.dimensionFamily || reactiveEffectsEnabled)
        val backdrop = dimensionBackdrop
        val stageAudio = canAnimate && stageVisible && (canvasStage || stageMotion ||
            (mode == MusicVisual.PHOSPHOR && reactiveEffectsEnabled && musicPlaying()))
        val reactiveStyleVisible = reactiveEffectsEnabled && backgroundEnabled && !visualizerFullscreen && !videoActive &&
            reactiveBackground != ReactiveBackground.EXISTING && (reactiveBackground.dimension == null || backdrop != null)
        // One PCM read for every layer. Legacy scope/lines retain their existing reduced-motion behaviour.
        backgroundNeedsAudio = reactiveEffectsEnabled && reactiveBackgroundEnabled && backgroundEnabled && reactiveIntensity > 0f &&
            ambientMotion && !visualizerFullscreen && (reactiveBackground.dimension == null || backdrop != null)
        val active = stageAudio || backgroundNeedsAudio
        if (active != visualActive || (active && activeMode != mode)) {
            visualActive = active
            activeMode = mode
            onVisualActivity?.invoke(active, mode)
        }
        val wantsStereo = (stageAudio && mode == MusicVisual.PHOSPHOR) ||
            (backgroundNeedsAudio && backdrop?.scene == MusicVisual.PHOSPHOR)
        val wantsReactive = backgroundNeedsAudio || mode.dimensionFamily && stageAudio
        xboxSignal.wantsStereo = wantsStereo
        val sampleNow = active && (!wantsReactive || !gate.idle || now - lastReactivePoll >= idlePollMs)
        if (sampleNow) {
            xboxSignal.wantsReactive = wantsReactive
            lastReactivePoll = now
            sampleXbox?.invoke(xboxSignal, gate.idle) ?: xboxSignal.silence()
        } else if (!active && (stageVisible || reactiveStyleVisible || reactiveLight > .0001f)) xboxSignal.silence()
        val idle = if (sampleNow) gate.update(now, xboxSignal.pcmRms) else gate.idle
        if (terrainSelected && stageVisible || reactiveStyleVisible && reactiveBackground.dimension == null) {
            val sceneMotion = if (terrainSelected && stageVisible) stageMotion else ambientMotion
            terrainHistory.advance(xboxSignal.reactive, System.nanoTime(), wallDelta,
                if (terrainSelected && stageVisible) visualizerOptions.speed else backgroundSpeed,
                if (terrainSelected && stageVisible) visualizerOptions.sensitivity else reactiveSensitivity,
                if (terrainSelected && stageVisible) visualizerOptions.brightness else 1f,
                terrainSelected && stageAudio || backgroundNeedsAudio, sceneMotion)
        }
        val audioLight = if (backgroundNeedsAudio && xboxSignal.reactive.current(System.nanoTime()))
            ((xboxSignal.reactive.bands[0] * .45f + xboxSignal.reactive.bands[1] * .30f +
                xboxSignal.reactive.bands[4] * .25f) * reactiveSensitivity * reactiveIntensity).coerceIn(0f, 1f) else 0f
        reactiveLight = if (ambientMotion && reactiveEffectsEnabled) OrbitReactiveCore.reactiveFollow(reactiveLight, audioLight,
            wallDelta, if (audioLight > reactiveLight) .065f else .28f) else 0f
        val ambientTarget = if (tvStyle != null) 58L else if (compactGraphics || lowDecoration) 80L else 50L
        val movingBackdropDelay = ambientFrameDelay(backgroundSpeed > 0f, cycling, backgroundSpeed, compactGraphics || lowDecoration,
            television = tvStyle != null)
        val audioDelay = if (backgroundNeedsAudio) if (idle) idlePollMs else ambientTarget else null
        val sceneDelay = if (audioDelay == null) movingBackdropDelay else minOf(movingBackdropDelay ?: audioDelay, audioDelay)
        if (!visualizerFullscreen) {
            if (reactiveStyleVisible && backdrop != null) {
                drawDimensionBackground(backdrop, color, wallDelta, ambientMotion)
            } else if (reactiveStyleVisible) {
                tvAmbient?.releaseVividArtwork()
                val neon = reactiveBackground == ReactiveBackground.PLASMA_TERRAIN || reactiveBackground == ReactiveBackground.TERRAIN
                val palette = if (neon) neonColors(color, reactivePalette) else null
                reactiveBackdrop.draw(canvas, width.toFloat(), height.toFloat(), reactiveBackground,
                    palette?.first ?: tvBackgroundPrimary ?: color, palette?.second ?: tvBackgroundSecondary, terrainHistory.frame,
                    if (ambientMotion) backgroundPhase else 0.0,
                    (intensity * reactiveIntensity * .44f).coerceAtMost(.54f),
                    backdropQuality.update(reactiveQuality, wallDelta, (sceneDelay ?: ambientTarget) / 1000f, !ambientMotion))
            } else if (tvStyle != null) {
                val ambient = tvAmbient ?: TvAmbientRenderer(context, onReady = { invalidate() }).also { tvAmbient = it }
                val light = if (backgroundNeedsAudio || reactiveLight > .0001f) intensity * (1f + reactiveLight * .10f) else intensity
                ambient.draw(canvas, width.toFloat(), height.toFloat(), tvStyle, tvBackgroundBase,
                    tvBackgroundPrimary ?: color, tvBackgroundSecondary, tvBackgroundPrimary == null, light, backgroundPhase)
            } else if (backgroundEnabled) drawAmbient(canvas, color, if (ambientMotion) backgroundPhase else 0.0,
                intensity * (1f + reactiveLight * .12f))
        }
        val visibleOrb = !visualizerFullscreen && drawInSlot(canvas, orbSlot) { width, height ->
            orb.draw(canvas, width, height, color, seconds)
        }
        var scopeLive = false
        if (stageVisible && canAnimate) {
            when (mode) {
                MusicVisual.OBSIDIAN, MusicVisual.PRISM, MusicVisual.PHOSPHOR -> {
                    val frame = dimensionMotion.advance(mode, visualizerOptions, xboxSignal, wallDelta, stageMotion,
                        stageAudio, dimensionSeed(), color, 1f, System.nanoTime())
                    frame.targetSeconds = if (television || compactGraphics) .033f else 1f / 60f
                    dimensionStage?.render(frame, visualizerOptions.quality)
                    if (mode == MusicVisual.PHOSPHOR) phosphorHint?.let { hint ->
                        val available = frame.stereo.available
                        val monoFallback = available && frame.stereo.channels == 1 &&
                            visualizerOptions.phosphorMode == PhosphorMode.XY
                        hint.visibility = if (monoFallback || !available && (stageMotion || !musicPlaying()))
                            View.VISIBLE else View.GONE
                        if (hint.visibility == View.VISIBLE) {
                            val message = when {
                                monoFallback -> "Mono audio — showing Waveform"
                                musicPlaying() -> "Decoded audio unavailable for Phosphor"
                                else -> "Play music to trace decoded audio"
                            }
                            if (hint.text != message) hint.text = message
                        }
                    }
                }
                MusicVisual.XBOX, MusicVisual.TUBES, MusicVisual.PLASMA_TERRAIN -> {
                    val surface = xboxSurface
                    if (surface != null) {
                        val frame = xboxMotion.advance(xboxSignal, if (stageMotion) wallDelta else 0f, color, visualizerOptions)
                        frame.terrainMode = terrainSelected
                        frame.terrainPalette = visualizerOptions.palette
                        if (terrainSelected && !visualizerOptions.ambientWhenPaused && !musicPlaying()) frame.dt = 0f
                        frame.throttled = !xboxSignal.active || idle
                        if (terrainSelected) {
                            frame.targetSeconds = if (!television) 1f / 60f else if (visualizerFullscreen) .033f else .042f
                            frame.terrain.copyFrom(terrainHistory.frame)
                            if (stageMotion) {
                                // The terrain and plasma use the same audio snapshot with distinct response curves.
                                val energy = frame.terrain
                                val bass = energy.latest[0] * .38f + energy.latest[1] * .62f
                                frame.bass = (bass * energy.decay * energy.sensitivity).coerceIn(0f, 1f)
                                frame.level = ((energy.latest[2] * .20f + energy.latest[3] * .35f +
                                    energy.latest[4] * .35f + energy.latest[5] * .10f) * energy.decay * energy.sensitivity)
                                    .coerceIn(0f, 1f)
                                frame.beat = xboxSignal.reactive.onset * .28f
                            } else {
                                frame.bass = 0f; frame.level = 0f; frame.beat = 0f; frame.waveLevel = 0f
                                frame.wave.fill(128.toByte())
                            }
                        }
                        surface.render(frame, visualizerOptions.quality)
                    } else if (terrainSelected && terrainFallbackSlot === slot) drawInSlot(canvas, slot) { width, height ->
                        xboxMotion.advance(xboxSignal, if (stageMotion) wallDelta else 0f, color, visualizerOptions)
                        fallbackBackdrop.draw(canvas, width, height, ReactiveBackground.PLASMA_TERRAIN, color, tvBackgroundSecondary,
                            terrainHistory.frame, if (stageMotion) xboxMotion.frame.time.toDouble() else 0.0,
                            visualizerOptions.brightness, fallbackQuality.update(visualizerOptions.quality, wallDelta,
                                if (television) .033f else 1f / 60f, !motion || idle), fullScreen = true)
                    }
                }
                MusicVisual.SCOPE, MusicVisual.LINES -> drawInSlot(canvas, slot) { width, height ->
                    if (idle) signal.silence() else signal.readDesktopAudio(xboxSignal)
                    scopeLive = xboxSignal.active
                    val elapsed = if (idle) 0f
                        else if (motion) wallDelta.coerceAtMost(.1f) else if (running) .067f else 0f
                    if (mode == MusicVisual.SCOPE) {
                        val options = if (television && inlineTvScope) inlineTvScopeOptions else visualizerOptions
                        val target = if (!television) 1f / 60f else if (inlineTvScope) .042f else .033f
                        scopeVisual.draw(canvas, width, height, color, signal, elapsed, options,
                            motion && scopeLive, television && inlineTvScope, target)
                    } else visualRenderer().draw(canvas, width, height, color, mode, signal, elapsed, visualizerOptions,
                        motion, idle = idle)
                }
            }
        }
        // The background remains on the single existing ambient clock, even when it requests PCM.
        val hasLight = (targetIntensity > 0f || intensity > .0001f) && (!reactiveStyleVisible || reactiveIntensity > 0f)
        val drifting = if (reactiveStyleVisible) backgroundSpeed > 0f
            else if (tvStyle == null) backgroundEnabled && backgroundSpeed > 0f else movingTvBackground
        val delay = if (ambientMotion && !visualizerFullscreen && !stageAudio && !visibleOrb) {
            val decorationDelay = ambientFrameDelay(drifting && hasLight, cycling, backgroundSpeed, compactGraphics || lowDecoration,
                television = tvStyle != null)
            if (audioDelay == null) decorationDelay else minOf(decorationDelay ?: audioDelay, audioDelay)
        } else null
        if (delay == null) cancelAmbientFrame()
        if (stageAudio && mode.dimensionGpu) {
            val playing = musicPlaying()
            if (playing) dimensionQuietSince = 0L
            else if (dimensionQuietSince == 0L) dimensionQuietSince = now
            val settling = !playing && now - dimensionQuietSince < 1000L
            val ambient = mode != MusicVisual.PHOSPHOR && visualizerOptions.ambientWhenPaused
            // Delays are paid before the next ViewRoot vsync; one refresh of headroom targets two-refresh pacing.
            val target = 16L
            if (motion && (playing || ambient || settling)) {
                postInvalidateDelayed(if (idle && !settling) 80L else target)
            } else if (playing) postInvalidateDelayed(idlePollMs)
        } else if (stageAudio) {
            if (idle && (motion || canvasStage)) {
                if (backgroundNeedsAudio && canvasStage) postInvalidateDelayed(idlePollMs) else scheduleIdle(mode)
            } else if (television && mode == MusicVisual.SCOPE) {
                postInvalidateDelayed(when {
                    !scopeLive || !motion -> 90L
                    inlineTvScope -> 42L
                    else -> 33L
                })
            } else if (television && terrainSelected && motion) {
                postInvalidateDelayed(if (visualizerFullscreen) 16L else 25L)
            } else if (motion) postInvalidateOnAnimation()
            else if (canvasStage) postInvalidateDelayed(80)
        } else if (motion && visibleOrb && (compactGraphics || lowDecoration)) {
            postInvalidateDelayed(decorativeFrameDelay)
        } else if (motion && visibleOrb) {
            postInvalidateOnAnimation()
        } else if (delay != null && !ambientPending) {
            ambientPending = postDelayed(ambientFrame, delay)
        }
    }

    private var backgroundOptions = MusicVisualOptions()
    private fun drawDimensionBackground(surface: OrbitDimensionSurface, color: Int, elapsed: Float, moving: Boolean) {
        val world = reactiveBackground.world
        val speed = backgroundSpeed
        val sensitivity = reactiveSensitivity * reactiveIntensity
        val options = backgroundOptions
        if (options.world != world || options.palette != reactivePalette || options.speed != speed ||
            options.sensitivity != sensitivity || options.phosphorMode != visualizerOptions.phosphorMode) {
            backgroundOptions = options.copy(world = world, palette = reactivePalette, speed = speed,
                sensitivity = sensitivity, phosphorMode = visualizerOptions.phosphorMode)
        }
        val frame = dimensionBackgroundMotion.advance(surface.scene, backgroundOptions, xboxSignal, elapsed,
            moving, backgroundNeedsAudio, dimensionSeed(), color, (.12f + reactiveIntensity * .25f), System.nanoTime())
        frame.targetSeconds = .058f
        surface.render(frame, reactiveQuality)
    }

    private fun neonColors(color: Int, palette: DimensionPalette): Pair<Int, Int> = when (palette) {
        DimensionPalette.ORIGINAL, DimensionPalette.SPECTRUM -> 0xff19ceff.toInt() to 0xffff39d0.toInt()
        DimensionPalette.WARM -> 0xff817bff.toInt() to 0xffff924d.toInt()
        DimensionPalette.THEME -> color to color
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

    private fun drawAmbient(canvas: Canvas, accent: Int, seconds: Double, light: Float = intensity) {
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
        paint.alpha = (86 * light).toInt().coerceIn(0, 180)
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
            paint.color = ink(accent, ((23 - ring * 2) * light).toInt().coerceIn(0, 64))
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
