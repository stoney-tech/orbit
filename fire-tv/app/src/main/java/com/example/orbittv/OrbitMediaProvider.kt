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
import android.util.Log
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
        private val rangeMetrics = session.trace?.fireTvRangeMetrics
        private var intervalSample = if (BuildConfig.DEBUG) rangeMetrics?.snapshot() else null

        private fun sampleDelivery() {
            val before = intervalSample ?: return
            if (System.nanoTime() - before.timeNanos < 5_000_000_000L) return
            val after = rangeMetrics?.snapshot() ?: return
            if (after.attemptedReads == before.attemptedReads) return
            intervalSample = after
            Log.i("OrbitFireTvRange", "windowMs=${(after.timeNanos - before.timeNanos) / 1_000_000} " +
                "networkBytes=${after.verifiedNetworkBytes - before.verifiedNetworkBytes} " +
                "cachedAheadBytes=${after.lookAheadBytes - before.lookAheadBytes} bodyBytes=${after.bodyBytes - before.bodyBytes} " +
                "networkReads=${after.verifiedNetworkReads - before.verifiedNetworkReads} " +
                "failures=${after.failedReads - before.failedReads} " +
                "readMs=${(after.readNanos - before.readNanos) / 1_000_000} " +
                "attempts=${after.httpAttempts - before.httpAttempts} headers=${after.headersReceived - before.headersReceived} " +
                "headerMs=${(after.headerNanos - before.headerNanos) / 1_000_000}")
        }

        override fun onGetSize(): Long = session.size

        override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
            var requestedStart = offset - offset % blockSize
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
                    return ahead.read(offset, size, data, extended).also {
                        if (rangeMetrics != null) session.trace?.rangeReadRecovered(requestedStart)
                    }
                }
                // Non-TorBox providers retain their own range and cancellation policy.
                var written = 0
                while (written < size && offset + written < session.size) {
                    val position = offset + written
                    val start = position / blockSize * blockSize
                    requestedStart = start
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
                            if (rangeMetrics != null) session.trace?.rangeReadRecovered(start)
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
                if (rangeMetrics != null) {
                    val cause = if (failure is TorBoxPrefetchFailure) failure.cause else failure
                    val reason = (cause as? java.io.IOException)?.let(::openFailure) ?: OpenFailure.TRANSPORT
                    session.trace?.rangeReadFailed(requestedStart, reason)
                }
                if (failure is TorBoxPrefetchFailure) {
                    session.trace?.stage("TorBox prefetch failed · ${(failure.cause as? ProviderFailure)?.problem ?: failure.cause?.javaClass?.simpleName}")
                    throw ErrnoException("TorBox prefetch failed", OsConstants.EIO)
                }
                throw ErrnoException("Orbit video read", OsConstants.EIO)
            } finally {
                sampleDelivery()
            }
        }

        override fun onRelease() {
            if (ahead != null) {
                session.readers.remove(ahead)
                ahead.close()
            }
            blocks.clear()
            extended?.close()
            synchronized(session) { session.close?.invoke() }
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
            val metrics = if (BuildConfig.FIRE_TV) FireTvRangeMetrics() else null
            scope.playbackTrace?.fireTvRangeMetrics = metrics
            val transfer = TorBoxTransfer(provider, scope, ref, status, fireTvMetrics = metrics)
            scope.check()
            val id = UUID.randomUUID().toString()
            val cache = OrbitLibrary(context).preferences.getInt("stream-blocks", 8).coerceIn(1, 32)
            synchronized(sessions) {
                sessions[id] = StreamSession(transfer.size, null,
                    System.currentTimeMillis() + 6 * 60 * 60 * 1000L,
                    cache, scope.playbackTrace, transfer)
                if (sessions.size > 4) sessions.remove(sessions.keys.first())
            }
            scope.onCancellation {
                val stale = synchronized(sessions) { sessions.remove(id) }
                stale?.readers?.forEach { it.close() }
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
