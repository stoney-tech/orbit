package com.example.orbittv

import android.app.ActivityManager
import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.os.PowerManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.ViewTreeObserver
import android.view.FrameMetrics
import android.view.View
import android.view.Window
import android.widget.FrameLayout
import androidx.core.graphics.ColorUtils
import kotlin.math.roundToInt

internal enum class GlassAppearance(val label: String, val opacity: Float, val diffusion: Float, val tint: Int) {
    NEUTRAL("Neutral Dark", .64f, 1f, 0xff111819.toInt()),
    CLEAR("Clear", .47f, .60f, 0xff101819.toInt()),
    FROSTED("Frosted", .69f, 1.8f, 0xff151a1d.toInt()),
    TINTED("Tinted", .62f, .95f, 0xff171826.toInt()),
    RGB("RGB", .59f, 1f, 0xff14191d.toInt()),
    ADAPTIVE("Adaptive", .52f, 1.25f, 0xff111819.toInt()),
}

internal enum class GlassAdjustment(val label: String) {
    TRANSPARENCY("Transparency"), DIFFUSION("Blur intensity"), REFRACTION("Refraction strength"),
    THICKNESS("Optical thickness"), ROUGHNESS("Surface roughness"), EDGE("Edge reflection"),
    LIGHT("Internal illumination"), SATURATION("Tint saturation"), SHADOW("Shadow"),
    RGB("RGB intensity"), MOTION("Animation intensity"), JELLY("Glass elasticity"),
}

internal data class GlassMaterial(
    val mode: GlassAppearance = GlassAppearance.NEUTRAL,
    val quality: VisualQuality = VisualQuality.AUTO,
    val reducedTransparency: Boolean = false,
    val transmission: Float = .5f,
    val diffusion: Float = .5f,
    val refraction: Float = .5f,
    val thickness: Float = .5f,
    val roughness: Float = .5f,
    val edge: Float = .5f,
    val light: Float = .5f,
    val saturation: Float = .5f,
    val shadow: Float = .5f,
    val rgb: Float = .5f,
    val tint: Int = 0xffaeb8ff.toInt(),
    val motion: Float = .5f,
    val tvTintStrength: Float = .5f,
    val jelly: Float = .5f,
) {
    val opacity get() = (mode.opacity + (.5f - transmission) * .45f).coerceIn(.36f, .93f)
    val glassTint get() = if (mode == GlassAppearance.TINTED) ColorUtils.blendARGB(mode.tint, tint, saturation * .28f)
        else mode.tint
    fun animationMillis(normal: Long) = (normal * (.65 + .7 * motion)).toLong()
}

internal class GlassPreferences(private val settings: SharedPreferences) {
    internal fun key(control: GlassAdjustment) = "glass-${control.name.lowercase(java.util.Locale.ROOT)}"
    fun value(control: GlassAdjustment) = settings.getInt(key(control), 50).coerceIn(0, 100)
    fun adjust(control: GlassAdjustment, value: Int) = settings.edit().putInt(key(control), value).apply()
    var mode: GlassAppearance
        get() = GlassAppearance.entries.firstOrNull { it.name == settings.getString("glass-mode", null) }
            ?: GlassAppearance.NEUTRAL
        set(value) = settings.edit().putString("glass-mode", value.name).apply()
    var quality: VisualQuality
        get() = VisualQuality.entries.firstOrNull { it.name == settings.getString("glass-quality", null) }
            ?: VisualQuality.AUTO
        set(value) = settings.edit().putString("glass-quality", value.name).apply()
    var reducedTransparency: Boolean
        get() = settings.getBoolean("glass-reduced-transparency", false)
        set(value) = settings.edit().putBoolean("glass-reduced-transparency", value).apply()
    var tint: Int
        get() = settings.getInt("glass-tint", 0xffaeb8ff.toInt())
        set(value) = settings.edit().putInt("glass-tint", value).apply()

    fun material(): GlassMaterial {
        fun fraction(adjustment: GlassAdjustment) = value(adjustment) / 100f
        return GlassMaterial(mode, quality, reducedTransparency, fraction(GlassAdjustment.TRANSPARENCY),
            fraction(GlassAdjustment.DIFFUSION), fraction(GlassAdjustment.REFRACTION), fraction(GlassAdjustment.THICKNESS),
            fraction(GlassAdjustment.ROUGHNESS), fraction(GlassAdjustment.EDGE), fraction(GlassAdjustment.LIGHT),
            fraction(GlassAdjustment.SATURATION), fraction(GlassAdjustment.SHADOW), fraction(GlassAdjustment.RGB), tint,
            fraction(GlassAdjustment.MOTION), jelly = fraction(GlassAdjustment.JELLY))
    }

