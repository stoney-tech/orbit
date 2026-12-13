package com.example.orbittv

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException

@OptIn(UnstableApi::class)
internal fun tvMusicMediaSource(context: Context, entry: MediaEntry): MediaSource? {
    if (!isTvMusicUri(entry.uri)) return null
    val factory = DataSource.Factory { TvMusicDataSource(context) }
    return ProgressiveMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(entry.uri))
}

@OptIn(UnstableApi::class)
internal class TvMusicDataSource(
    private val context: Context,
    private val stream: (MusicComputer, ComputerTrack) -> MusicTrackStream = { computer, track ->
        MusicSyncClient(computer, RequestScope()).openTrack(track)
    },
) : BaseDataSource(true) {
    private var positionRemaining = 0L
    private var input: InputStream? = null
    private var uri: Uri? = null
    private var contentType: String? = null
    private var opened = false

    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        val computer = ProviderCredentials(context).musicComputer()
            ?: throw IOException("Pair the local music server again.")
        val track = TvMusicCache.track(context, computer, dataSpec.uri)
            ?: throw IOException("This track is no longer in the local music library.")
        if (dataSpec.position > track.bytes) throw EOFException("The track position is out of range.")
        val audio = stream(computer, track)
        input = audio.input
        try {
            // Music Sync sends HTTP 200, so a requested offset reads and discards the prefix.
            audio.input.skipTrackPrefix(dataSpec.position)
            val available = track.bytes - dataSpec.position
            positionRemaining = if (dataSpec.length == C.LENGTH_UNSET.toLong()) available
                else minOf(dataSpec.length, available)
            uri = dataSpec.uri
            contentType = audio.contentType
            opened = true
            transferStarted(dataSpec)
            return positionRemaining
        } catch (failure: Exception) {
            runCatching(::close)
            throw failure
        }
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (positionRemaining == 0L) return C.RESULT_END_OF_INPUT
        val audio = input ?: throw IOException("The track is closed.")
        val read = audio.read(buffer, offset, minOf(length.toLong(), positionRemaining).toInt())
        if (read == -1) throw EOFException("The computer did not finish sending the track.")
        if (read > 0) {
            positionRemaining -= read
            bytesTransferred(read)
        }
        return read
    }

    override fun getUri() = uri

    override fun getResponseHeaders(): Map<String, List<String>> =
        contentType?.let { mapOf("Content-Type" to listOf(it)) }.orEmpty()

    override fun close() {
        val audio = input
        input = null
        positionRemaining = 0L
        uri = null
        contentType = null
        try {
            audio?.close()
        } finally {
            if (opened) {
                opened = false
                transferEnded()
            }
        }
    }

    private fun InputStream.skipTrackPrefix(bytes: Long) {
        if (bytes == 0L) return
        val buffer = ByteArray(16 * 1024)
        val deadline = SystemClock.elapsedRealtime() + 10_000
        var remaining = bytes
        while (remaining > 0) {
            if (Thread.currentThread().isInterrupted || SystemClock.elapsedRealtime() > deadline) {
                throw InterruptedIOException("The music seek could not be completed.")
            }
            val count = read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
            if (count < 0) throw EOFException("The track ended before the requested position.")
            remaining -= count
        }
    }
}
