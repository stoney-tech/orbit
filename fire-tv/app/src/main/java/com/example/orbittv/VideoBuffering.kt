package com.example.orbittv

import android.app.ActivityManager
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.graphics.drawable.LayerDrawable
import android.net.ConnectivityManager
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.net.NetworkCapabilities
import android.os.Process
import android.widget.SeekBar
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

internal enum class VideoBufferMode(val label: String) {
    AUTO("Automatic"), LOW("Low Latency"), BALANCED("Balanced"), EXTENDED("Extended Buffer"), CUSTOM("Custom")
}

internal data class VideoBufferPlan(
    val playingSeconds: Int, val pausedSeconds: Int, val initialSeconds: Int, val recoverySeconds: Int,
    val memoryMiB: Int, val diskMiB: Int,
)

internal class VideoBuffering(private val settings: SharedPreferences) {
    val mode get() = VideoBufferMode.entries.firstOrNull { it.name == settings.getString("video-buffer-mode", "") }
        ?: VideoBufferMode.AUTO
    val continuePaused get() = settings.getBoolean("video-buffer-while-paused", true)
    val forwardSeconds get() = settings.getInt("video-buffer-seconds", 60).coerceIn(10, 180)
    val maximumMiB get() = settings.getInt("video-buffer-mib", 96).coerceIn(16, 256)
    val wifiOnly get() = settings.getBoolean("video-buffer-wifi", true)

    fun plan(context: Context): VideoBufferPlan {
        val activity = context.getSystemService(ActivityManager::class.java)
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        val network = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
        val wifi = network?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        val constrained = activity.isLowRamDevice || connectivity.isActiveNetworkMetered ||
            (network?.linkDownstreamBandwidthKbps ?: 0) in 1..3_000
        val memoryCeiling = (activity.memoryClass / 3).coerceIn(24, 128)
        val extended = !wifiOnly || wifi
        val plan = when (mode) {
            VideoBufferMode.AUTO -> if (constrained) VideoBufferPlan(30, 65, 2, 5, 48, 0)
                else VideoBufferPlan(45, 95, 3, 6, 80, 0)
            VideoBufferMode.LOW -> VideoBufferPlan(12, 20, 2, 4, 32, 0)
            VideoBufferMode.BALANCED -> VideoBufferPlan(45, 90, 3, 6, 80, 0)
            VideoBufferMode.EXTENDED -> VideoBufferPlan(60, 150, 3, 8, 112, 128)
            VideoBufferMode.CUSTOM -> VideoBufferPlan(forwardSeconds.coerceAtMost(60), forwardSeconds, 3, 6,
                maximumMiB, maximumMiB)
        }
        return plan.copy(
            pausedSeconds = when {
                !continuePaused -> 0
                extended -> plan.pausedSeconds
                else -> plan.playingSeconds
            },
            memoryMiB = plan.memoryMiB.coerceAtMost(memoryCeiling),
            diskMiB = if (extended) plan.diskMiB else 0,
        )
    }
}

internal fun SharedPreferences.videoSeekStepMillis(): Long =
    getInt("video-seek-seconds", 10).coerceIn(5, 30) * 1000L

internal data class BufferedVideoRange(val start: Long, val end: Long)

internal class VideoTimeline(context: Context) : SeekBar(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99ffffff.toInt() }
    private var ranges: List<BufferedVideoRange> = emptyList()
    private var rangeDuration = 0L
    private val bufferedTrack = object : Drawable() {
        override fun draw(canvas: Canvas) {
            val center = bounds.exactCenterY()
            val halfTrack = minOf(bounds.height() / 2f, resources.displayMetrics.density)
            drawRanges(canvas, bounds.left.toFloat(), bounds.right.toFloat(),
                center - halfTrack, center + halfTrack)
        }
        override fun setAlpha(alpha: Int) = Unit
        override fun setColorFilter(colorFilter: ColorFilter?) = Unit
        @Deprecated("Deprecated by Android")
        override fun getOpacity() = PixelFormat.TRANSLUCENT
    }
    private val hasRangeLayer = (progressDrawable?.mutate() as? LayerDrawable)?.setDrawableByLayerId(
        android.R.id.secondaryProgress, bufferedTrack,
    ) == true

    fun showBuffered(next: List<BufferedVideoRange>, duration: Long) {
        if (ranges == next && rangeDuration == duration) return
        ranges = next
        rangeDuration = duration
        if (hasRangeLayer) bufferedTrack.invalidateSelf() else invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!hasRangeLayer) {
            val y = (height + paddingTop - paddingBottom) / 2f + 3f * resources.displayMetrics.density
            drawRanges(canvas, paddingLeft.toFloat(), (width - paddingRight).toFloat(), y,
                y + 2 * resources.displayMetrics.density)
        }
    }

    private fun drawRanges(canvas: Canvas, left: Float, right: Float, top: Float, bottom: Float) {
        if (rangeDuration <= 0 || right <= left) return
        val scale = (right - left) / rangeDuration
        for (range in ranges) {
            canvas.drawRect(left + range.start.coerceIn(0, rangeDuration) * scale, top,
                left + range.end.coerceIn(0, rangeDuration) * scale, bottom, paint)
        }
    }
}

