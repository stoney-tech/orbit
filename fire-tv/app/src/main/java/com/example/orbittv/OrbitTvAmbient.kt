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

/** Low-resolution, immutable light masks are stretched and colored by the hardware Canvas. */
internal class TvAmbientRenderer(
    context: Context? = null,
    thumbnail: Boolean = false,
    onReady: (() -> Unit)? = null,
) {
    private val vivid = lazy(LazyThreadSafetyMode.NONE) { TvVividBackdrop(context, thumbnail, onReady) }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val destination = RectF()
    private val hsv = FloatArray(3)
    private val colloidMatrix = FloatArray(20).apply { this[18] = 1f }
    // TvColorSettings.withPhase rounds to whole degrees. Keep at most one hue
    // wheel for the active surface. Thumbnails only ever need their own palette.
    private class Palette(
        val primary: Int, val secondary: Int?, val follows: Boolean,
        val start: Int, val middle: Int, val end: Int, val gradient: LinearGradient,
        val key: Int, val reflection: Int, val first: PorterDuffColorFilter,
        val second: PorterDuffColorFilter, val stars: Int, var lens: ColorMatrixColorFilter?,
    ) {
        fun matches(color: Int, other: Int?, accent: Boolean) =
            primary == color && secondary == other && follows == accent
    }

    private val limit = if (thumbnail) 1 else 360
    private val palettes = ArrayList<Palette>()
    private var nextSlot = 0
    private var current: Palette? = null
    private var gradientWidth = 0f
    private var gradientHeight = 0f
    private var baseColor = 0
    private val gradientStops = floatArrayOf(0f, .57f, 1f)

    // Indexed traversal avoids iterator allocation when the accent changes.
    private inline fun cached(matches: (Palette) -> Boolean): Palette? {
        for (i in palettes.indices) {
            val entry = palettes[i]
            if (matches(entry)) return entry
        }
        return null
    }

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
        if (base != baseColor || width != gradientWidth || height != gradientHeight) {
            palettes.clear()
            nextSlot = 0
            current = null
            gradientWidth = width
            gradientHeight = height
            baseColor = base
        }
        val palette = current?.takeIf { it.matches(primary, secondary, followsAccent) }
            ?: cached { it.matches(primary, secondary, followsAccent) }
            ?: preparePalette(width, height, base, primary, secondary, followsAccent)
        current = palette
        val firstLight = palette.first
        val secondLight = palette.second
        paint.alpha = 255
        paint.shader = palette.gradient
        canvas.drawRect(0f, 0f, width, height, paint)
        paint.shader = null
        val strength = intensity.coerceIn(0f, 1.5f)
        if (strength == 0f) return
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
                val lensPalette = palette.lens ?: buildColloidLight(palette.key, palette.reflection)
                    .also { palette.lens = it }
                light(canvas, colloid, w * (.91f + .017f * curl), h * (.76f + .026f * drift),
                    w * .30f, h * .32f, -24f, lensPalette, 171f * strength)
                light(canvas, colloid, w * (.08f - .024f * drift), h * (.70f + .023f * curl),
                    w * .16f, h * .18f, -31f, lensPalette, 126f * strength)
                light(canvas, colloid, w * (.69f - .025f * curl), h * (.16f + .024f * drift),
                    w * .13f, h * .16f, -36f, lensPalette, 134f * strength)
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
                paint.color = palette.stars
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
        val secondaryColor = secondary ?: if (followsAccent) blendARGB(primary, 0xff9149ee.toInt(), .82f)
            else blendARGB(primary, Color.WHITE, .27f)
        val ground = tvAmbientBase(base, primary.takeUnless { followsAccent }, secondary)
        val start = blendARGB(ground, primary, .033f)
        val middle = blendARGB(ground, Color.BLACK, .16f)
        val end = blendARGB(ground, secondaryColor, .029f)
        // Compare the exact rounded outputs of each operation independently.
        // Matching gradient stops alone do not imply matching light colors.
        val gradient = cached { it.start == start && it.middle == middle && it.end == end }?.gradient
            ?: LinearGradient(0f, 0f, width, height, intArrayOf(start, middle, end), gradientStops, Shader.TileMode.CLAMP)
        val key = lightTone(primary, followsAccent)
        val reflection = lightTone(secondaryColor, followsAccent)
        val first = cached { it.key == key }?.first ?: PorterDuffColorFilter(key, PorterDuff.Mode.SRC_IN)
        val second = cached { it.reflection == reflection }?.second
            ?: PorterDuffColorFilter(reflection, PorterDuff.Mode.SRC_IN)
        val lens = cached { it.key == key && it.reflection == reflection && it.lens != null }?.lens
        val palette = Palette(primary, secondary, followsAccent, start, middle, end, gradient, key, reflection,
            first, second, boundedLight(blendARGB(primary, Color.WHITE, .66f)), lens)
        if (palettes.size < limit) palettes.add(palette) else {
            palettes[nextSlot] = palette
            nextSlot = (nextSlot + 1) % limit
        }
        return palette
    }

    private fun lightTone(color: Int, followsAccent: Boolean): Int {
        if (!followsAccent) return boundedLight(color)
        Color.colorToHSV(color, hsv)
        // Keep neutral accents neutral and concentrate their colored light as saturation rises.
        hsv[1] += .9f * hsv[1] * (1f - hsv[1])
        return boundedLight(Color.HSVToColor(hsv))
    }

    private fun boundedLight(color: Int): Int {
        val peak = maxOf(Color.red(color), Color.green(color), Color.blue(color), 1)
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

    private fun light(canvas: Canvas, mask: Bitmap, x: Float, y: Float, width: Float, height: Float,
                      rotation: Float, filter: ColorFilter?, alpha: Float) {
        if (alpha < 1f) return
        val saved = canvas.save()
        canvas.rotate(rotation, x, y)
        destination.set(x - width / 2, y - height / 2, x + width / 2, y + height / 2)
        paint.colorFilter = filter
        paint.alpha = alpha.roundToInt().coerceIn(0, 255)
        canvas.drawBitmap(mask, null, destination, paint)
        paint.colorFilter = null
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
        val colloid by lazy(LazyThreadSafetyMode.NONE) {
            bitmap(112, 80) { x, y ->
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
