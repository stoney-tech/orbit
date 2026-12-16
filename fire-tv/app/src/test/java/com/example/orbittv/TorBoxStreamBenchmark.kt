package com.example.orbittv

import java.net.HttpURLConnection
import java.net.URI
import java.io.InputStream
import java.util.Locale
import org.junit.Test
import org.junit.Assert.*

internal object FixtureMedia : TorBoxMediaSource {
    override val timeout = 12_000
    override fun source(ref: TorBoxRef, verify: Boolean, requestScope: RequestScope) = CdnAddress(URI("https://fixture.invalid/movie"), false)
    override fun validateRedirect(value: String, original: CdnAddress): CdnAddress = error("unexpected redirect")
}

internal val fixtureRef = TorBoxRef(1, TorBoxGroup.TORRENTS, 42, 0)
internal const val fixtureSize = 32L * 1024 * 1024

// One 80 ms round trip per range. Pace the response body at 32 decimal Mbit/s.
internal open class FixtureRange(uri: URI, private val paced: Boolean = false) : HttpURLConnection(uri.toURL()) {
    val start get() = getRequestProperty("Range").substringAfter('=').substringBefore('-').toLong()
    val end get() = getRequestProperty("Range").substringAfter('-').toLong()
    override fun connect() {}
    override fun disconnect() {}
    override fun usingProxy() = false
    override fun getResponseCode(): Int {
        if (paced) Thread.sleep(80)
        return 206
    }
    override fun getHeaderField(name: String): String? = when (name.lowercase(Locale.ROOT)) {
        "content-range" -> "bytes $start-$end/$fixtureSize"
        "content-length" -> (end - start + 1).toString()
        "etag" -> "\"fixture\""
        else -> null
    }
    override fun getInputStream(): InputStream = object : InputStream() {
        val first = start
        val last = end
        var cursor = first
        val began = System.nanoTime()
        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 255
        }
        override fun read(bytes: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (cursor > last) return -1
            val count = minOf(len, 16 * 1024, (last - cursor + 1).toInt())
            for (i in 0 until count) bytes[off + i] = fixtureByte(cursor + i)
            cursor += count
            if (paced) {
                val ns = began + (cursor - first) * 250 - System.nanoTime()
                if (ns > 0) Thread.sleep(ns / 1_000_000, (ns % 1_000_000).toInt())
            }
            return count
        }
    }
}

internal fun fixtureByte(offset: Long) = ((offset * 31 + offset / 257) and 255).toByte()

class TorBoxStreamBenchmark {
    @Test fun sequentialAndSeek() {
        val scope = RequestScope(openConnection = { FixtureRange(it, paced = true) })
        val transfer = TorBoxTransfer(FixtureMedia, scope, fixtureRef, fireTvMetrics = if (BuildConfig.FIRE_TV) FireTvRangeMetrics() else null)
        val out = ByteArray(64 * 1024)
        val reader = transfer.playbackReader(8)
        fun read(offset: Long) {
            check(reader.read(offset, out.size, out) == out.size)
        }
        fun elapsed(start: Long) = (System.nanoTime() - start) / 1e6
        try {
            val began = System.nanoTime()
            read(0)
            val first = elapsed(began)
            val bytes = 8 * 1024 * 1024
            for (offset in out.size until bytes step out.size) read(offset.toLong())
            val mbps = bytes * 8.0 / elapsed(began) / 1000
            val warm = System.nanoTime()
            read(7L * 1024 * 1024)
            val hit = elapsed(warm)
            val cold = System.nanoTime()
            read(24L * 1024 * 1024)
            val seek = elapsed(cold)
            assertEquals(fixtureByte(24L * 1024 * 1024), out.first())
            println(String.format(Locale.ROOT, "H4 first=%.2fms throughput=%.2fMbps warm=%.3fms cold=%.2fms",
                first, mbps, hit, seek))
        } finally {
            reader.close()
            scope.cancel()
        }
    }
}
