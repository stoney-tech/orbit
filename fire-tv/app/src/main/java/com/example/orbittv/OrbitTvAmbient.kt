package com.example.orbittv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.ColorMatrixColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import androidx.core.graphics.ColorUtils.blendARGB
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

internal enum class TvAmbientStyle(val label: String, val animated: Boolean = true, val vivid: TvVividScene? = null) {
    AURORA("Aurora"),
    CLOUD_DRIFT("Cloud Drift"),
    ORBITAL_WAVES("Orbital Waves"),
    STARFIELD("Starfield"),
    STATIC_GRADIENT("Static Gradient", false),
    AURORA_SILK(TvVividScene.AURORA_SILK),
    LIQUID_PEARLS(TvVividScene.LIQUID_PEARLS),
    MIDNIGHT_TIDES(TvVividScene.MIDNIGHT_TIDES),
    AMBER_DUNES(TvVividScene.AMBER_DUNES),
    PRISM_VEIL(TvVividScene.PRISM_VEIL),
    ORBITAL_HAZE(TvVividScene.ORBITAL_HAZE),
    VELVET_NEBULA(TvVividScene.VELVET_NEBULA),
    QUIET_COSMOS(TvVividScene.QUIET_COSMOS),
    OPAL_BLOOM(TvVividScene.OPAL_BLOOM),
    RAINLIGHT(TvVividScene.RAINLIGHT);

    constructor(scene: TvVividScene) : this(scene.label, vivid = scene)
}

internal fun tvAmbientBase(themeBase: Int, primary: Int?, secondary: Int?): Int {
    if (primary == null) return blendARGB(0xff04070b.toInt(), themeBase, .68f)
    return customGround(primary, secondary)
}

private fun customGround(primary: Int, secondary: Int?): Int {
    val tone = if (secondary == null) primary else blendARGB(primary, secondary, .55f)
    return blendARGB(0xff05080d.toInt(), tone, .045f)
}

/** The thumbnails share the same masks and palette rules, and are rendered only when redrawn. */
internal class TvAmbientThumbnail(
    context: Context,
    private val style: TvAmbientStyle,
    private val primary: Int,
    private val secondary: Int? = null,
    private val base: Int = OrbitStyle.background,
    private val followsAccent: Boolean = true,
) : View(context) {
    private val renderer = TvAmbientRenderer(context, thumbnail = true)

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        renderer.draw(canvas, width.toFloat(), height.toFloat(), style, base, primary, secondary, followsAccent, 1f, 0.0)
    }
}

// Mutually exclusive experiment flags. No default change without Sean's approval.
internal enum class AuroraExperiment { OFF, CACHED_TINT, HALF_SIZE, TWO_STOP }

// Count transitions, including cache hits. A half-second without a change starts a fresh window.
internal class AuroraChurn {
    private val changes = LongArray(8)
    private var next = 0
    private var count = 0
    private var last = 0L
    private var started = false
    var fallback = false
        private set

    fun update(now: Long, changed: Boolean) {
        if (!started || now - last >= 500_000_000L) {
            started = true
            count = 0
            next = 0
            fallback = false
            last = now
            return
        }
        if (!changed) return
        last = now
        if (count == changes.size) {
            if (now - changes[next] < 1_000_000_000L) fallback = true
        } else count++
        changes[next] = now
        next = (next + 1) % changes.size
    }
}

internal fun interface AuroraClock { fun nanos(): Long }

