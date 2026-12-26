package com.example.orbittv

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.view.Choreographer
import android.view.View
import androidx.core.graphics.ColorUtils.blendARGB
import androidx.core.graphics.ColorUtils.setAlphaComponent
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.roundToInt

internal fun TvColorSettings.isDefaultEmerald(material: GlassMaterial) =
    theme == TvTheme.EMERALD && customAccent == null && !rgbEnabled && material.mode == GlassAppearance.NEUTRAL

internal fun emeraldFaceBase(defaultEmerald: Boolean, vividFace: Boolean, emphasized: Boolean, role: GlassRole): Int? =
    if (defaultEmerald && vividFace && !emphasized && role != GlassRole.PLAYBACK && role != GlassRole.CAPTION)
        0xff233933.toInt() else null

/** API 30 transmitting face and directional reflection. View content stays sharp. */
internal class TvGlassDrawable(
    private val density: Float,
    private val role: GlassRole,
    material: GlassMaterial,
    accent: Int,
    private val emphasized: Boolean = false,
    private val liveTint: Boolean = true,
    private val edgeOnly: Boolean = false,
) : GradientDrawable() {
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val shoulder = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val edgeBounds = RectF()
    private val shoulderBounds = RectF()
    private val rimWidth = density.coerceAtLeast(1f)
    private val layered = emphasized || when (role) {
        GlassRole.HEADER, GlassRole.DOCK, GlassRole.MENU, GlassRole.DIALOG, GlassRole.PLAYBACK -> true
        else -> false
    }
    private val rimInset = rimWidth * if (layered) 1.05f else .5f
    private val shoulderInset = 1.3f * rimWidth
    private val highContrast = when (role) {
        GlassRole.PLAYBACK, GlassRole.CAPTION, GlassRole.DIALOG, GlassRole.MENU -> true
        else -> false
    }
    private var appliedMaterial = material
    private var appliedAccent = if (liveTint) accent else OrbitStyle.accent
    private var tint = 0
    private var teal = 0
    private var violet = 0
    private var edgeDirty = true
    var rimExempt = false
        set(value) {
            if (field == value) return
            field = value
            edgeDirty = true
            invalidateSelf()
        }
    private var vividBrowse = false
    var defaultEmerald = false
        set(value) {
            if (field == value) return
            field = value
            paintFace()
            invalidateSelf()
        }

    init {
        cornerRadius = role.radius * density
        orientation = Orientation.TL_BR
        paintFace()
    }

    fun refresh(material: GlassMaterial, accent: Int) {
        // Artwork edges keep their own reflection strength and palette.
        if (edgeOnly) {
            if (appliedMaterial.reducedTransparency != material.reducedTransparency) {
                appliedMaterial = appliedMaterial.copy(reducedTransparency = material.reducedTransparency)
                edgeDirty = true
                invalidateSelf()
            }
            return
        }
        val color = if (liveTint) accent else OrbitStyle.accent
        if (material == appliedMaterial && (appliedAccent == color || material.tvTintStrength == 0f)) return
        appliedMaterial = material
        appliedAccent = color
        paintFace()
    }

    fun useVividBrowse() {
        if (vividBrowse) return
        vividBrowse = true
        paintFace()
    }

    private fun paintFace() {
        val material = appliedMaterial
        val vividFace = vividBrowse && !material.reducedTransparency
        val strength = material.tvTintStrength.coerceIn(0f, 1f)
        val accentWash = strength * when {
            emphasized -> .68f
            role == GlassRole.PLAYBACK -> .30f
            else -> .20f
        }
        val emerald = emeraldFaceBase(defaultEmerald, vividFace, emphasized, role)
        val lightInk = blendARGB(emerald ?: blendARGB(material.mode.tint, 0xff164b49.toInt(), .38f),
            appliedAccent, accentWash)
        val deepInk = blendARGB(emerald ?: blendARGB(0xff080e1c.toInt(), material.mode.tint, .27f), appliedAccent,
            strength * if (emphasized) .28f else .08f)
        val violetInk = if (emerald != null) deepInk else blendARGB(deepInk, 0xff382752.toInt(), if (layered) .43f else .16f)
        val highlight = blendARGB(lightInk, 0xffdbfcf7.toInt(),
            (if (emphasized) .16f else .055f) + material.light * .075f)
        val baseOpacity = material.surfaceOpacity(role)
        val minimum = when {
            role == GlassRole.MENU || role == GlassRole.DIALOG -> .955f
            highContrast -> .89f
            emphasized -> .83f
            // Reserve representable color in Clear mode under the brighter ambient maximum.
            else -> .61f
        }
        fun shade(color: Int, depth: Float): Int {
            val opacity = if (material.reducedTransparency) 1f else (baseOpacity + depth).coerceIn(minimum, .96f)
            // Scale the face colors, not the opacity, as tint is increased. Keep a safety margin
            // over white artwork/video, or over the brighter parts of the bounded ambient palette.
            val backdropMaximum = if (highContrast) 255f else 138f
            val faceMaximum = (if (emphasized) 72f else 60f) - (if (vividFace) 1f else 0f)
            val channelLimit = (faceMaximum - backdropMaximum * (1f - opacity)) / opacity
            val maximum = maxOf(Color.red(color), Color.green(color), Color.blue(color), 1)
            val scale = (channelLimit / maximum).coerceIn(0f, 1f)
            val ink = if (scale == 1f) color else Color.rgb((Color.red(color) * scale).roundToInt(),
                (Color.green(color) * scale).roundToInt(), (Color.blue(color) * scale).roundToInt())
            return setAlphaComponent(ink, (opacity * 255).roundToInt())
        }

        if (edgeOnly) {
            setColor(Color.TRANSPARENT)
        } else if (vividFace) {
            val shadedBody = blendARGB(deepInk, Color.BLACK, .30f)
            val returnLight = blendARGB(violetInk, appliedAccent, strength * .13f)
            setColors(intArrayOf(shade(highlight, -.025f), shade(lightInk, 0f), shade(shadedBody, .04f),
                shade(deepInk, .055f), shade(returnLight, .075f)), floatArrayOf(0f, .17f, .53f, .76f, 1f))
        } else {
            setColors(intArrayOf(shade(highlight, -.075f), shade(lightInk, -.025f),
                shade(deepInk, .055f), shade(violetInk, .075f)), floatArrayOf(0f, .24f, .64f, 1f))
        }
        tint = blendARGB(0xffe0f4f5.toInt(), appliedAccent, strength * .20f)
        teal = blendARGB(0xff79d5d0.toInt(), appliedAccent, strength * if (emphasized) .76f else .28f)
        violet = blendARGB(0xffa795da.toInt(), appliedAccent, strength * .16f)
        edgeDirty = true
    }

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        edgeBounds.set(bounds)
        edgeBounds.inset(rimInset, rimInset)
        shoulderBounds.set(edgeBounds)
        shoulderBounds.inset(shoulderInset, shoulderInset)
        edgeDirty = true
    }

    override fun draw(canvas: Canvas) {
        super.draw(canvas)
        if (bounds.width() < 6 || bounds.height() < 6 || edgeBounds.isEmpty || alpha == 0) return
        if (edgeDirty) {
            val material = appliedMaterial
            val vividEdge = vividBrowse && !material.reducedTransparency
            val white = whiteBrowseRim(defaultEmerald, vividEdge, emphasized, role, rimExempt)
            val rimTint = if (white) Color.WHITE else tint
            val rimTeal = if (white) Color.WHITE else teal
            val rimViolet = if (white) Color.WHITE else violet
            val light = if (material.reducedTransparency) 68f else when {
                vividEdge && edgeOnly -> 43f + material.edge * 42f
                vividEdge && emphasized -> 166f + material.edge * 76f
                vividEdge && layered -> 112f + material.edge * 74f
                emphasized -> 147f + material.edge * 77f
                layered -> 94f + material.edge * 73f
                edgeOnly -> 68f + material.edge * 48f
                else -> 49f + material.edge * 56f
            }
            val left = bounds.left.toFloat()
            val top = bounds.top.toFloat()
            val right = bounds.right.toFloat()
            val bottom = bounds.bottom.toFloat()
            val middleReflection = if (vividEdge) .14f else .20f
            rim.shader = LinearGradient(left, top, right, bottom,
                intArrayOf(setAlphaComponent(rimTint, (light * .65f).roundToInt()),
                    setAlphaComponent(rimTeal, light.roundToInt()),
                    setAlphaComponent(rimTint, (light * middleReflection).roundToInt()),
                    setAlphaComponent(rimViolet, (light * .86f).roundToInt()),
                    setAlphaComponent(rimViolet, (light * .54f).roundToInt())),
                if (vividEdge) floatArrayOf(0f, .15f, .55f, .89f, 1f) else floatArrayOf(0f, .18f, .58f, .91f, 1f),
                Shader.TileMode.CLAMP)
            // The playback and settings rails already have an outside rim.
            // Keep the inner shoulder for independent floating cards only.
            if (layered && role != GlassRole.PLAYBACK && role != GlassRole.SIDEBAR &&
                role != GlassRole.MENU && !material.reducedTransparency) {
                val keyReflection = if (vividEdge) .43f else .32f
                val returnReflection = if (vividEdge) .34f else .26f
                shoulder.shader = LinearGradient(left, top, right, bottom,
                    intArrayOf(Color.TRANSPARENT, setAlphaComponent(rimTeal, (light * keyReflection).roundToInt()),
                        Color.TRANSPARENT, setAlphaComponent(rimViolet, (light * returnReflection).roundToInt())),
                    floatArrayOf(0f, .17f, .51f, 1f), Shader.TileMode.CLAMP)
            } else shoulder.shader = null
            edgeDirty = false
        }
        val radius = (cornerRadius - rimInset).coerceIn(0f, minOf(edgeBounds.width(), edgeBounds.height()) / 2)
        if (shoulder.shader != null && !shoulderBounds.isEmpty) {
            val shoulderRadius = (radius - shoulderInset).coerceAtLeast(0f)
            shoulder.strokeWidth = rimWidth * 1.45f
            shoulder.alpha = alpha
            canvas.drawRoundRect(shoulderBounds, shoulderRadius, shoulderRadius, shoulder)
        }
        rim.strokeWidth = rimWidth
        rim.alpha = alpha
        canvas.drawRoundRect(edgeBounds, radius, radius, rim)
    }
}

