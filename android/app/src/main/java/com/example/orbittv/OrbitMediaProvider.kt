package com.example.orbittv

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import android.system.ErrnoException
import android.system.OsConstants
import java.io.FileNotFoundException
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.CopyOnWriteArraySet

/** Private file descriptors let Android play authenticated media without receiving API credentials. */
class OrbitMediaProvider : ContentProvider() {
    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val ctx = context ?: throw FileNotFoundException()
        if (mode != "r" || uri.pathSegments.size != 2) throw FileNotFoundException()
        val id = uri.lastPathSegment ?: throw FileNotFoundException()
        if (uri.pathSegments[0] == "music-sync") {
            val file = MusicSync.file(ctx, id) ?: throw FileNotFoundException()
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        if (uri.pathSegments[0] == "youtube-audio") {
            val file = DeviceMusicSearch.file(ctx, id) ?: throw FileNotFoundException()
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        if (uri.pathSegments[0] == "saved") {
            val file = OrbitDownloads(ctx).savedFile(id) ?: throw FileNotFoundException()
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        val session = synchronized(sessions) { sessions[id] }
            ?: throw FileNotFoundException("Open the video again.")
        if (uri.pathSegments[0] != "stream" || session.expires < System.currentTimeMillis()) {
            throw FileNotFoundException("Open the video again.")
        }
        val worker = HandlerThread("Orbit video range reader").apply { start() }
        var ahead: TorBoxReadAhead? = null
        try {
            ahead = session.transfer?.playbackReader(session.blocks)
            if (ahead != null) session.readers.add(ahead)
            return ctx.getSystemService(StorageManager::class.java).openProxyFileDescriptor(
                ParcelFileDescriptor.MODE_READ_ONLY, reader(ctx, session, worker, ahead), Handler(worker.looper))
        } catch (_: Exception) {
            if (ahead != null) {
                session.readers.remove(ahead)
                ahead.close()
            }
            worker.quitSafely()
            throw FileNotFoundException("Android could not open the video stream.")
        }
    }

    private fun reader(context: Context, session: StreamSession, thread: HandlerThread,
                       ahead: TorBoxReadAhead?) = object : ProxyFileDescriptorCallback() {
        private val blockSize = 512 * 1024
        private val blocks = LinkedHashMap<Long, ByteArray>(8, .75f, true)
        private var extended: VideoRangeFiles? = null
        private var lastPolicyCheck = -5_000L

        override fun onGetSize(): Long = session.size

        override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
            try {
                val now = android.os.SystemClock.elapsedRealtime()
                if (now - lastPolicyCheck >= 5_000) {
                    lastPolicyCheck = now
                    val budget = VideoBuffering(OrbitLibrary(context).preferences).plan(context).diskMiB
                    if (budget == 0) {
                        extended?.close()
                        extended = null
                    } else if (extended == null) extended = VideoRangeFiles.open(context, budget)
                }
                if (ahead != null) {
                    return ahead.read(offset, size, data, extended).also { session.trace?.rangeFailure = null }
                }
                // Non-TorBox providers retain their own range and cancellation policy.
                var written = 0
                while (written < size && offset + written < session.size) {
                    val position = offset + written
                    val start = position / blockSize * blockSize
                    val block = blocks.getOrPut(start) {
                        val length = minOf(blockSize.toLong(), session.size - start).toInt()
                        extended?.read(start)?.takeIf { it.size == length } ?: ByteArray(length).also {
                            synchronized(session) {
                                try {
                                    checkNotNull(session.read)(start, it.size, it)
                                } catch (failure: java.io.IOException) {
                                    if (failure is ProviderFailure && !failure.temporary) throw failure
                                    Thread.sleep(300)
                                    checkNotNull(session.read)(start, it.size, it)
                                }
                            }
                            extended?.write(start, it)
                        }
                    }
                    if (blocks.size > session.blocks) blocks.remove(blocks.keys.first())
                    val index = (position - start).toInt()
                    val count = minOf(size - written, block.size - index)
                    block.copyInto(data, written, index, index + count)
                    written += count
                }
                return written
            } catch (_: CancellationException) {
                throw ErrnoException("Orbit video seek", OsConstants.EINTR)
            } catch (failure: Exception) {
                val cause = if (failure is TorBoxPrefetchFailure) failure.cause else failure
                if (cause is java.io.IOException) session.trace?.rangeFailure = openFailure(cause)
                if (failure is TorBoxPrefetchFailure) {
                    session.trace?.stage("TorBox prefetch failed · ${(failure.cause as? ProviderFailure)?.problem ?: failure.cause?.javaClass?.simpleName}")
                    throw ErrnoException("TorBox prefetch failed", OsConstants.EIO)
                }
                throw ErrnoException("Orbit video read", OsConstants.EIO)
            }
        }

        override fun onRelease() {
            if (ahead != null) {
                session.readers.remove(ahead)
                ahead.close()
            }
            blocks.clear()
            extended?.close()
            session.close?.invoke()
            thread.quitSafely()
        }
    }

    override fun getType(uri: Uri): String {
        val type = uri.pathSegments.firstOrNull()
        val music = if (type == "saved") context?.let { ctx ->
            uri.lastPathSegment?.let { id -> OrbitDownloads(ctx).get(id) }?.source?.let(YoutubeDownloadRef::parse)?.music
        } else type in setOf("music-sync", "youtube-audio")
        return if (music == true) "audio/*" else "video/*"
    }
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0

    companion object {
        private class StreamSession(val size: Long, val read: ((Long, Int, ByteArray) -> Unit)?, val expires: Long,
                                    val blocks: Int, val trace: PlaybackTrace?, val transfer: TorBoxTransfer? = null,
                                    val close: (() -> Unit)? = null) {
            val readers = CopyOnWriteArraySet<TorBoxReadAhead>()
        }
        private val sessions = LinkedHashMap<String, StreamSession>()

        internal fun seek(uri: Uri?) {
            if (uri?.pathSegments?.firstOrNull() != "stream") return
            val session = synchronized(sessions) { sessions[uri.lastPathSegment] } ?: return
            session.readers.forEach { it.seek() }
        }

        internal fun prepare(context: Context, scope: RequestScope, ref: TorBoxRef,
                             status: (String) -> Unit = {}): String {
            if (scope.playbackTrace == null) scope.playbackTrace = PlaybackDiagnostics.begin()
            val provider = DirectProviders(context, scope)
            val transfer = TorBoxTransfer(provider, scope, ref, status)
            scope.check()
            val id = UUID.randomUUID().toString()
            val cache = OrbitLibrary(context).preferences.getInt("stream-blocks", 8).coerceIn(1, 32)
            synchronized(sessions) {
                sessions[id] = StreamSession(transfer.size, null,
                    System.currentTimeMillis() + 6 * 60 * 60 * 1000L,
                    cache, scope.playbackTrace, transfer)
                if (sessions.size > 4) sessions.remove(sessions.keys.first())
            }
            return uri(context, "stream", id)
        }

        internal fun pluginVideo(context: Context, video: JellyfinVideo): String {
            val id = UUID.randomUUID().toString()
            val reader = RequestScope()
            synchronized(sessions) {
                sessions[id] = StreamSession(video.size, { start, length, buffer -> video.read(reader, start, length, buffer) },
                    System.currentTimeMillis() + 6 * 60 * 60 * 1000L, 8, null) {
                    reader.cancel()
                    synchronized(sessions) { sessions.remove(id) }
                }
                if (sessions.size > 4) sessions.remove(sessions.keys.first())
            }
            return uri(context, "stream", id)
        }

        internal fun playbackTrace(uri: Uri): PlaybackTrace? =
            if (uri.pathSegments.size == 2 && uri.pathSegments[0] == "stream") {
                synchronized(sessions) { sessions[uri.lastPathSegment]?.trace }
            } else null

        internal fun saved(context: Context, id: String) = uri(context, "saved", id)

        private fun uri(context: Context, type: String, id: String) =
            Uri.Builder().scheme("content").authority(context.packageName + ".media").appendPath(type)
                .appendPath(id).build().toString()
    }
}