/** Query the native node without replacing the existing libmpv JNI bridge or exposing a TCP port. */
internal class MpvCacheReader(directory: File) {
    val endpoint = File(directory, "video-cache-${Process.myPid()}-${ids.incrementAndGet()}.sock")

    fun ranges(): List<BufferedVideoRange>? = runCatching {
        LocalSocket().use { socket ->
            socket.connect(LocalSocketAddress(endpoint.path, LocalSocketAddress.Namespace.FILESYSTEM))
            socket.soTimeout = 450
            socket.outputStream.write("{\"command\":[\"get_property\",\"demuxer-cache-state\"],\"request_id\":1}\n".toByteArray())
            val response = socket.inputStream.bufferedReader()
            val state = (1..12).firstNotNullOfOrNull {
                val line = response.readLine() ?: return@runCatching null
                JSONObject(line).takeIf { it.optInt("request_id") == 1 }
            }
            val ranges = state?.optJSONObject("data")?.optJSONArray("seekable-ranges") ?: return@runCatching null
            (0 until minOf(ranges.length(), 24)).mapNotNull { index ->
                val range = ranges.optJSONObject(index) ?: return@mapNotNull null
                val first = range.optDouble("start")
                val last = range.optDouble("end")
                if (first.isFinite() && last.isFinite() && last > first) {
                    BufferedVideoRange((first * 1000).toLong().coerceAtLeast(0), (last * 1000).toLong())
                } else null
            }.sortedBy(BufferedVideoRange::start)
        }
    }.getOrNull()

    private companion object {
        val ids = AtomicInteger()
    }
}

/** Optional bounded range cache for authenticated descriptor streams. Closing a source removes its files. */
internal class VideoRangeFiles private constructor(private val directory: File, private val limit: Long) {
    private val entries = LinkedHashMap<Long, Pair<File, Int>>(16, .75f, true)
    private var used = 0L
    private var open = true

    fun read(offset: Long): ByteArray? {
        val (file, size) = entries[offset] ?: return null
        return runCatching { file.readBytes().takeIf { it.size == size } }.getOrNull()
    }

    fun write(offset: Long, data: ByteArray) {
        if (!open || data.size > limit || offset in entries) return
        try {
            while (used + data.size > limit) {
                val oldest = entries.entries.iterator()
                if (!oldest.hasNext()) break
                val (file, size) = oldest.next().value
                if (!file.delete() && file.exists()) throw IOException("Could not evict video cache block")
                used -= size
                oldest.remove()
            }
            val file = File(directory, offset.toString())
            try { file.writeBytes(data) } catch (failure: IOException) {
                file.delete()
                throw failure
            }
            entries[offset] = file to data.size
            used += data.size
        } catch (_: IOException) {
            close()
        }
    }

    fun close() = synchronized(active) {
        open = false
        entries.clear()
        directory.deleteRecursively()
        active.remove(directory)
    }

    companion object {
        private val active = mutableSetOf<File>()
        private fun root(context: Context) = File(context.cacheDir, "video-ranges")

        fun open(context: Context, maximumMiB: Int): VideoRangeFiles? = synchronized(active) {
            if (maximumMiB <= 0 || active.isNotEmpty()) return null
            val root = root(context)
            val limit = maximumMiB * 1048576L
            // Any directory left by a process death has no live owner.
            if (!clearInactive(context)) return null
            if (context.cacheDir.usableSpace < limit + 128L * 1048576) return null
            val stage = File(root, UUID.randomUUID().toString())
            if (!stage.mkdirs()) return null
            active += stage
            VideoRangeFiles(stage, limit)
        }

        fun clearInactive(context: Context) = synchronized(active) {
            root(context).listFiles().orEmpty().filterNot(active::contains).all(File::deleteRecursively)
        }
    }
}