internal fun whiteBrowseRim(defaultEmerald: Boolean, vividEdge: Boolean, emphasized: Boolean,
                            role: GlassRole, rimExempt: Boolean) =
    defaultEmerald && vividEdge && !emphasized && role != GlassRole.PLAYBACK && !rimExempt

/** A single bottom fade protects captions while leaving the top of the artwork untouched. */
internal fun orbitTvArtworkScrim(context: Context, radius: Int) = GradientDrawable().apply {
    orientation = GradientDrawable.Orientation.TOP_BOTTOM
    cornerRadius = radius * context.resources.displayMetrics.density
    setColors(
        intArrayOf(0x00060912, 0x00060912, 0xbc060912.toInt(), 0xf0060912.toInt()),
        floatArrayOf(0f, .39f, .61f, 1f),
    )
}

internal fun orbitTvArtworkEdge(context: Context, radius: Int): GradientDrawable =
    TvGlassDrawable(context.resources.displayMetrics.density, GlassRole.CARD, GlassMaterial(), OrbitStyle.accent,
        liveTint = false, edgeOnly = true).apply {
        val owner = tvGlassOwner(context)
        if (owner is MainActivity) {
            TvGlassSurfaces.register(owner, this)
            refresh(owner.orbitGlassMaterial, OrbitStyle.accent)
        }
        cornerRadius = radius * context.resources.displayMetrics.density
    }

