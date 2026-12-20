package com.example.orbittv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import androidx.core.graphics.ColorUtils.blendARGB
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/** Asset names and preview-atlas positions follow the supplied scene manifest. */
internal enum class TvVividScene(
    val id: String, val label: String, val cycleSeconds: Int,
    val ground: Int, val mainLight: Int, val reflectedLight: Int, val rimLight: Int,
) {
    AURORA_SILK("aurora-silk", "Aurora Silk", 72, 0xff071017.toInt(), 0xff2be4b8.toInt(), 0xff9767ff.toInt(), 0xff48f5e3.toInt()),
    LIQUID_PEARLS("liquid-pearls", "Liquid Pearls", 96, 0xff07100f.toInt(), 0xff42ddb9.toInt(), 0xffbb70d7.toInt(), 0xffbfced2.toInt()),
    MIDNIGHT_TIDES("midnight-tides", "Midnight Tides", 80, 0xff070e1a.toInt(), 0xff25c8cb.toInt(), 0xff84e3cd.toInt(), 0xff347ac1.toInt()),
    AMBER_DUNES("amber-dunes", "Amber Dunes", 100, 0xff140a13.toInt(), 0xffd48636.toInt(), 0xffba693e.toInt(), 0xffa45a91.toInt()),
    PRISM_VEIL("prism-veil", "Prism Veil", 90, 0xff0b0a1a.toInt(), 0xff4dd4e2.toInt(), 0xffc87ea7.toInt(), 0xff6755c8.toInt()),
    ORBITAL_HAZE("orbital-haze", "Orbital Haze", 120, 0xff070d18.toInt(), 0xff36cfb0.toInt(), 0xff9469d6.toInt(), 0xff61798e.toInt()),
    VELVET_NEBULA("velvet-nebula", "Velvet Nebula", 110, 0xff110914.toInt(), 0xffa36b9b.toInt(), 0xff8ae5c0.toInt(), 0xff895286.toInt()),
    QUIET_COSMOS("quiet-cosmos", "Quiet Cosmos", 120, 0xff080f20.toInt(), 0xff7462ae.toInt(), 0xff3aafaf.toInt(), 0xff99b9df.toInt()),
    OPAL_BLOOM("opal-bloom", "Opal Bloom", 96, 0xff0d0e17.toInt(), 0xff4ec7a4.toInt(), 0xffdfa7bf.toInt(), 0xffa796d0.toInt()),
    RAINLIGHT("rainlight", "Rainlight", 84, 0xff071211.toInt(), 0xff83b7a4.toInt(), 0xff72c7d4.toInt(), 0xff91c479.toInt());

    fun angle(elapsedSeconds: Double): Double = (elapsedSeconds % cycleSeconds) * (2.0 * PI / cycleSeconds)
}

// Leave two source levels for Android Canvas filtering and premultiplied-alpha rounding.
internal const val vividMaxChannel = 136
private const val vividPigmentLuminanceLimit = .059

/** Keep even a user-entered white palette within the body-text contrast budget. */
internal fun vividPigment(argb: Int): Int {
    val red = argb ushr 16 and 0xff
    val green = argb ushr 8 and 0xff
    val blue = argb and 0xff
    val peak = maxOf(red, green, blue).coerceAtLeast(1)
    val luminance = .2126 * vividLinear(red) + .7152 * vividLinear(green) + .0722 * vividLinear(blue)
    val exposure = minOf(
        1.0, vividPigmentLuminanceLimit / luminance.coerceAtLeast(.001),
        vividLinear(vividMaxChannel) / vividLinear(peak),
    )
    return 0xff000000.toInt() or (vividChannel(red, exposure) shl 16) or
        (vividChannel(green, exposure) shl 8) or vividChannel(blue, exposure)
}

private fun vividLinear(channel: Int): Double {
    val level = channel / 255.0
    return if (level <= .04045) level / 12.92 else ((level + .055) / 1.055).pow(2.4)
}

private fun vividChannel(channel: Int, exposure: Double): Int {
    val level = vividLinear(channel) * exposure
    val encoded = if (level <= .0031308) 12.92 * level else 1.055 * level.pow(1 / 2.4) - .055
    return (encoded * 255).roundToInt().coerceIn(0, vividMaxChannel)
}

/** Native Canvas backdrops with one static artwork image and separately animated light forms. */
internal class TvVividBackdrop(context: Context?, private val thumbnail: Boolean, onReady: (() -> Unit)?) {
    private val art = TvVividArtwork(context?.applicationContext, onReady)
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val bounds = RectF()
    private val source = Rect()
    private class Palette {
        var scene: TvVividScene? = null
        var primary = 0
        var secondary: Int? = null
        var custom = false
        var ground = 0
        var mainTone = 0
        var reflectedTone = 0
        var tint: ColorMatrixColorFilter? = null
        val light = TvVividMotion()

        fun matches(next: TvVividScene, key: Int, reflection: Int?, tinted: Boolean) =
            scene == next && custom == tinted && (!tinted || (primary == key && secondary == reflection))
    }

    // Keep scene artwork outside the palette cache. The renderer still retains just one full image.
    private val palettes = Array(4) { Palette() }
    private var nextSlot = 0
    private var current = palettes[0]
    private val matrix = FloatArray(20).apply { this[18] = 1f }