    fun restore() {
        settings.edit().apply {
            GlassAdjustment.entries.forEach { remove(key(it)) }
            remove("glass-mode")
            remove("glass-quality")
            remove("glass-reduced-transparency")
            remove("glass-tint")
        }.apply()
    }
}

internal enum class GlassRole(val radius: Float, val tintLift: Float = 0f, val bevel: Float = 1f) {
    DOCK(24f), HEADER(21f, -.04f), INPUT(16f, -.06f), CONTROL(22f, -.03f),
    MENU(25f, .13f, 1.25f), DIALOG(25f, .17f), SIDEBAR(20f, .06f), PLAYBACK(21f, .10f),
    CARD(14f, -.08f), CAPTION(12f, .16f),
}

internal fun GlassMaterial.surfaceOpacity(role: GlassRole) = (opacity + role.tintLift).coerceIn(.28f, .94f)

internal fun GlassMaterial.fallbackSurface(context: Context, role: GlassRole,
                                           accent: Int = Color.TRANSPARENT, emphasized: Boolean = false,
                                           liveTint: Boolean = true): android.graphics.drawable.GradientDrawable {
    val density = context.resources.displayMetrics.density
    if (BuildConfig.FIRE_TV) {
        return TvGlassDrawable(density, role, this, accent, emphasized, liveTint)
            .also { TvGlassSurfaces.register(context, it) }
    }
    val overlay = if (mode == GlassAppearance.RGB) ColorUtils.blendARGB(glassTint, accent, rgb * .16f)
        else glassTint
    val alpha = if (reducedTransparency) 255 else ((surfaceOpacity(role) + .23f).coerceAtMost(.98f) * 255).roundToInt()
    return android.graphics.drawable.GradientDrawable().apply {
        cornerRadius = role.radius * density
        val localTint = if (accent == Color.TRANSPARENT) glassTint else accent
        val upper = ColorUtils.blendARGB(ColorUtils.blendARGB(overlay, localTint, light * .13f), Color.WHITE, light * .09f)
        val center = ColorUtils.blendARGB(overlay, Color.BLACK, .14f)
        val returnLight = ColorUtils.blendARGB(overlay, localTint, light * .06f)
        setColors(intArrayOf(ColorUtils.setAlphaComponent(upper, alpha), ColorUtils.setAlphaComponent(overlay, alpha),
            ColorUtils.setAlphaComponent(center, alpha), ColorUtils.setAlphaComponent(returnLight, alpha)),
            floatArrayOf(0f, .24f, .66f, 1f))
        orientation = android.graphics.drawable.GradientDrawable.Orientation.TL_BR
        setStroke(density.roundToInt().coerceAtLeast(1),
            ColorUtils.setAlphaComponent(Color.WHITE, if (reducedTransparency) 79 else (26 + 57 * edge).roundToInt()))
    }
}

/** Retains one view display list for the normal scene and all visible, bounded optical tiles. */
internal class OrbitGlassScene(context: Context, private val monitorPacing: Boolean = true) : FrameLayout(context) {
    val underlay = FrameLayout(context)
    val foreground = FrameLayout(context)
    internal val menus = FrameLayout(context).apply { visibility = GONE }
    internal var menuDismiss: (() -> Unit)? = null
    internal var menuRequestClose: (() -> Unit)? = null
    var reducedMotion = false
        set(value) {
            if (field == value) return
            field = value
            updateElasticPolicy()
        }
    var elasticEnabled = true
        set(value) {
            if (field == value) return
            field = value
            updateElasticPolicy()
        }
    var allowMenus = true
    var opticalBackdrop = true
        set(value) {
            if (field == value) return
            field = value
            observePacing()
            updateElasticPolicy()
            invalidate()
        }