private fun tvGlassOwner(context: Context): Context {
    var owner = context
    while (owner is ContextWrapper && owner !is Activity && owner.baseContext !== owner) {
        owner = owner.baseContext
    }
    return owner
}

/** Activity-local refresh on the UI thread. Neither an unattached surface nor its activity is retained. */
internal object TvGlassSurfaces {
    private val emerald = WeakHashMap<Context, Boolean>()
    private val presses = WeakHashMap<Context, WeakHashMap<GradientDrawable, TvPressColors>>()

    // Existing rows must also change while previewing a theme, and revert on cancel.
    fun trackPress(context: Context, drawable: GradientDrawable, selected: Boolean, original: Int) {
        val owner = tvGlassOwner(context)
        val colors = TvPressColors(selected, original)
        presses.getOrPut(owner) { WeakHashMap() }[drawable] = colors
        drawable.setColor(colors.resolve(defaultEmerald(owner)))
    }

    fun defaultEmerald(context: Context): Boolean {
        val owner = tvGlassOwner(context)
        return emerald[owner] == true && !highContrast(owner)
    }

    fun setDefaultEmerald(context: Context, enabled: Boolean) {
        val owner = tvGlassOwner(context)
        if (emerald.put(owner, enabled) != enabled) refreshDefault(owner)
    }