    fun draw(canvas: Canvas, width: Float, height: Float, next: TvVividScene, key: Int, reflection: Int?,
             custom: Boolean, intensity: Float, elapsedSeconds: Double) {
        if (!current.matches(next, key, reflection, custom)) {
            current = palettes.firstOrNull { it.matches(next, key, reflection, custom) }
                ?: preparePalette(next, key, reflection, custom)
        }
        brush.color = current.ground
        brush.colorFilter = null
        canvas.drawRect(0f, 0f, width, height, brush)
        val strength = intensity.coerceIn(0f, 1.5f)
        if (strength <= 0f) return
        val clip = canvas.save()
        canvas.clipRect(0f, 0f, width, height)
        if (!thumbnail) art.request(next)
        val bitmap = art.image
        val artwork = bitmap ?: art.preview
        if (artwork != null) {
            if (bitmap == null) {
                val x = (next.ordinal % 5) * 128
                val y = (next.ordinal / 5) * 72
                source.set(x, y, x + 128, y + 72)
            }
            val w = maxOf(width, height * (16f / 9f))
            val h = maxOf(height, width * (9f / 16f))
            bounds.set((width - w) / 2f, (height - h) / 2f, (width + w) / 2f, (height + h) / 2f)
            brush.alpha = (strength * 170f).roundToInt()
            brush.colorFilter = current.tint
            canvas.drawBitmap(artwork, if (bitmap == null) source else null, bounds, brush)
        }
        if (!thumbnail) current.light.draw(canvas, next, width, height, strength, next.angle(elapsedSeconds))
        canvas.restoreToCount(clip)
    }

    fun releaseArtwork() = art.release()

    private fun preparePalette(next: TvVividScene, key: Int, reflection: Int?, custom: Boolean): Palette {
        val slot = palettes[nextSlot]
        nextSlot = (nextSlot + 1) % palettes.size
        slot.scene = next
        slot.primary = key
        slot.secondary = reflection
        slot.custom = custom
        val mainLight = vividPigment(if (custom) key else next.mainLight)
        val reflected = vividPigment(if (custom) reflection ?: blendARGB(key, 0xffffffff.toInt(), .24f) else next.reflectedLight)
        val rim = vividPigment(if (custom) blendARGB(mainLight, reflected, .50f) else next.rimLight)
        slot.ground = if (custom) blendARGB(0xff070b10.toInt(), mainLight, .065f) else next.ground
        slot.light.palette(mainLight, reflected, rim)
        slot.tint = if (!custom) null else palettes.firstOrNull {
            it.mainTone == mainLight && it.reflectedTone == reflected && it.tint != null
        }?.tint ?: run {
            // The source art's green detail carries the key. Its other channels carry reflected color.
            for (row in 0..2) {
                val shift = 16 - 8 * row
                val main = (mainLight ushr shift and 0xff) / vividMaxChannel.toFloat()
                val side = (reflected ushr shift and 0xff) / vividMaxChannel.toFloat()
                matrix[row * 5] = .22f * side
                matrix[row * 5 + 1] = .56f * main
                matrix[row * 5 + 2] = .22f * side
            }
            ColorMatrixColorFilter(matrix)
        }
        slot.mainTone = mainLight
        slot.reflectedTone = reflected
        return slot
    }
}

/** One retained full image per visible renderer. Queued changes coalesce to the latest choice. */
private class TvVividArtwork(private val context: Context?, private val onReady: (() -> Unit)?) {
    private var desired: TvVividScene? = null
    private var pending = false
    var image: Bitmap? = null
        private set
    val preview: Bitmap? get() = context?.let(Shared::atlas)

    fun request(scene: TvVividScene) {
        if (scene == desired) return
        desired = scene
        image = null
        if (!pending) loadDesired()
    }

    fun release() {
        desired = null
        image = null
    }

    private fun loadDesired() {
        val scene = desired ?: return
        val app = context ?: return
        pending = true
        try {
            Shared.worker.execute {
                val loaded = Shared.read(app, "${scene.id}.webp")
                Shared.main.post {
                    pending = false
                    if (scene == desired) {
                        image = loaded
                        if (loaded != null) onReady?.invoke()
                    } else loadDesired()
                }
            }
        } catch (_: RejectedExecutionException) {
            pending = false
            // The same artwork still renders from the shared small atlas.
        }
    }

    private object Shared {
        val main = Handler(Looper.getMainLooper())
        val worker = ThreadPoolExecutor(1, 1, 12, TimeUnit.SECONDS, ArrayBlockingQueue(2)) { job ->
            Thread(job, "orbit-vivid-art").apply { isDaemon = true }
        }.apply { allowCoreThreadTimeOut(true) }
        private var preview: Bitmap? = null
        private var previewRead = false

        fun atlas(context: Context): Bitmap? {
            if (!previewRead) {
                previewRead = true
                preview = read(context, "thumbnails.webp")
            }
            return preview
        }

        fun read(context: Context, name: String): Bitmap? = runCatching {
            context.assets.open("vivid-tv/$name").use { file -> BitmapFactory.decodeStream(file) }
        }.getOrNull()
    }
}
