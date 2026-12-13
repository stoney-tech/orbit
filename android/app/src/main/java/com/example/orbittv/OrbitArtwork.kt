package com.example.orbittv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.widget.ImageView
import androidx.core.view.doOnLayout
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

/** Artwork embedded in local media. This reader does not resolve network playback URLs. */
internal class OrbitArtwork(
    context: Context,
    private val decode: (Uri, MediaEntry, Int) -> Bitmap? = { uri, entry, edge ->
        decodeArtwork(context, uri, entry, edge)
    },
) {
    private class Cover(val uri: Uri, val entry: MediaEntry, val edge: Int) {
        val targets = mutableListOf<WeakReference<ImageView>>()

        fun hasAttachedTarget(key: String): Boolean {
            targets.removeAll {
                val view = it.get()
                view == null || view.tag != key || !view.isAttachedToWindow
            }
            return targets.isNotEmpty()
        }
    }

    private val cache = object : LruCache<String, Bitmap>(16 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }
    private val absent = LruCache<String, Boolean>(256)
    private val pending = linkedMapOf<String, Cover>()
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    private var closed = false
    private var active: String? = null
    private val nextCover = Runnable { startNext() }
    private val discardDetached = Runnable {
        pending.entries.removeAll { (key, cover) -> key != active && !cover.hasAttachedTarget(key) }
    }

    fun load(view: ImageView, entry: MediaEntry, large: Boolean = false) {
        if (closed || !supports(entry)) return
        if (view.width <= 0 || view.height <= 0) {
            val binding = Any()
            view.tag = binding
            view.doOnLayout {
                if (view.tag === binding) request(view, entry, measuredEdge(view, large))
            }
        } else request(view, entry, measuredEdge(view, large))
    }

    private fun measuredEdge(view: ImageView, large: Boolean): Int {
        val width = view.width - view.paddingLeft - view.paddingRight
        val height = view.height - view.paddingTop - view.paddingBottom
        return tier(maxOf(width, height).takeIf { it > 0 } ?: if (large) 768 else 128)
    }

    private fun request(view: ImageView, entry: MediaEntry, edge: Int) {
        if (closed) return
        val mediaId = entry.id + ":" + entry.originalName.hashCode()
        val key = "$mediaId:$edge"
        view.tag = key
        cache.get(key)?.let { display(view, it); return }
        for (preview in edges.asReversed()) {
            if (preview >= edge) continue
            val existing = cache.get("$mediaId:$preview") ?: continue
            display(view, existing)
            break
        }
        if (absent.get(key) == true) return
        val request = pending.getOrPut(key) { Cover(Uri.parse(entry.uri), entry, edge) }
        request.targets.removeAll { target -> target.get().let { it == null || it === view } }
        request.targets += WeakReference(view)
        // Let views created during a page transition attach before checking their targets.
        if (pending.size >= 48 && !main.hasCallbacks(discardDetached)) main.post(discardDetached)
        if (active == null && !main.hasCallbacks(nextCover)) main.post(nextCover)
    }

    private fun startNext() {
        if (closed || active != null) return
        val requests = pending.entries.iterator()
        while (requests.hasNext()) {
            val (key, request) = requests.next()
            if (!request.hasAttachedTarget(key)) {
                requests.remove()
                continue
            }
            active = key
            worker.execute {
                val bitmap = runCatching { decode(request.uri, request.entry, request.edge) }.getOrNull()
                main.post {
                    if (closed) return@post
                    if (bitmap == null) {
                        if (request.uri.scheme != "orbit-torbox") absent.put(key, true)
                    } else cache.put(key, bitmap)
                    pending.remove(key)?.targets?.forEach { target ->
                        if (bitmap != null) target.get()?.takeIf { it.tag == key && it.isAttachedToWindow }?.let { display(it, bitmap) }
                    }
                    active = null
                    startNext()
                }
            }
            return
        }
    }

    private fun display(view: ImageView, bitmap: Bitmap) {
        view.scaleType = ImageView.ScaleType.CENTER_CROP
        view.setImageBitmap(bitmap)
    }

    fun close() {
        closed = true
        worker.shutdownNow()
        main.removeCallbacksAndMessages(null)
        pending.clear()
        cache.evictAll()
        absent.evictAll()
    }

    companion object {
        fun supports(entry: MediaEntry) = entry.uri.substringBefore(':') in schemes
        private val schemes = setOf("content", "android.resource", "orbit-torbox")
        private val edges = listOf(128, 256, 384, 512, 768, 1024, 1280)
        internal fun tier(pixels: Int) = edges.firstOrNull { it >= pixels } ?: edges.last()
        internal fun sessionCover(context: Context, entry: MediaEntry): Bitmap? =
            if (supports(entry)) decodeArtwork(context, Uri.parse(entry.uri), entry, 256) else null

        private fun decodeArtwork(context: Context, ref: Uri, entry: MediaEntry, edge: Int): Bitmap? {
            val source = if (ref.scheme == "orbit-torbox") {
                val local = OrbitDownloads(context).savedUri(entry.id) ?: return null
                Uri.parse(local)
            } else ref
            return MediaMetadataRetriever().use { metadata ->
                metadata.setDataSource(context, source)
                if (entry.music) metadata.embeddedPicture?.let { albumCover(it, edge) }
                else metadata.getScaledFrameAtTime(1_000_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                    edge, (edge * .5625).toInt())
            }
        }

        private fun albumCover(bytes: ByteArray, edge: Int): Bitmap? {
            if (bytes.size > 16 * 1024 * 1024) return null
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            if (options.outWidth <= 0 || options.outHeight <= 0) return null
            val scale = minOf(
                1.0,
                edge.toDouble() / minOf(options.outWidth, options.outHeight),
                (edge * 2.0) / maxOf(options.outWidth, options.outHeight),
            )
            val targetWidth = (options.outWidth * scale).toInt().coerceAtLeast(1)
            val targetHeight = (options.outHeight * scale).toInt().coerceAtLeast(1)
            options.inJustDecodeBounds = false
            options.inSampleSize = 1
            while (options.outWidth / (options.inSampleSize * 2) >= targetWidth &&
                options.outHeight / (options.inSampleSize * 2) >= targetHeight) options.inSampleSize *= 2
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
            if (bitmap.width == targetWidth && bitmap.height == targetHeight) return bitmap
            return Bitmap.createScaledBitmap(bitmap, minOf(targetWidth, bitmap.width),
                minOf(targetHeight, bitmap.height), true).also { if (it !== bitmap) bitmap.recycle() }
        }
    }
}