    private fun refreshDefault(owner: Context) {
        val enabled = defaultEmerald(owner)
        byContext[owner]?.forEach { it.defaultEmerald = enabled }
        presses[owner]?.forEach { (drawable, colors) -> drawable.setColor(colors.resolve(enabled)) }
    }

    private val byContext = WeakHashMap<Context, MutableSet<TvGlassDrawable>>()
    private val contrast = WeakHashMap<Context, Boolean>()

    fun highContrast(context: Context): Boolean {
        val owner = tvGlassOwner(context)
        if (owner !in contrast) readContrast(owner)
        return contrast[owner] == true
    }

    fun readContrast(context: Context) {
        val owner = tvGlassOwner(context)
        val high = android.provider.Settings.Secure.getInt(owner.contentResolver,
            "high_text_contrast_enabled", 0) != 0
        if (contrast.put(owner, high) != high) refreshDefault(owner)
    }

    private val pills = WeakHashMap<Context, MutableSet<TvActivePill>>()

    fun activePill(context: Context, radius: Int, material: GlassMaterial, accent: Int): TvActivePill {
        val owner = tvGlassOwner(context)
        val pill = TvActivePill(context.resources.displayMetrics.density, radius, accent,
            material.reducedTransparency || highContrast(owner))
        pills.getOrPut(owner) { Collections.newSetFromMap(WeakHashMap()) }.add(pill)
        return pill
    }

    private val focusPalettes = WeakHashMap<Context, TvFocusPalette>()

    fun register(context: Context, drawable: TvGlassDrawable) {
        val owner = tvGlassOwner(context)
        if (owner is MainActivity) drawable.useVividBrowse()
        drawable.defaultEmerald = defaultEmerald(owner)
        val surfaces = byContext.getOrPut(owner) { Collections.newSetFromMap(WeakHashMap()) }
        surfaces.add(drawable)
    }

    fun refresh(context: Context, material: GlassMaterial, accent: Int) {
        updateFocusAccent(context, accent)
        val owner = tvGlassOwner(context)
        pills[owner]?.let { active ->
            val flat = material.reducedTransparency || highContrast(owner)
            active.forEach { it.refresh(accent, flat) }
        }
        byContext[owner]?.forEach { surface ->
            if (surface.callback != null) surface.refresh(material, accent)
        }
    }