/** Low-resolution, immutable light masks are stretched and colored by the hardware Canvas. */
internal class TvAmbientRenderer(
    context: Context? = null,
    thumbnail: Boolean = false,
    private val experiment: AuroraExperiment = AuroraExperiment.OFF,
    private val clock: AuroraClock? = null,
    onReady: (() -> Unit)? = null,
) {
    private val vivid = lazy(LazyThreadSafetyMode.NONE) { TvVividBackdrop(context, thumbnail, onReady) }
    // Per renderer, FIFO. No boxed lookup key, and no full-size bitmap per palette.
    private class Palette {
        var width = 0f
        var height = 0f
        var base = 0
        var primary = 0
        var secondary: Int? = null
        var followsAccent = false
        var start = 0
        var middle = 0
        var end = 0
        var gradient: Shader? = null
        var first: PorterDuffColorFilter? = null
        var second: PorterDuffColorFilter? = null
        var baked: Bitmap? = null
        var writer: Canvas? = null
        var dirty = true
        var radial: RadialGradient? = null
        var lens: ColorMatrixColorFilter? = null
        var keyTone = 0
        var returnTone = 0
        var stars = 0

        fun matches(w: Float, h: Float, bg: Int, key: Int, other: Int?, follows: Boolean) =
            width == w && height == h && base == bg && primary == key && secondary == other && followsAccent == follows
    }

    private val churn = if (experiment == AuroraExperiment.CACHED_TINT) AuroraChurn() else null
    private val palettes = Array(4) { Palette() }
    private var nextSlot = 0
    private var current = palettes[0]
    private val gradientColors = IntArray(3)
    private val stops = floatArrayOf(0f, .57f, 1f)
    private val groundPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val reflectionPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val lensPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val destination = RectF()
    private val hsv = FloatArray(3)
    private val colloidMatrix = FloatArray(20).apply { this[18] = 1f }

    fun draw(
        canvas: Canvas,
        width: Float,
        height: Float,
        style: TvAmbientStyle,
        base: Int,
        primary: Int,
        secondary: Int?,
        followsAccent: Boolean,
        intensity: Float,
        phase: Double,
    ) {
        if (width <= 0f || height <= 0f) return
        style.vivid?.let { scene ->
            vivid.value.draw(canvas, width, height, scene, primary, secondary, !followsAccent, intensity, phase)
            return
        }
        releaseVividArtwork()
        if (churn != null && style == TvAmbientStyle.AURORA) {
            val changed = current.primary != primary || current.secondary != secondary ||
                current.base != base || current.followsAccent != followsAccent
            churn.update(clock?.nanos() ?: System.nanoTime(), changed)
        }
        if (!current.matches(width, height, base, primary, secondary, followsAccent)) {
            current = palettes.firstOrNull { it.matches(width, height, base, primary, secondary, followsAccent) }
                ?: preparePalette(width, height, base, primary, secondary, followsAccent)
            groundPaint.shader = current.gradient
        }
        canvas.drawRect(0f, 0f, width, height, groundPaint)
        val strength = intensity.coerceIn(0f, 1.5f)
        if (strength == 0f) return
        val firstLight = current.first
        val secondLight = current.second
        val time = phase * .27
        val w = width
        val h = height
        when (style) {
            TvAmbientStyle.AURORA -> {
                val drift = sin(time).toFloat()
                val curl = cos(time * .59).toFloat()
                light(canvas, aurora, w * (.37f + drift * .033f), h * (.15f + curl * .04f),
                    w * 1.02f, h * .74f, -34f + drift * 3f, firstLight, 248f * strength)
                light(canvas, aurora, w * (.82f - curl * .045f), h * (.31f + drift * .035f),
                    w * .97f, h * .65f, -42f + curl * 4f, secondLight, 232f * strength)
                light(canvas, aurora, w * (.52f + curl * .041f), h * (.91f + drift * .056f),
                    w * 1.22f, h * .51f, -26f, firstLight, 184f * strength)
                lens(canvas, w * (.91f + .017f * curl), h * (.76f + .026f * drift),
                    w * .30f, h * .32f, -24f, 171f * strength)
                lens(canvas, w * (.08f - .024f * drift), h * (.70f + .023f * curl),
                    w * .16f, h * .18f, -31f, 126f * strength)
                lens(canvas, w * (.69f - .025f * curl), h * (.16f + .024f * drift),
                    w * .13f, h * .16f, -36f, 134f * strength)
            }
            TvAmbientStyle.CLOUD_DRIFT -> {
                light(canvas, cloud, w * (.28f + .11f * sin(time * .58).toFloat()),
                    h * (.29f + .10f * cos(time * .41).toFloat()), w * 1.15f, h * .96f, -16f,
                    firstLight, 124f * strength)
                light(canvas, cloud, w * (.68f + .12f * cos(time * .47).toFloat()),
                    h * (.60f + .13f * sin(time * .63).toFloat()), w * 1.16f, h * 1.05f, 22f,
                    secondLight, 143f * strength)
                light(canvas, cloud, w * (.88f - .13f * sin(time * .53).toFloat()), h * .10f,
                    w * .85f, h * .70f, 0f, firstLight, 73f * strength)
            }
            TvAmbientStyle.ORBITAL_WAVES -> {
                val drift = sin(time * .49).toFloat()
                light(canvas, orbit, w * (.73f + .04f * drift), h * (1.05f + .05f * drift),
                    w * 1.73f, h * 1.68f, -24f + 4f * drift, firstLight, 162f * strength)
                light(canvas, orbit, w * (.88f - .06f * drift), h * (1.18f - .06f * drift),
                    w * 1.40f, h * 1.63f, -40f + 3f * drift, secondLight, 143f * strength)
            }
            TvAmbientStyle.STARFIELD -> {
                light(canvas, cloud, w * .62f, h * .34f, w * 1.26f, h * 1.09f, -24f,
                    secondLight, 51f * strength)
                paint.colorFilter = null
                paint.color = current.stars
                for (star in stars) {
                    val x = (star.x + .02 * star.depth * sin(time * .21 + star.depth)).toFloat()
                    val y = (star.y + .020 * star.depth * cos(time * .19 + star.depth)).toFloat()
                    val glimmer = .76 + .24 * sin(time + star.x * 12)
                    paint.alpha = (star.alpha * glimmer * strength).roundToInt().coerceIn(0, 220)
                    val radius = ((.00072f + star.depth * .0012f) * h).coerceAtLeast(.62f)
                    canvas.drawCircle(x * w, y * h, radius, paint)
                }
            }
            TvAmbientStyle.STATIC_GRADIENT -> {
                light(canvas, cloud, w * .10f, h * .06f, w * 1.81f, h * 1.52f, -20f,
                    firstLight, 119f * strength)
                light(canvas, cloud, w * 1.04f, h * .99f, w * 1.46f, h * 1.62f, 0f,
                    secondLight, 111f * strength)
            }
            else -> error("Vivid backdrops must use their own render path")
        }
    }

    fun releaseVividArtwork() {
        if (vivid.isInitialized()) vivid.value.releaseArtwork()
    }

    private fun preparePalette(width: Float, height: Float, base: Int, primary: Int, secondary: Int?,
                               followsAccent: Boolean): Palette {
        val slot = palettes[nextSlot]
        nextSlot = (nextSlot + 1) % palettes.size
        val secondaryColor = secondary ?: if (followsAccent) blendARGB(primary, 0xff9149ee.toInt(), .82f)
            else blendARGB(primary, Color.WHITE, .27f)
        val ground = if (followsAccent) tvAmbientBase(base, null, null) else customGround(primary, secondary)
        gradientColors[0] = blendARGB(ground, primary, .033f)
        gradientColors[1] = blendARGB(ground, Color.BLACK, .16f)
        gradientColors[2] = blendARGB(ground, secondaryColor, .029f)
        // LinearGradient copies the stops and colors. Never mutate a cached shader.
        // Small accent changes can round to the same three ground colors.
        slot.gradient = palettes.firstOrNull {
            it.width == width && it.height == height && it.start == gradientColors[0] &&
                it.middle == gradientColors[1] && it.end == gradientColors[2]
        }?.gradient ?: LinearGradient(0f, 0f, width, height, gradientColors, stops, Shader.TileMode.CLAMP)
        slot.start = gradientColors[0]
        slot.middle = gradientColors[1]
        slot.end = gradientColors[2]
        slot.dirty = true
        slot.radial = null
        slot.width = width
        slot.height = height
        slot.base = base
        slot.primary = primary
        slot.secondary = secondary
        slot.followsAccent = followsAccent
        val key = lightTone(primary, followsAccent)
        val reflection = lightTone(secondaryColor, followsAccent)
        slot.first = palettes.firstOrNull { it.keyTone == key && it.first != null }?.first
            ?: PorterDuffColorFilter(key, PorterDuff.Mode.SRC_IN)
        slot.second = palettes.firstOrNull { it.returnTone == reflection && it.second != null }?.second
            ?: PorterDuffColorFilter(reflection, PorterDuff.Mode.SRC_IN)
        slot.lens = palettes.firstOrNull { it.keyTone == key && it.returnTone == reflection && it.lens != null }?.lens
        slot.keyTone = key
        slot.returnTone = reflection
        slot.stars = boundedLight(blendARGB(primary, Color.WHITE, .66f))
        return slot
    }

    private fun lightTone(color: Int, followsAccent: Boolean): Int {
        if (!followsAccent) return boundedLight(color)
        Color.colorToHSV(color, hsv)
        // Keep neutral accents neutral and concentrate their colored light as saturation rises.
        hsv[1] += .9f * hsv[1] * (1f - hsv[1])
        return boundedLight(Color.HSVToColor(hsv))
    }

    private fun boundedLight(color: Int): Int {
        val peak = maxOf(Color.red(color), Color.green(color), Color.blue(color)).coerceAtLeast(1)
        return blendARGB(color, Color.BLACK, 1f - (138f / peak).coerceAtMost(1f))
    }

    private fun buildColloidLight(keyTone: Int, returnTone: Int): ColorMatrixColorFilter {
        // The mask's red and green channels hold key and reflected light. Its alpha carries
        // the silhouette, so each colloid shades and lights the background in one draw.
        colloidMatrix[0] = Color.red(keyTone) / 255f
        colloidMatrix[1] = Color.red(returnTone) / 255f
        colloidMatrix[5] = Color.green(keyTone) / 255f
        colloidMatrix[6] = Color.green(returnTone) / 255f
        colloidMatrix[10] = Color.blue(keyTone) / 255f
        colloidMatrix[11] = Color.blue(returnTone) / 255f
        return ColorMatrixColorFilter(colloidMatrix)
    }

    private fun lens(canvas: Canvas, x: Float, y: Float, width: Float, height: Float,
                     rotation: Float, alpha: Float) {
        if (experiment == AuroraExperiment.TWO_STOP) {
            if (alpha < 1f) return
            // The original field has no literal stops. Approximate its light with a fading ellipse.
            val shader = current.radial ?: RadialGradient(0f, 0f, 1f,
                blendARGB(current.keyTone, current.returnTone, .5f), Color.TRANSPARENT, Shader.TileMode.CLAMP)
                .also { current.radial = it }
            lensPaint.shader = shader
            lensPaint.alpha = alpha.roundToInt().coerceIn(0, 255)
            val saved = canvas.save()
            canvas.translate(x, y)
            canvas.rotate(rotation)
            canvas.scale(width * .5f, height * .41f)
            canvas.drawCircle(0f, 0f, 1f, lensPaint)
            canvas.restoreToCount(saved)
            return
        }
        val filter = current.lens ?: buildColloidLight(current.keyTone, current.returnTone)
            .also { current.lens = it }
        if (churn != null && !churn.fallback) {
            // Each FIFO slot owns a mutable raster. Clear before SRC_OVER so transparent
            // areas cannot retain a previous tint. Never recycle a bitmap held by a display list.
            val tinted = current.baked ?: Bitmap.createBitmap(colloid.width, colloid.height,
                Bitmap.Config.ARGB_8888).also {
                current.baked = it
                current.writer = Canvas(it)
            }
            if (current.dirty) {
                tinted.eraseColor(Color.TRANSPARENT)
                lensPaint.alpha = 255
                lensPaint.colorFilter = filter
                destination.set(0f, 0f, tinted.width.toFloat(), tinted.height.toFloat())
                current.writer!!.drawBitmap(colloid, null, destination, lensPaint)
                current.dirty = false
            }
            light(canvas, tinted, x, y, width, height, rotation, null, alpha)
        } else {
            val mask = if (experiment == AuroraExperiment.HALF_SIZE) smallColloid else colloid
            light(canvas, mask, x, y, width, height, rotation, filter, alpha)
        }
    }

    private fun light(canvas: Canvas, mask: Bitmap, x: Float, y: Float, width: Float, height: Float,
                      rotation: Float, filter: ColorFilter?, alpha: Float) {
        if (alpha < 1f) return
        val saved = canvas.save()
        canvas.rotate(rotation, x, y)
        destination.set(x - width / 2, y - height / 2, x + width / 2, y + height / 2)
        // The three lens draws use one matrix. Keep it installed across frames.
        val brush = when {
            filter is ColorMatrixColorFilter -> lensPaint
            filter === current.second -> reflectionPaint
            else -> paint
        }
        if (brush.colorFilter !== filter) brush.colorFilter = filter
        brush.alpha = alpha.roundToInt().coerceIn(0, 255)
        canvas.drawBitmap(mask, null, destination, brush)
        canvas.restoreToCount(saved)
    }

    private data class Star(val x: Float, val y: Float, val depth: Float, val alpha: Int)

    private companion object {
        val aurora by lazy(LazyThreadSafetyMode.NONE) {
            mask(288, 128) { x, y ->
                val center = .23 * sin(x * 4.2 + .7) + .24 * sin(x * 1.55)
                val distance = y - center
                val spread = .17 + .079 * cos(x * 4.4)
                val crest = .10 + .076 * sin(x * 5.7)
                val envelope = gaussian(x / .90) * gaussian(y / .86)
                val folds = .72 + .18 * sin(x * 23 + y * 7) + .10 * cos(x * 45 - y * 5)
                val localLight = .64 + .56 * gaussian((x + .31) / .44) + .33 * gaussian((x - .49) / .40)
                val edge = ((1.0 - maxOf(abs(x), abs(y))) / .16).coerceIn(0.0, 1.0)
                val taper = edge * edge * (3.0 - 2.0 * edge)
                envelope * taper * folds * (.16 * gaussian(distance / .42) +
                    .65 * gaussian(distance / spread) +
                    .86 * localLight * gaussian((distance + crest) / .064) +
                    .29 * gaussian((distance - spread * 1.17) / .102))
            }
        }
        val colloid by lazy(LazyThreadSafetyMode.NONE) { makeColloid(112, 80) }
        val smallColloid by lazy(LazyThreadSafetyMode.NONE) { makeColloid(56, 40) }

        private fun makeColloid(width: Int, height: Int) =
            bitmap(width, height) { x, y ->
                val fold = .25 * sin(x * 2.65) - .10 * x
                val curve = (y - fold) / (.82 - .15 * x)
                val radius = hypot(x, curve)
                val field = smooth((1.0 - maxOf(abs(x), abs(y))) / .17)
                val body = smooth((.91 - radius) / .25)
                val rim = gaussian((radius - .78) / .085)
                val shoulder = gaussian((radius - .62) / .21)
                val face = smooth(.61 - .56 * curve + .24 * x)
                val back = smooth(.52 + .63 * curve - .28 * x)
                val foldLight = body * gaussian((curve + .30 - .22 * sin(x * 4)) / .20)
                val key = field * face * (.66 * rim + .33 * shoulder + .39 * foldLight)
                val reflection = field * back * (.58 * rim + .38 * shoulder + .13 * body)
                val weight = key + reflection + .53 * field * body
                if (weight <= 0.0) 0 else Color.argb(
                    byte(weight), byte(key / weight), byte(reflection / weight), 0
                )
            }

        private fun smooth(t: Double): Double {
            val u = t.coerceIn(0.0, 1.0)
            return u * u * (3.0 - 2.0 * u)
        }

        val cloud by lazy(LazyThreadSafetyMode.NONE) {
            mask(160, 112) { x, y ->
                val radius = hypot(x, y)
                val boundary = (1.0 - radius).coerceIn(0.0, 1.0)
                val haze = .70 + .10 * sin(x * 7 + y * 5) + .12 * cos(y * 9 - x * 3)
                (boundary * boundary * haze * 1.4).coerceAtMost(1.0)
            }
        }
        val orbit by lazy(LazyThreadSafetyMode.NONE) {
            mask(220, 160) { x, y ->
                val distance = hypot(x, y)
                val angle = atan2(y, x)
                val arc = (.20 + .80 * cos((angle + PI / 2) / 2).let { it * it })
                val body = .54 * gaussian((distance - .68) / .058) + .34 * gaussian((distance - .80) / .042)
                arc * (body + .22 * gaussian((distance - .73) / .13))
            }
        }
        val stars = Array(61) { i ->
            val x = ((i * 6827 + 1531) % 8191) / 8191f
            val y = ((i * 3049 + 3931) % 8191) / 8191f
            Star(x, y, (i % 5 + 2) / 7f, 60 + (i * 41) % 132)
        }

        fun gaussian(distance: Double) = exp(-distance * distance * 2.0)

        private fun byte(value: Double) = (value * 255).roundToInt().coerceIn(0, 255)

        private inline fun mask(width: Int, height: Int, opacity: (Double, Double) -> Double) =
            bitmap(width, height) { x, y -> (byte(opacity(x, y)) shl 24) or 0xffffff }

        private inline fun bitmap(width: Int, height: Int, pixel: (Double, Double) -> Int): Bitmap {
            val pixels = IntArray(width * height) { i ->
                val x = ((i % width) / (width - 1.0)) * 2.0 - 1.0
                val y = ((i / width) / (height - 1.0)) * 2.0 - 1.0
                pixel(x, y)
            }
            return Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        }
    }
}
