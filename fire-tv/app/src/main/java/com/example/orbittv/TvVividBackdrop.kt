package com.example.orbittv

import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.graphics.ColorUtils.blendARGB
import java.lang.ref.WeakReference
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.FutureTask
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
    val peak = maxOf(red, green, blue, 1)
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
internal class TvVividBackdrop(context: Context?, private val thumbnail: Boolean, private val onReady: (() -> Unit)?) {
    private val art = TvVividArtwork(context)
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val bounds = RectF()
    private val source = Rect()
    private val light = TvVividMotion()
    private var scene: TvVividScene? = null
    private var primary = 0
    private var secondary: Int? = null
    private var customPalette = false
    private var ground = 0
    private var tint: ColorMatrixColorFilter? = null

    fun draw(canvas: Canvas, width: Float, height: Float, next: TvVividScene, key: Int, reflection: Int?,
             custom: Boolean, intensity: Float, elapsedSeconds: Double) {
        if (scene != next || custom != customPalette || custom && (key != primary || reflection != secondary)) {
            updatePalette(next, key, reflection, custom)
        }
        brush.color = ground
        brush.colorFilter = null
        canvas.drawRect(0f, 0f, width, height, brush)
        val strength = intensity.coerceIn(0f, 1.5f)
        if (strength <= 0f) return
        val clip = canvas.save()
        canvas.clipRect(0f, 0f, width, height)
        if (!thumbnail) art.request(next, onReady)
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
            brush.colorFilter = tint
            canvas.drawBitmap(artwork, if (bitmap == null) source else null, bounds, brush)
        }
        if (!thumbnail) light.draw(canvas, next, width, height, strength, next.angle(elapsedSeconds))
        canvas.restoreToCount(clip)
    }

    fun releaseArtwork() = art.release()

    private fun updatePalette(next: TvVividScene, key: Int, reflection: Int?, custom: Boolean) {
        scene = next
        primary = key
        secondary = reflection
        customPalette = custom
        val mainLight = vividPigment(if (custom) key else next.mainLight)
        val reflected = vividPigment(if (custom) reflection ?: blendARGB(key, 0xffffffff.toInt(), .24f) else next.reflectedLight)
        val rim = vividPigment(if (custom) blendARGB(mainLight, reflected, .50f) else next.rimLight)
        ground = if (custom) blendARGB(0xff070b10.toInt(), mainLight, .065f) else next.ground
        light.palette(mainLight, reflected, rim)
        tint = if (custom) {
            // The source art's green detail carries the key. Its other channels carry reflected color.
            val matrix = FloatArray(20)
            for (row in 0..2) {
                val shift = 16 - 8 * row
                val main = (mainLight ushr shift and 0xff) / vividMaxChannel.toFloat()
                val side = (reflected ushr shift and 0xff) / vividMaxChannel.toFloat()
                matrix[row * 5] = .22f * side
                matrix[row * 5 + 1] = .56f * main
                matrix[row * 5 + 2] = .22f * side
            }
            matrix[18] = 1f
            ColorMatrixColorFilter(matrix)
        } else null
    }
}

/** One retained full image per visible renderer. Queued changes coalesce to the latest choice. */
private class TvVividArtwork(context: Context?) : Application.ActivityLifecycleCallbacks {
    private val app = context?.applicationContext
    private val activity = context as? Activity
    private var registered = false
    private var ready: (() -> Unit)? = null
    private val loader = app?.let { application ->
        VividArtworkLoader(Shared.worker, { Shared.main.post(it) }, ::onRelease) { scene ->
            Shared.read(application, "${scene.id}.webp")
        }
    }
    val image: Bitmap? get() = loader?.image
    val preview: Bitmap? get() = app?.let(Shared::atlas)

    fun request(scene: TvVividScene, onReady: (() -> Unit)?) {
        val artwork = loader ?: return
        if (scene == artwork.desired) return
        if (!registered && activity != null) {
            activity.registerActivityLifecycleCallbacks(this)
            registered = true
        }
        ready = onReady
        artwork.requestResult(scene) { loaded ->
            val callback = ready
            ready = null
            if (loaded != null) callback?.invoke()
        }
    }

    fun release() {
        loader?.release()
    }

    private fun onRelease() {
        ready = null
        if (registered) {
            activity?.unregisterActivityLifecycleCallbacks(this)
            registered = false
        }
    }

    override fun onActivityStopped(activity: Activity) = release()
    override fun onActivityDestroyed(activity: Activity) = release()
    override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit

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

/** State belongs to the UI thread. Only the decode runs on the worker. */
internal class VividArtworkLoader<T : Any>(
    private val worker: ThreadPoolExecutor,
    private val post: (Runnable) -> Unit,
    private val onRelease: () -> Unit,
    private val read: (TvVividScene) -> T?,
) {
    var desired: TvVividScene? = null
        private set
    private var result: ((T?) -> Unit)? = null
    private var pending: FutureTask<Unit>? = null
    private var generation = 0L
    private var superseded = false
    var image: T? = null
        private set

    fun requestResult(scene: TvVividScene, onResult: (T?) -> Unit) {
        if (scene == desired) return
        desired = scene
        result = onResult
        image = null
        // Coalesce changes, including A -> B -> A, without accepting the old A.
        if (pending == null) load(scene) else superseded = true
    }

    fun release() {
        desired = null
        result = null
        image = null
        pending?.let {
            generation++
            it.cancel(true)
            worker.remove(it)
            pending = null
        }
        onRelease()
    }

    private fun load(scene: TvVividScene) {
        superseded = false
        val token = ++generation
        // An in-flight decode and a posted result must not retain the view.
        val owner = WeakReference(this)
        val decode = read
        val dispatch = post
        val task = FutureTask<Unit> {
            val loaded = decode(scene)
            dispatch(Runnable { owner.get()?.complete(token, loaded) })
        }
        pending = task
        try {
            worker.execute(task)
        } catch (_: RejectedExecutionException) {
            // Only rejection permits another draw of the same scene to retry.
            release()
        }
    }

    private fun complete(token: Long, loaded: T?) {
        if (token != generation) return
        pending = null
        if (superseded) {
            load(checkNotNull(desired))
            return
        }
        image = loaded
        val callback = result
        result = null
        callback?.invoke(loaded)
    }
}