    var material = GlassMaterial()
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) TvGlassSurfaces.refresh(context, value, accent)
            observePacing()
            updateElasticPolicy()
            invalidate()
        }
    var backdrop = OrbitStyle.background
        set(value) {
            if (field == value) return
            field = value
            setBackgroundColor(value)
            sceneDirty = true
            invalidate()
        }
    var accent = 0xff62dfbf.toInt()
        set(value) {
            if (field == value) return
            field = value
            if (BuildConfig.FIRE_TV) TvGlassSurfaces.refresh(context, material, value)
            if ((BuildConfig.FIRE_TV || material.mode == GlassAppearance.RGB) && hasSurfaces()) invalidate()
        }

    private val px = context.resources.displayMetrics.density
    private val dock = Lens(GlassRole.DOCK)
    private val header = Lens(GlassRole.HEADER)
    private val input = Lens(GlassRole.INPUT)
    private val menu = Lens(GlassRole.MENU)
    private val surfaces = arrayOf(menu, dock, header, input)
    private val scene = RenderNode("Orbit backdrop")
    private var sceneDirty = true
    private val opticsSupported = !BuildConfig.FIRE_TV && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
    private var shaderUnavailable = false
    private var showingOptics = false
    private val rootMatrix = android.graphics.Matrix()
    private val inverse = android.graphics.Matrix()
    private val mapping = android.graphics.Matrix()
    private val transform = android.graphics.Matrix()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var dim = false
    private val power = context.getSystemService(PowerManager::class.java)
    private val lowRam = context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true
    private val window = (context as? Activity)?.window
    private var pacingObserved = false
    private var sampledFrames = 0
    private var slowSamples = 0
    private var steadySamples = 0
    private var runningLow = false
    private val pacing = Window.OnFrameMetricsAvailableListener { _, metrics, _ ->
        if (++sampledFrames % 8 == 0) {
            val total = metrics.getMetric(FrameMetrics.TOTAL_DURATION)
            if (total > 0) {
                slowSamples = if (total > 24_000_000L) slowSamples + 1 else 0
                steadySamples = if (total < 13_000_000L) steadySamples + 1 else 0
                if (if (runningLow) steadySamples >= 15 else slowSamples >= 5) {
                    runningLow = !runningLow
                    slowSamples = 0
                    steadySamples = 0
                    invalidate()
                }
            }
        }
    }
    private val thermal = PowerManager.OnThermalStatusChangedListener { status ->
        val severe = status >= PowerManager.THERMAL_STATUS_SEVERE
        if (dim != severe) {
            dim = severe
            updateElasticPolicy()
        }
    }
    private var listening = false
    private val focusPosition = IntArray(2)
    private val surfacePosition = IntArray(2)
    private val focusChanges = ViewTreeObserver.OnGlobalFocusChangeListener { _, focused ->
        if (focused != null && elasticAllowed()) {
            for (lens in surfaces) lens.focusArrived(focused)
        }
    }

    private fun elasticAllowed(): Boolean = elasticEnabled && !reducedMotion && !material.reducedTransparency &&
        material.motion > 0f && material.jelly > 0f && opticalBackdrop && !dim && android.animation.ValueAnimator.areAnimatorsEnabled() &&
        isAttachedToWindow && windowVisibility == VISIBLE

    private fun updateElasticPolicy() {
        val allowed = elasticAllowed()
        if (!allowed) surfaces.forEach { it.cancelSpring() }
        if (BuildConfig.FIRE_TV && monitorPacing) TvGlassSurfaces.updateMotion(context, allowed, material.jelly)
        invalidate()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN && elasticAllowed()) {
            for (lens in surfaces) lens.pointerArrived(event.x, event.y)
        }
        return super.dispatchTouchEvent(event)
    }

    override fun dispatchHoverEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_HOVER_ENTER && elasticAllowed()) {
            for (lens in surfaces) lens.pointerArrived(event.x, event.y)
        }
        return super.dispatchHoverEvent(event)
    }

    init {
        setBackgroundColor(backdrop)
        addView(underlay, LayoutParams(-1, -1))
        addView(foreground, LayoutParams(-1, -1))
        addView(menus, LayoutParams(-1, -1))
    }

    fun glassSurface(surface: View?, radius: Float = 24f) = bind(dock, surface, GlassRole.DOCK, radius)
    fun playbackSurface(surface: View?) = bind(dock, surface, GlassRole.PLAYBACK, GlassRole.PLAYBACK.radius)
    // A late fade/detach must not erase a new page's dock.
    fun releasePlaybackSurface(owner: View) {
        if (dock.surface === owner && dock.role == GlassRole.PLAYBACK) playbackSurface(null)
    }
    fun headerSurface(surface: View?) = bind(header, surface, GlassRole.HEADER, GlassRole.HEADER.radius)
    fun inputSurface(surface: View?) = bind(input, surface, GlassRole.INPUT, GlassRole.INPUT.radius)
    fun menuSurface(surface: View?) = bind(menu, surface, GlassRole.MENU, GlassRole.MENU.radius)

    private fun bind(lens: Lens, surface: View?, role: GlassRole, radius: Float) {
        if (lens.surface === surface && lens.role == role && lens.radius == radius) return
        val newlyVisible = lens.surface !== surface && surface != null
        lens.surface = surface
        lens.cancelSpring()
        if (newlyVisible && elasticAllowed()) lens.pulse(.5f, .2f)
        lens.updateRole(role)
        lens.radius = radius
        listenForThermalStatus()
        observePacing()
        invalidate()
    }

    internal fun dismissMenu(): Boolean {
        val close = menuRequestClose ?: return false
        close()
        return true
    }

    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
        if (menuRequestClose != null && event.keyCode == android.view.KeyEvent.KEYCODE_ESCAPE) {
            if (event.action == android.view.KeyEvent.ACTION_UP) dismissMenu()
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    internal fun clearGlassSurfaces() {
        menuDismiss?.invoke()
        glassSurface(null)
        headerSurface(null)
        inputSurface(null)
    }

    private fun hasSurfaces() = dock.surface != null || header.surface != null || input.surface != null || menu.surface != null

    private fun observePacing() {
        val target = window ?: return
        val needed = monitorPacing && isAttachedToWindow && windowVisibility == VISIBLE && hasSurfaces() &&
            opticsSupported && opticalBackdrop && material.quality == VisualQuality.AUTO && !material.reducedTransparency && !lowRam
        if (pacingObserved == needed) return
        if (needed) target.addOnFrameMetricsAvailableListener(pacing, Handler(Looper.getMainLooper()))
        else target.removeOnFrameMetricsAvailableListener(pacing)
        pacingObserved = needed
    }

    private fun listenForThermalStatus() {
        val needed = monitorPacing && isAttachedToWindow && windowVisibility == VISIBLE && hasSurfaces()
        if (listening == needed || power == null) return
        if (needed) {
            dim = power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
            power.addThermalStatusListener(context.mainExecutor, thermal)
        } else power.removeThermalStatusListener(thermal)
        listening = needed
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnGlobalFocusChangeListener(focusChanges)
        updateElasticPolicy()
        listenForThermalStatus()
        observePacing()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility != VISIBLE) releaseBackdrop()
        updateElasticPolicy()
        listenForThermalStatus()
        observePacing()
    }

    override fun onDetachedFromWindow() {
        if (viewTreeObserver.isAlive) viewTreeObserver.removeOnGlobalFocusChangeListener(focusChanges)
        surfaces.forEach { it.cancelSpring() }
        if (BuildConfig.FIRE_TV && monitorPacing) TvGlassSurfaces.updateMotion(context, false, material.jelly)
        menuDismiss?.invoke()
        if (listening) power?.removeThermalStatusListener(thermal)
        listening = false
        if (pacingObserved) window?.removeOnFrameMetricsAvailableListener(pacing)
        pacingObserved = false
        releaseBackdrop()
        super.onDetachedFromWindow()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        sceneDirty = true
    }

    override fun onDescendantInvalidated(child: View, target: View) {
        super.onDescendantInvalidated(child, target)
        if (child === underlay) {
            sceneDirty = true
            if (showingOptics) invalidate()
        } else if (child === menus || child === foreground) {
            // The position of a transforming surface also determines its optical geometry.
            if (showingOptics) invalidate()
        }
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (!hasSurfaces()) {
            if (showingOptics) releaseBackdrop()
            super.dispatchDraw(canvas)
            return
        }
        rootMatrix.reset()
        transformMatrixToGlobal(rootMatrix)
        if (!rootMatrix.invert(inverse)) {
            super.dispatchDraw(canvas)
            return
        }
        val quality = when {
            !opticsSupported || !opticalBackdrop || material.reducedTransparency || dim || !canvas.isHardwareAccelerated -> VisualQuality.LOW
            material.quality == VisualQuality.AUTO -> if (lowRam || runningLow) VisualQuality.LOW else VisualQuality.BALANCED
            else -> material.quality
        }
        val elastic = elasticAllowed()
        val now = SystemClock.uptimeMillis()
        var pixelsLeft = MAX_LENS_PIXELS
        showingOptics = false
        var settling = false
        for (lens in surfaces) {
            lens.locate()
            lens.updateSpring(now, elastic)
            settling = settling || lens.settling
            val used = if (quality != VisualQuality.LOW && lens.visible) lens.prepare(canvas, quality, pixelsLeft) else 0
            if (used > 0) {
                pixelsLeft -= used
                showingOptics = true
            } else lens.release()
        }
        val tvRim = BuildConfig.FIRE_TV && canvas.isHardwareAccelerated && opticalBackdrop &&
            !material.reducedTransparency && !dim && material.quality != VisualQuality.LOW &&
            material.refraction > 0f && surfaces.any(Lens::canDrawTvRim)
        if (tvRim) {
            if (sceneDirty || !scene.hasDisplayList()) recordBackdrop()
            showingOptics = true
        }
        val time = drawingTime
        if (showingOptics) {
            canvas.drawRenderNode(scene)
        } else {
            if (scene.hasDisplayList()) scene.discardDisplayList()
            drawChild(canvas, underlay, time)
        }
        dock.draw(canvas, tvRim)
        header.draw(canvas, tvRim)
        input.draw(canvas, tvRim)
        drawChild(canvas, foreground, time)
        if (menus.visibility == VISIBLE) {
            if (menu.visible) canvas.drawColor(0x2c000000)
            menu.draw(canvas, tvRim)
            drawChild(canvas, menus, time)
        }
        if (settling) postInvalidateOnAnimation()
    }

    private fun recordBackdrop() {
        scene.setPosition(0, 0, width, height)
        val capture = scene.beginRecording()
        try {
            capture.drawColor(backdrop)
            capture.clipRect(underlay.left, underlay.top, underlay.right, underlay.bottom)
            drawChild(capture, underlay, drawingTime)
        } finally {
            scene.endRecording()
        }
        sceneDirty = false
    }

    private fun releaseBackdrop() {
        showingOptics = false
        surfaces.forEach { it.cancelSpring(); it.release() }
        if (scene.hasDisplayList()) scene.discardDisplayList()
        sceneDirty = true
    }

    private inner class Lens(role: GlassRole) {
        var role = role
            private set
        var surface: View? = null
        var radius = role.radius
        var visible = false
            private set
        private val node = RenderNode("Orbit optical tile")
        private val shape = RectF()
        private val area = RectF()
        private val relative = RectF()
        private var corner = 0f
        private var alpha = 1f
        private var shader: Shader? = null
        private var applied: GlassMaterial? = null
        private var appliedQuality = VisualQuality.LOW
        private var appliedCorner = -1f
        private val spring = GlassEdgeSpring()
        private var anchorX = .5f
        private var anchorY = .5f
        private var elasticOffset = 0f
        private var appliedElastic = Float.NaN
        private var appliedAnchorX = Float.NaN
        private var appliedAnchorY = Float.NaN
        private val elasticShape = RectF()
        val settling get() = spring.active

        fun cancelSpring() {
            spring.cancel()
            elasticOffset = 0f
        }

        fun pulse(x: Float, y: Float) {
            anchorX = x.coerceIn(0f, 1f)
            anchorY = y.coerceIn(0f, 1f)
            spring.trigger(SystemClock.uptimeMillis())
            this@OrbitGlassScene.invalidate()
        }

        fun pointerArrived(x: Float, y: Float) {
            if (visible && shape.contains(x, y)) {
                pulse((x - shape.left) / shape.width(), (y - shape.top) / shape.height())
            }
        }

        fun focusArrived(focused: View) {
            val view = surface ?: return
            if (view.width <= 0 || view.height <= 0) return
            var ancestor: View? = focused
            while (ancestor != null && ancestor !== view) ancestor = ancestor.parent as? View
            if (ancestor !== view) return
            focused.getLocationOnScreen(focusPosition)
            view.getLocationOnScreen(surfacePosition)
            pulse((focusPosition[0] - surfacePosition[0] + focused.width * .5f) / view.width,
                (focusPosition[1] - surfacePosition[1] + focused.height * .5f) / view.height)
        }

        fun updateSpring(now: Long, allowed: Boolean) {
            if (!allowed || !visible) cancelSpring()
            else elasticOffset = spring.offset(now, minOf(shape.width(), shape.height()), px, material.jelly)
        }
        private var tvFace: TvGlassDrawable? = null
        private val tvRimPath by lazy(LazyThreadSafetyMode.NONE) { Path() }
        private val innerRim by lazy(LazyThreadSafetyMode.NONE) { RectF() }

        fun updateRole(value: GlassRole) {
            if (role == value) return
            role = value
            applied = null
            tvFace = null
        }

        fun locate() {
            val view = surface
            visible = false
            if (view == null || !view.isShown || view.alpha < .02f || view.width == 0 || view.height == 0) return
            mapping.reset()
            view.transformMatrixToGlobal(mapping)
            transform.setConcat(inverse, mapping)
            shape.set(0f, 0f, view.width.toFloat(), view.height.toFloat())
            transform.mapRect(shape)
            area.set(shape)
            if (!area.intersect(paddingLeft.toFloat(), paddingTop.toFloat(),
                    (width - paddingRight).toFloat(), (height - paddingBottom).toFloat())) return
            corner = (radius * px * view.scaleX.coerceIn(.65f, 1f))
                .coerceAtMost(minOf(shape.width(), shape.height()) * .5f)
            alpha = view.alpha
            visible = true
        }

        fun prepare(canvas: Canvas, quality: VisualQuality, budget: Int): Int {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || shaderUnavailable) return 0
            val margin = (24 * px).roundToInt()
            val left = (area.left.toInt() - margin).coerceAtLeast(0)
            val top = (area.top.toInt() - margin).coerceAtLeast(0)
            val right = (area.right.toInt() + margin).coerceAtMost(width)
            val bottom = (area.bottom.toInt() + margin).coerceAtMost(height)
            val w = right - left
            val h = bottom - top
            if (w !in 1..canvas.maximumBitmapWidth || h !in 1..canvas.maximumBitmapHeight ||
                w.toLong() * h > budget) return 0
            // A recording canvas can only reference a node with a valid display list.
            if (sceneDirty || !scene.hasDisplayList()) recordBackdrop()
            val tileChanged = node.setPosition(left, top, right, bottom)
            node.alpha = alpha
            if (tileChanged || !node.hasDisplayList()) {
                val tile = node.beginRecording()
                try {
                    tile.translate(-left.toFloat(), -top.toFloat())
                    tile.drawRenderNode(scene)
                } finally {
                    node.endRecording()
                }
            }
            val x = shape.left - left
            val y = shape.top - top
            if (tileChanged || applied != material || appliedQuality != quality || appliedCorner != corner ||
                relative.left != x || relative.top != y || relative.right != shape.width() || relative.bottom != shape.height() ||
                appliedElastic != elasticOffset || appliedAnchorX != anchorX || appliedAnchorY != anchorY) {
                try {
                    val program = shader as? RuntimeShader ?: RuntimeShader(OPTICS).also { shader = it }
                    val strength = when (quality) {
                        VisualQuality.ULTRA -> 1.28f
                        VisualQuality.HIGH -> 1.10f
                        else -> .91f
                    }
                    val shift = minOf(15f * px, shape.height() * .19f) * material.refraction * strength
                    val scatter = px * material.mode.diffusion * (1.1f + 3.2f * material.diffusion) *
                        (.6f + .8f * material.roughness)
                    val bevel = minOf((5f + 16f * material.thickness) * px * role.bevel,
                        minOf(shape.height(), shape.width()) * .48f).coerceAtLeast(1f)
                    program.setFloatUniform("panel", x, y, shape.width(), shape.height())
                    program.setFloatUniform("tile", w.toFloat(), h.toFloat())
                    program.setFloatUniform("corner", corner)
                    program.setFloatUniform("optics", shift, scatter, bevel, material.surfaceOpacity(role))
                    program.setFloatUniform("light", material.edge, material.light,
                        if (material.mode == GlassAppearance.ADAPTIVE) 1f else 0f,
                        if (quality > VisualQuality.BALANCED) 1f else 0f)
                    program.setColorUniform("tint", material.glassTint)
                    program.setFloatUniform("saturation", material.saturation)
                    program.setFloatUniform("elastic", anchorX * 2f - 1f, anchorY * 2f - 1f, elasticOffset)
                    node.setRenderEffect(RenderEffect.createRuntimeShaderEffect(program, "scene"))
                    applied = material
                    appliedQuality = quality
                    appliedCorner = corner
                    appliedElastic = elasticOffset
                    appliedAnchorX = anchorX
                    appliedAnchorY = anchorY
                    relative.set(x, y, shape.width(), shape.height())
                } catch (failure: IllegalArgumentException) {
                    android.util.Log.w("OrbitGlass", "Optical shader unavailable on this graphics pipeline", failure)
                    shaderUnavailable = true
                    return 0
                }
            }
            return w * h
        }

        /** Inline surfaces already transmit their backdrop. Replaying them could sample their own contents. */
        fun canDrawTvRim(): Boolean {
            if (!visible || alpha < .92f || role == GlassRole.PLAYBACK) return false
            var parent = surface?.parent
            while (parent != null && parent !== underlay) {
                if (parent === foreground || parent === menus) return true
                parent = parent.parent
            }
            return false
        }

        fun draw(canvas: Canvas, tvRim: Boolean) {
            if (!visible) return
            val state = canvas.save()
            if (material.shadow > 0f && role != GlassRole.INPUT) {
                paint.color = ColorUtils.setAlphaComponent(0x24000000, (36 * alpha).roundToInt())
                paint.setShadowLayer((3 + 10 * material.shadow) * px, 0f, 2 * px, 0x53000000)
                canvas.drawRoundRect(shape, corner, corner, paint)
                paint.clearShadowLayer()
            }
            canvas.clipRect(area)
            if (BuildConfig.FIRE_TV) {
                if (tvRim && canDrawTvRim()) drawTvRim(canvas)
                val face = tvFace ?: TvGlassDrawable(px, role, material, accent).also { tvFace = it }
                face.refresh(material, accent)
                if (face.cornerRadius != corner) face.cornerRadius = corner
                face.setBounds(shape.left.roundToInt(), shape.top.roundToInt(), shape.right.roundToInt(), shape.bottom.roundToInt())
                val opacity = (255 * alpha).roundToInt()
                if (face.alpha != opacity) face.alpha = opacity
                face.draw(canvas)
            } else if (node.hasDisplayList()) canvas.drawRenderNode(node)
            else {
                val fill = when {
                    material.reducedTransparency -> 1f
                    role == GlassRole.PLAYBACK -> (material.surfaceOpacity(role) + .12f).coerceIn(.76f, .94f)
                    else -> (material.surfaceOpacity(role) + .23f).coerceAtMost(.98f)
                }
                paint.color = ColorUtils.setAlphaComponent(material.glassTint, (255 * fill * alpha).roundToInt())
                canvas.drawRoundRect(shape, corner, corner, paint)
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = px
                paint.color = ColorUtils.setAlphaComponent(Color.WHITE,
                    ((if (material.reducedTransparency) 82f else 27f + material.edge * 45f) * alpha).roundToInt())
                canvas.drawRoundRect(shape, corner, corner, paint)
                paint.style = Paint.Style.FILL
            }
            if ((BuildConfig.FIRE_TV || !node.hasDisplayList()) && elasticOffset != 0f) drawElasticReflection(canvas)
            if (!BuildConfig.FIRE_TV && material.mode == GlassAppearance.RGB && !material.reducedTransparency && material.rgb > 0f) {
                paint.color = ColorUtils.setAlphaComponent(accent, (25f * material.rgb * alpha).roundToInt())
                canvas.drawRoundRect(shape, corner, corner, paint)
            }
            canvas.restoreToCount(state)
        }

        private fun drawTvRim(canvas: Canvas) {
            val inset = minOf((3f + 8f * material.thickness) * px * role.bevel, shape.height() * .20f)
            innerRim.set(shape)
            innerRim.inset(inset, inset)
            if (innerRim.isEmpty) return
            val curve = (corner - inset).coerceAtLeast(0f)
            tvRimPath.rewind()
            tvRimPath.fillType = Path.FillType.EVEN_ODD
            tvRimPath.addRoundRect(shape, corner, corner, Path.Direction.CW)
            tvRimPath.addRoundRect(innerRim, curve, curve, Path.Direction.CW)
            val state = canvas.save()
            canvas.clipPath(tvRimPath)
            // Reuse the same underlay display list. Opposing curved lips shift the transmitted scene
            // in opposite directions. The bounded focus impulse changes only their optical displacement.
            val shift = minOf(8f * px, inset) * material.refraction
            val xFlex = elasticOffset * (anchorX * 2f - 1f)
            val yFlex = elasticOffset * (anchorY * 2f - 1f)
            val middle = shape.centerY()
            val top = canvas.save()
            canvas.clipRect(shape.left, shape.top, shape.right, middle)
            canvas.translate(-shift * .65f - xFlex, -shift - yFlex)
            canvas.drawRenderNode(scene)
            canvas.restoreToCount(top)
            val bottom = canvas.save()
            canvas.clipRect(shape.left, middle, shape.right, shape.bottom)
            canvas.translate(shift * .65f - xFlex, shift - yFlex)
            canvas.drawRenderNode(scene)
            canvas.restoreToCount(bottom)
            canvas.restoreToCount(state)
        }

        private fun drawElasticReflection(canvas: Canvas) {
            val inset = (4f * px - elasticOffset).coerceAtLeast(px)
            elasticShape.set(shape)
            elasticShape.inset(inset, inset)
            if (elasticShape.isEmpty) return
            val state = canvas.save()
            val x = shape.left + anchorX * shape.width()
            val y = shape.top + anchorY * shape.height()
            val radius = (minOf(shape.width(), shape.height()) * .75f).coerceAtLeast(px)
            canvas.clipRect(x - radius, y - radius, x + radius, y + radius)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = px
            paint.color = ColorUtils.setAlphaComponent(accent,
                (kotlin.math.abs(elasticOffset) * 22f * material.edge * alpha).roundToInt().coerceIn(0, 62))
            val curve = (corner - inset).coerceAtLeast(0f)
            canvas.drawRoundRect(elasticShape, curve, curve, paint)
            paint.style = Paint.Style.FILL
            canvas.restoreToCount(state)
        }

        fun release() {
            if (node.hasDisplayList()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) node.setRenderEffect(null)
                node.discardDisplayList()
            }
            applied = null
        }
    }

    private companion object {
        // All visible RGBA8 tiles share up to 4.6 MiB before HWUI intermediates.
        const val MAX_LENS_PIXELS = 1_200_000
        const val OPTICS = """
            uniform shader scene;
            uniform float4 panel;
            uniform float2 tile;
            uniform float corner;
            uniform float4 optics;
            uniform float4 light;
            uniform float saturation;
            uniform float3 elastic;
            layout(color) uniform half4 tint;

            half3 sampleScene(float2 xy) {
                return scene.eval(clamp(xy, float2(0.5), tile - 0.5)).rgb;
            }
            half4 main(float2 xy) {
                float2 halfSize = panel.zw * 0.5;
                float2 local = xy - panel.xy - halfSize;
                float2 q = abs(local) - (halfSize - corner);
                float2 curved = max(q, 0.0);
                float curveLength = length(curved);
                float edge = curveLength + min(max(q.x, q.y), 0.0) - corner;
                if (edge > 0.75) return half4(0.0);
                float rim = 1.0 - smoothstep(0.0, optics.z, -edge);
                float2 straight = q.x > q.y ? float2(1.0, 0.0) : float2(0.0, 1.0);
                float2 normal = sign(local) * (curveLength > 0.001 ? curved / curveLength : straight);
                float2 toAnchor = local / max(halfSize, float2(1.0)) - elastic.xy;
                float localFlex = exp(-dot(toAnchor, toAnchor) * 1.8) * elastic.z;
                float2 samplePoint = xy - normal * ((optics.x + localFlex) * rim * rim);
                float diffusion = optics.y * (1.0 - 0.42 * rim);
                half3 background = sampleScene(samplePoint) * 0.40;
                background += 0.15 * (sampleScene(samplePoint + float2(diffusion, 0.0)) +
                                      sampleScene(samplePoint - float2(diffusion, 0.0)) +
                                      sampleScene(samplePoint + float2(0.0, diffusion)) +
                                      sampleScene(samplePoint - float2(0.0, diffusion)));
                if (light.w > 0.5) {
                    float2 diagonal = float2(diffusion * 0.72);
                    background = 0.68 * background + 0.08 * (sampleScene(samplePoint + diagonal) +
                        sampleScene(samplePoint - diagonal) + sampleScene(samplePoint + diagonal * float2(-1.0, 1.0)) +
                        sampleScene(samplePoint + diagonal * float2(1.0, -1.0)));
                }
                float luminance = dot(background, half3(0.2126, 0.7152, 0.0722));
                // Preserve recognisable colours from the scene. Saturation increases chroma around
                // its own luminance, never adds an unrelated white or blue cast.
                half3 localColor = clamp(half3(luminance) + (background - half3(luminance)) *
                    (1.0 + 0.52 * saturation), 0.0, 1.0);
                float opacity = clamp(optics.w + light.z * smoothstep(0.18, 0.68, luminance) * 0.24, 0.0, 0.93);
                half3 transmitted = mix(localColor, tint.rgb, opacity);
                transmitted *= min(1.0, 0.35 / max(dot(transmitted, half3(0.2126, 0.7152, 0.0722)), 0.001));
                float facing = 0.23 + 0.77 * max(0.0, dot(normal, normalize(float2(-0.57, -0.82))));
                float glint = exp(-abs(edge + 0.9) * 0.68) * (0.06 + light.x * 0.20) * facing;
                float reflection = rim * rim * (0.031 + luminance * 0.24) * light.y;
                // Local grazing reflection reuses the existing bounded tile.
                float falloff = smoothstep(-0.95, 0.75, -local.y / max(halfSize.y, 1.0));
                transmitted += (localColor - transmitted) * (0.08 * falloff * light.y);
                transmitted += glint * mix(half3(0.76, 0.82, 0.85), localColor, 0.52);
                transmitted += reflection * (half3(0.18) + localColor * 1.15) * facing;
                float brightest = max(transmitted.r, max(transmitted.g, transmitted.b));
                transmitted *= min(1.0, 0.86 / max(brightest, 0.001));
                float mask = 1.0 - smoothstep(-0.75, 0.75, edge);
                return half4(clamp(transmitted, 0.0, 1.0) * mask, mask);
            }
        """
    }
}
