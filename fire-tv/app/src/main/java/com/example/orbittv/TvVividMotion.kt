package com.example.orbittv

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/** Geometry travels around the anchored artwork. All positions and rhythms are deterministic. */
internal class TvVividMotion {
    private val colors = IntArray(3)
    private val filters = arrayOfNulls<PorterDuffColorFilter>(3)
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val bounds = RectF()

    fun palette(key: Int, reflection: Int, rim: Int) {
        setTone(0, key)
        setTone(1, reflection)
        setTone(2, rim)
    }

    private fun setTone(index: Int, color: Int) {
        if (colors[index] == color && filters[index] != null) return
        colors[index] = color
        filters[index] = PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN)
    }

    fun draw(canvas: Canvas, scene: TvVividScene, width: Float, height: Float, intensity: Float, angle: Double) {
        for (form in forms[scene.ordinal]) {
            val (shape, pose, drift, tone, opacity) = form
            val orbit = angle + drift.phase
            val dx = sin(orbit).toFloat()
            val dy = cos(orbit).toFloat()
            val bend = sin(2.0 * orbit).toFloat()
            stamp(canvas, shape.bitmap(), width * (pose.x + drift.x * dx), height * (pose.y + drift.y * dy),
                width * pose.width * (1f + drift.breathe * bend), height * pose.height * (1f - drift.breathe * bend),
                pose.tilt + drift.turn * dx, tone, opacity * intensity)
        }
        when (scene) {
            TvVividScene.QUIET_COSMOS -> dust(canvas, width, height, intensity, angle)
            TvVividScene.RAINLIGHT -> rain(canvas, width, height, intensity, angle)
            else -> Unit
        }
    }

    private fun stamp(canvas: Canvas, mask: Bitmap, x: Float, y: Float, width: Float, height: Float,
                      rotation: Float, tone: Int, opacity: Float) {
        if (opacity < 1f) return
        val saved = canvas.save()
        if (rotation != 0f) canvas.rotate(rotation, x, y)
        bounds.set(x - width / 2f, y - height / 2f, x + width / 2f, y + height / 2f)
        brush.colorFilter = filters[tone]
        brush.alpha = opacity.roundToInt().coerceIn(0, 255)
        canvas.drawBitmap(mask, null, bounds, brush)
        brush.colorFilter = null
        canvas.restoreToCount(saved)
    }

    private fun dust(canvas: Canvas, width: Float, height: Float, intensity: Float, angle: Double) {
        for (light in specks) {
            val x = light.x + light.depth * .045f * sin(angle + light.phase).toFloat()
            val y = light.y + light.depth * .018f * cos(angle + light.phase).toFloat()
            brush.color = colors[light.tone]
            brush.alpha = (light.opacity * intensity).roundToInt().coerceIn(0, 255)
            canvas.drawCircle(x * width, y * height, height * (.0010f + light.depth * .0012f), brush)
        }
    }

    private fun rain(canvas: Canvas, width: Float, height: Float, intensity: Float, angle: Double) {
        val cycle = angle / (2.0 * PI)
        val mask = Motif.RAIN.bitmap()
        for (drop in drops) {
            val travel = (cycle + drop.offset) % 1.0
            val y = -.34f + travel.toFloat() * 1.68f
            // Wrap with the trail wholly outside the visible field.
            stamp(canvas, mask, width * drop.x, height * y, width * drop.width, height * drop.length,
                0f, drop.tone, drop.opacity * intensity)
        }
    }

    private data class Form(val shape: Motif, val pose: Pose, val drift: Drift, val tone: Int, val opacity: Int)
    private data class Pose(val x: Float, val y: Float, val width: Float, val height: Float, val tilt: Float)
    private data class Drift(val x: Float, val y: Float, val turn: Float, val breathe: Float, val phase: Float)
    private data class Speck(val x: Float, val y: Float, val depth: Float, val phase: Float, val tone: Int, val opacity: Int)
    private data class Drop(val x: Float, val offset: Float, val width: Float, val length: Float, val tone: Int, val opacity: Int)

    private enum class Motif(val width: Int, val height: Int) {
        CURTAIN(192, 108), PEARL(112, 96), FOLD(192, 108), DUNE(192, 108), VEIL(160, 112),
        ARC(164, 128), CLOUD(140, 96), PETAL(144, 112), RAIN(24, 96);

        private val mask by lazy(LazyThreadSafetyMode.NONE) {
            val pixels = IntArray(width * height) { i ->
                val x = 2.0 * (i % width) / (width - 1.0) - 1.0
                val y = 2.0 * (i / width) / (height - 1.0) - 1.0
                val edge = ease((1.0 - maxOf(abs(x), abs(y))) / .25)
                val alpha = (255.0 * edge * luminance(x, y)).roundToInt().coerceIn(0, 255)
                (alpha shl 24) or 0x00ffffff
            }
            Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        }

        fun bitmap() = mask

        private fun luminance(x: Double, y: Double): Double = when (this) {
            CURTAIN -> {
                val z = y - .38 * sin(2.2 * x) + .18 * x
                val glow = .42 * gaussian(z / .38) + .49 * gaussian((z + .11) / .14) + .32 * gaussian((z - .17) / .05)
                gaussian(x / 1.05) * glow * (.75 + .25 * cos(x * 15.0 + z * 13.0))
            }
            PEARL -> {
                val z = (y + .18 * sin(x * 3.2)) / (.76 - .12 * x)
                val radius = hypot(x, z)
                val key = ease(.54 - .39 * z + .18 * x)
                key * (.89 * gaussian((radius - .76) / .105) + .37 * gaussian((radius - .63) / .23))
            }
            FOLD -> {
                val z = y - .24 * sin(x * 2.4) + .18 * cos(x * 1.35)
                gaussian(x / 1.08) * (.51 * gaussian(z / .32) + .44 * gaussian((z - .14) / .07) +
                    .33 * gaussian((z + .21) / .11))
            }
            DUNE -> {
                val z = y + .22 * cos(x * 2.7 - .4) - .12 * x
                gaussian(x / .94) * (.65 * gaussian(z / .14) + .38 * gaussian((z - .13) / .31))
            }
            VEIL -> {
                val z = y + .30 * x
                gaussian(x / 1.14) * ease((.59 - abs(z)) / .35) * (.34 + .65 * gaussian((z - .33) / .15))
            }
            ARC -> {
                val radius = hypot(x, y * 1.08)
                val rad = atan2(y, x)
                (.23 + .77 * ease(.6 + .45 * cos(rad + 1.4))) *
                    (.61 * gaussian((radius - .72) / .067) + .39 * gaussian((radius - .82) / .11))
            }
            CLOUD -> {
                val radius = hypot(x, y - .16 * sin(x * 3.4))
                val envelope = ease(1.0 - radius) * (.74 + .26 * cos(x * 7.1 + y * 5.0))
                envelope * (.76 + .24 * sin(x * 11.2 - y * 6.0))
            }
            PETAL -> {
                val radial = hypot(x / (.82 + .12 * y), y + .19 * x * x)
                val rim = gaussian((radial - .75) / .12)
                val glow = gaussian((radial - .56) / .25)
                ease(.62 - .54 * y + .21 * x) * (.73 * rim + .39 * glow)
            }
            RAIN -> gaussian(y / .82) * (.68 * gaussian(x / .20) + .26 * gaussian(x / .61))
        }
    }

    private companion object {
        const val KEY = 0
        const val REFLECTION = 1
        const val RIM = 2

        private fun gaussian(value: Double) = exp(-value * value * 2.0)

        private fun ease(value: Double): Double {
            val t = value.coerceIn(0.0, 1.0)
            return t * t * (3.0 - 2.0 * t)
        }

        private val forms = arrayOf(
            // Aurora Silk: corrugated curtains bend in opposite directions.
            arrayOf(
                Form(Motif.CURTAIN, Pose(.16f, .14f, .95f, .52f, -28f),
                    Drift(.062f, .020f, 6f, .06f, 0f), tone = KEY, opacity = 132),
                Form(Motif.CURTAIN, Pose(.84f, .87f, .98f, .61f, -26f),
                    Drift(.054f, .026f, 6f, .07f, 3.14f), tone = KEY, opacity = 133),
                Form(Motif.CURTAIN, Pose(.78f, .05f, .70f, .44f, 16f),
                    Drift(.039f, .018f, 3f, .06f, 1.42f), tone = REFLECTION, opacity = 117),
            ),
            // Liquid Pearls: elliptical bodies and rim lighting float independently.
            arrayOf(
                Form(Motif.PEARL, Pose(.13f, .13f, .48f, .59f, -34f),
                    Drift(.036f, .034f, 6f, .02f, .3f), tone = KEY, opacity = 155),
                Form(Motif.PEARL, Pose(.88f, .89f, .59f, .66f, -24f),
                    Drift(.044f, .041f, 8f, .03f, 2.4f), tone = REFLECTION, opacity = 163),
                Form(Motif.PEARL, Pose(.97f, .08f, .40f, .53f, 40f),
                    Drift(.029f, .039f, 7f, .04f, 4.6f), tone = RIM, opacity = 130),
                Form(Motif.PEARL, Pose(.08f, .87f, .38f, .47f, 28f),
                    Drift(.035f, .031f, 7f, .02f, 5.5f), tone = REFLECTION, opacity = 108),
            ),
            // Midnight Tides: shallow vertical movement over broad sliding folds.
            arrayOf(
                Form(Motif.FOLD, Pose(.32f, .13f, .97f, .47f, -20f),
                    Drift(.062f, .016f, 4f, .03f, 1.6f), tone = REFLECTION, opacity = 142),
                Form(Motif.FOLD, Pose(.74f, .81f, 1.13f, .59f, -23f),
                    Drift(.082f, .023f, 4f, .03f, 3.8f), tone = KEY, opacity = 166),
                Form(Motif.FOLD, Pose(.91f, .22f, .66f, .51f, 23f),
                    Drift(.045f, .016f, 4f, .02f, .3f), tone = RIM, opacity = 110),
            ),
            // Amber Dunes: soft light follows offset crests.
            arrayOf(
                Form(Motif.DUNE, Pose(.70f, .09f, 1.05f, .38f, 8f),
                    Drift(.083f, .035f, 3f, .04f, 1f), tone = KEY, opacity = 166),
                Form(Motif.DUNE, Pose(.26f, .88f, 1.09f, .50f, 17f),
                    Drift(.070f, .026f, 3f, .04f, 3f), tone = REFLECTION, opacity = 148),
                Form(Motif.DUNE, Pose(.71f, .92f, .82f, .34f, -11f),
                    Drift(.062f, .022f, 3f, .04f, 4.4f), tone = KEY, opacity = 125),
            ),
            // Prism Veil: separate planes slide with different angles and excursions.
            arrayOf(
                Form(Motif.VEIL, Pose(.10f, .57f, .92f, .59f, 58f),
                    Drift(.054f, .032f, 7f, .02f, 0f), tone = KEY, opacity = 151),
                Form(Motif.VEIL, Pose(.85f, .13f, 1.02f, .51f, 28f),
                    Drift(.042f, .048f, 5f, .03f, 2.8f), tone = REFLECTION, opacity = 160),
                Form(Motif.VEIL, Pose(.72f, .93f, .86f, .44f, -32f),
                    Drift(.044f, .030f, 4f, .02f, 4.7f), tone = RIM, opacity = 153),
            ),
            // Orbital Haze: large soft arcs pivot around offscreen centers.
            arrayOf(
                Form(Motif.ARC, Pose(-.10f, -.35f, 1.39f, 1.52f, -28f),
                    Drift(.022f, .016f, 10f, .02f, .5f), tone = KEY, opacity = 149),
                Form(Motif.ARC, Pose(1.01f, 1.37f, 1.45f, 1.46f, 157f),
                    Drift(.044f, .024f, 12f, .02f, 3.05f), tone = REFLECTION, opacity = 173),
                Form(Motif.ARC, Pose(1.12f, 1.38f, 1.65f, 1.48f, 125f),
                    Drift(.028f, .019f, 6f, .02f, 4.7f), tone = RIM, opacity = 92),
            ),
            // Velvet Nebula: a slow offset drift and deformation of the shaded cloud shoulders.
            arrayOf(
                Form(Motif.CLOUD, Pose(.83f, .13f, 1.13f, .74f, 15f),
                    Drift(.081f, .065f, 5f, .11f, 1f), tone = KEY, opacity = 166),
                Form(Motif.CLOUD, Pose(.07f, .85f, 1.10f, .82f, 22f),
                    Drift(.083f, .049f, 5f, .12f, 3f), tone = REFLECTION, opacity = 151),
                Form(Motif.CLOUD, Pose(.93f, .04f, .72f, .58f, -16f),
                    Drift(.072f, .039f, 8f, .08f, 4.8f), tone = REFLECTION, opacity = 132),
            ),
            // Quiet Cosmos has steady low-density dust in addition to its outer haze.
            arrayOf(
                Form(Motif.CLOUD, Pose(.24f, .17f, .99f, .60f, -18f),
                    Drift(.049f, .021f, 5f, .04f, 1.2f), tone = REFLECTION, opacity = 122),
                Form(Motif.CLOUD, Pose(.82f, .86f, .89f, .61f, -24f),
                    Drift(.042f, .034f, 6f, .02f, 3.7f), tone = KEY, opacity = 142),
            ),
            // Opal Bloom: the wide petals turn and gently open from diagonally balanced corners.
            arrayOf(
                Form(Motif.PETAL, Pose(.10f, .05f, .69f, .66f, -28f),
                    Drift(.048f, .038f, 13f, .10f, .4f), tone = KEY, opacity = 166),
                Form(Motif.PETAL, Pose(.88f, .11f, .75f, .75f, 41f),
                    Drift(.056f, .025f, 12f, .09f, 2.3f), tone = REFLECTION, opacity = 153),
                Form(Motif.PETAL, Pose(.87f, .89f, .77f, .77f, -32f),
                    Drift(.056f, .031f, 11f, .09f, 3.5f), tone = KEY, opacity = 161),
                Form(Motif.PETAL, Pose(.15f, .91f, .69f, .54f, 24f),
                    Drift(.042f, .039f, 10f, .09f, 5.2f), tone = RIM, opacity = 148),
            ),
            // Rainlight keeps a quiet center between two illuminated banks and descending trails.
            arrayOf(
                Form(Motif.CLOUD, Pose(.07f, .75f, .41f, .97f, -16f),
                    Drift(.021f, .055f, 3f, .03f, .9f), tone = KEY, opacity = 100),
                Form(Motif.CLOUD, Pose(.95f, .28f, .42f, .95f, -16f),
                    Drift(.018f, .043f, 3f, .03f, 4f), tone = REFLECTION, opacity = 92),
            ),
        )

        private val specks = Array(18) { index ->
            val x = (((index * 283 + 143) % 991) / 990f)
            val y = .07f + ((index * 543 + 199) % 193) / 1160f + if (index % 3 == 0) .69f else 0f
            Speck(x, y, .22f + (index % 5) * .15f, index * .81f, if (index % 4 == 0) 0 else 2, 25 + index % 7 * 8)
        }

        private val drops = Array(10) { index ->
            val horizontalOffset = (((index * 13 + 7) % 19) / 19f) * .21f
            val x = if (index % 2 == 0) .02f + horizontalOffset else .98f - horizontalOffset
            Drop(x, (index * .371f) % 1f, .006f + index % 3 * .002f, .16f + index % 4 * .048f,
                index % 2, 61 + index % 5 * 15)
        }
    }
}