    fun updateFocusAccent(context: Context, accent: Int) = focusPalette(context).updateAccent(accent)

    fun updateMotion(context: Context, allowed: Boolean, jelly: Float) = focusPalette(context).updateMotion(allowed, jelly)

    fun focusForeground(context: Context, radius: Int, preview: Boolean = false): Drawable {
        val owner = tvGlassOwner(context)
        return TvFocusDrawable(context.resources.displayMetrics.density, radius, focusPalette(owner), preview,
            vividBrowse = owner is MainActivity)
    }

    private fun focusPalette(context: Context): TvFocusPalette =
        focusPalettes.getOrPut(tvGlassOwner(context), ::TvFocusPalette)
}

private class TvFocusPalette {
    private val showing = Collections.newSetFromMap(WeakHashMap<TvFocusDrawable, Boolean>())
    private var accent = OrbitStyle.accent
    private var readable: Int? = null
    var elastic = 0f
        private set

    fun updateMotion(allowed: Boolean, amount: Float) {
        val next = if (allowed) amount.coerceIn(0f, 1f) else 0f
        if (elastic == next) return
        elastic = next
        for (edge in showing) if (edge.isVisible) edge.motionChanged()
    }

    fun edgeColor(): Int = readable ?: OrbitGlass.readableAccent(accent).also { readable = it }

    fun updateAccent(color: Int) {
        if (accent == color) return
        accent = color
        readable = null
        for (edge in showing) if (edge.isVisible) edge.invalidateSelf()
    }

    fun show(edge: TvFocusDrawable, visible: Boolean) {
        if (visible) showing.add(edge) else showing.remove(edge)
    }
}

/** Full card edge, with contrast on both light artwork and dark glass. */
private class TvFocusDrawable(
    private val density: Float,
    private val radius: Int,
    private val palette: TvFocusPalette,
    private val preview: Boolean,
    private val vividBrowse: Boolean,
) : Drawable(), TvCardFeedback, Choreographer.FrameCallback {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val frame = RectF()
    private var showing = preview
    private var pressed = false
    private var drawableAlpha = 255
    private val spring = TvMotionSpring()
    private val reflection = RectF()
    private var cardMotion = 1f
    private var framePending = false
    private val strength get() = minOf(cardMotion, palette.elastic)

    override fun updateCardMotion(intensity: Float) {
        if (cardMotion == intensity) return
        cardMotion = intensity
        if (showing) motionChanged()
    }

    fun motionChanged() {
        if (strength <= 0f) stopFeedback()
        invalidateSelf()
    }

    private fun stopFeedback() {
        if (framePending) Choreographer.getInstance().removeFrameCallback(this)
        framePending = false
        spring.snap(if (pressed) 0f else 1f)
    }

    private fun scheduleFrame() {
        if (framePending || !spring.active) return
        framePending = true
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(frameTimeNanos: Long) {
        framePending = false
        val owner = callback as? View
        if (!showing || !isVisible || drawableAlpha == 0 || strength <= 0f || owner == null ||
            !owner.isAttachedToWindow || owner.windowVisibility != View.VISIBLE || !owner.isShown ||
            !android.animation.ValueAnimator.areAnimatorsEnabled()) {
            stopFeedback()
            invalidateSelf()
            return
        }
        if (spring.advance(frameTimeNanos)) scheduleFrame()
        invalidateSelf()
    }

    override fun setVisible(visible: Boolean, restart: Boolean): Boolean {
        if (!visible) stopFeedback()
        return super.setVisible(visible, restart)
    }

    override fun jumpToCurrentState() {
        stopFeedback()
        invalidateSelf()
    }

    init {
        if (preview) palette.show(this, true)
    }

    override fun isStateful() = true

    override fun onStateChange(state: IntArray): Boolean {
        val enabled = android.R.attr.state_enabled in state
        val pressing = enabled && android.R.attr.state_pressed in state
        val visible = preview || pressing || (enabled && android.R.attr.state_focused in state)
        if (showing == visible && pressed == pressing) return false
        if (showing != visible) palette.show(this, visible)
        val entering = !showing
        showing = visible
        pressed = pressing
        if (!visible || !isVisible || preview || strength <= 0f || drawableAlpha == 0) {
            stopFeedback()
        } else {
            // A press can arrive without focus. Subsequent changes preserve velocity.
            if (entering) spring.snap(if (pressed) 1f else 0f)
            val running = spring.active
            spring.retarget(if (pressed) 0f else 1f)
            if (!running) spring.advance(System.nanoTime())
            scheduleFrame()
        }
        invalidateSelf()
        return true
    }

    override fun draw(canvas: Canvas) {
        if (!showing || drawableAlpha == 0) return
        val inset = 2.4f * density
        frame.set(bounds)
        frame.inset(inset, inset)
        if (frame.isEmpty) return
        val curve = (radius * density - inset).coerceIn(0f, minOf(frame.width(), frame.height()) / 2)
        val tone = palette.edgeColor()
        // The contrast separator and graded reflection fit within the original card bounds.
        stroke(canvas, curve, 4.8f, 0xef04080d.toInt())
        if (vividBrowse) {
            stroke(canvas, curve, 4.1f, setAlphaComponent(tone, if (pressed) 103 else 70))
            stroke(canvas, curve, 2.9f, setAlphaComponent(tone, if (pressed) 184 else 132))
            stroke(canvas, curve, if (pressed) 2.1f else 1.75f, tone)
        } else {
            stroke(canvas, curve, 4.1f, setAlphaComponent(tone, if (pressed) 76 else 50))
            stroke(canvas, curve, 2.9f, setAlphaComponent(tone, if (pressed) 156 else 105))
            stroke(canvas, curve, if (pressed) 2.1f else 1.6f, tone)
        }
        drawReflection(canvas, curve, tone)
    }

    private fun drawReflection(canvas: Canvas, curve: Float, tone: Int) {
        if (strength <= 0f || preview || (!spring.active && !pressed) || !isVisible) return
        // The shoulder opens towards the fixed rim. Limit intrusion on wide rows and small labels.
        val contraction = (1f - TvCardPress.shoulderScale(spring.value, strength)) * .5f
        val cap = 3.6f * density
        val x = 2.7f * density + (frame.width() * contraction).coerceIn(-.25f * density, cap)
        val y = 2.7f * density + (frame.height() * contraction).coerceIn(-.25f * density, cap)
        reflection.set(frame)
        reflection.inset(x, y)
        if (!reflection.isEmpty) {
            paint.strokeWidth = density
            val energy = (1f - spring.value + kotlin.math.abs(spring.velocity) * .035f).coerceIn(0f, 1f)
            paint.color = setAlphaComponent(tone, (energy * (54f + 40f * strength)).roundToInt())
            paint.alpha = (Color.alpha(paint.color) * drawableAlpha + 127) / 255
            canvas.drawRoundRect(reflection, (curve - x).coerceAtLeast(0f), (curve - y).coerceAtLeast(0f), paint)
        }
    }

    private fun stroke(canvas: Canvas, curve: Float, width: Float, color: Int) {
        paint.strokeWidth = width * density
        paint.color = color
        paint.alpha = (Color.alpha(color) * drawableAlpha + 127) / 255
        canvas.drawRoundRect(frame, curve, curve, paint)
    }

    override fun setAlpha(alpha: Int) {
        if (drawableAlpha == alpha) return
        drawableAlpha = alpha
        if (alpha == 0) stopFeedback()
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}

internal fun GradientDrawable.refreshTvGlass(material: GlassMaterial, accent: Int) {
    (this as? TvGlassDrawable)?.refresh(material, accent)
}
