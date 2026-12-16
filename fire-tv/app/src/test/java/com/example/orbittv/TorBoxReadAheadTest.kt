package com.example.orbittv

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.*
import org.junit.Test

class TorBoxReadAheadTest {
    private val chunk = TorBoxReadAhead.CHUNK
    private fun reader(open: (URI) -> HttpURLConnection): TorBoxReadAhead =
        TorBoxTransfer(FixtureMedia, RequestScope(openConnection = open), fixtureRef, fireTvMetrics = if (BuildConfig.FIRE_TV) FireTvRangeMetrics() else null).playbackReader(1)

    private fun verify(reader: TorBoxReadAhead, start: Long, length: Int) {
        val data = ByteArray(length)
        val expected = minOf(length.toLong(), fixtureSize - start).toInt()
        assertEquals(expected, reader.read(start, length, data))
        assertArrayEquals(ByteArray(length) { if (it < expected) fixtureByte(start + it) else 0 }, data)
    }

    @Test(timeout = 5000) fun unalignedReadsCrossChunkAndRangeBoundariesAndClipAtEof() {
        reader { FixtureRange(it) }.use {
            verify(it, 17, chunk - 24)
            verify(it, chunk - 7L, TorBoxReadAhead.RANGE + 57)
            verify(it, fixtureSize - 177, 200)
            verify(it, fixtureSize, 1)
        }
    }

    @Test(timeout = 5000) fun seekInterruptsDemandAndRejectsLateBytes() {
        val started = CountDownLatch(1)
        val disconnected = CountDownLatch(1)
        val resume = CountDownLatch(1)
        reader { uri -> object : FixtureRange(uri) {
            override fun getInputStream(): InputStream {
                if (start == 0L && end > 511) {
                    started.countDown()
                    // Deliberately return the obsolete response even after disconnect.
                    try { resume.await(2, TimeUnit.SECONDS) } catch (_: InterruptedException) {
                        resume.await(2, TimeUnit.SECONDS)
                    }
                }
                return super.getInputStream()
            }
            override fun disconnect() {
                if (start == 0L && end > 511) disconnected.countDown()
            }
        } }.use { stream ->
            val output = ByteArray(100) { 42 }
            val old = FutureTask { stream.read(0, output.size, output) }
            Thread(old).start()
            try {
                assertTrue(started.await(1, TimeUnit.SECONDS))
                stream.seek()
                assertTrue(disconnected.await(1, TimeUnit.SECONDS))
                val error = assertThrows(ExecutionException::class.java) { old.get(1, TimeUnit.SECONDS) }
                assertTrue(error.cause is CancellationException)
            } finally { resume.countDown() }
            verify(stream, 17L * chunk + 23, 256)
            assertTrue(output.all { it == 42.toByte() })
        }
    }

    @Test(timeout = 5000) fun discontinuousCacheHitCancelsSpeculation() {
        val started = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        TorBoxReadAhead(fixtureSize, RequestScope(), 1) { scope, _, _, emit ->
            scope.onCancellation { cancelled.countDown() }
            emit(ByteArray(chunk) { fixtureByte(it.toLong()) })
            started.countDown()
            Thread.sleep(3000)
        }.use {
            verify(it, 0, 512)
            assertTrue(started.await(1, TimeUnit.SECONDS))
            verify(it, 32, 64)
            assertTrue(cancelled.await(1, TimeUnit.SECONDS))
        }
    }

    @Test(timeout = 5000) fun seekToEofCancelsPrefetch() {
        val cancelled = CountDownLatch(1)
        TorBoxReadAhead(fixtureSize, RequestScope(), 1) { scope, _, _, emit ->
            scope.onCancellation { cancelled.countDown() }
            emit(ByteArray(chunk))
            Thread.sleep(3000)
        }.use {
            assertEquals(1, it.read(0, 1, ByteArray(1)))
            assertEquals(0, it.read(fixtureSize, 1, ByteArray(1)))
            assertTrue(cancelled.await(1, TimeUnit.SECONDS))
        }
    }

    @Test(timeout = 5000) fun producerStopsAtMemoryCap() {
        val produced = AtomicInteger()
        val full = CountDownLatch(1)
        val cap = 4 + TorBoxReadAhead.AHEAD // 512 KiB cache plus one MiB ahead
        TorBoxReadAhead(fixtureSize, RequestScope(), 1) { _, _, length, emit ->
            repeat(length / chunk) {
                if (produced.incrementAndGet() == cap + 1) full.countDown()
                emit(ByteArray(chunk))
            }
        }.use {
            assertEquals(chunk * 4, it.read(0, chunk * 4, ByteArray(chunk * 4)))
            assertTrue(full.await(1, TimeUnit.SECONDS))
            assertEquals(cap, it.bufferedChunks())
            assertEquals(cap + 1, produced.get()) // one more block held by the producer
            it.seek()
            assertEquals(4, it.bufferedChunks())
        }
    }

    @Test(timeout = 5000) fun midBodyFailureRetriesOnlyTheUnpublishedSuffixOnce() {
        val starts = java.util.concurrent.CopyOnWriteArrayList<Long>()
        reader { uri -> object : FixtureRange(uri) {
            override fun getInputStream(): InputStream {
                if (end == 511L) return super.getInputStream()
                starts += start
                val input = super.getInputStream()
                var remaining = if (start == 0L) chunk + 23 else 0
                return object : InputStream() {
                    override fun read(): Int = throw IOException("fixture disconnected")
                    override fun read(bytes: ByteArray, off: Int, len: Int): Int {
                        if (remaining == 0) throw IOException("fixture disconnected")
                        val count = input.read(bytes, off, minOf(len, remaining))
                        remaining -= count
                        return count
                    }
                }
            }
        } }.use {
            verify(it, 0, chunk)
            val output = ByteArray(32) { 99 }
            val failure = assertThrows(TorBoxPrefetchFailure::class.java) { it.read(chunk.toLong(), 32, output) }
            assertTrue(failure.cause is IOException)
            assertEquals(listOf(0L, chunk.toLong()), starts)
            assertTrue(output.all { it == 99.toByte() })
        }
    }

    @Test(timeout = 5000) fun invalidRangeOrChangedFileNeverPublishesBytes() {
        for ((header, value) in listOf("Content-Range" to "bytes 0-4194303/$fixtureSize",
            "Content-Range" to "bytes $chunk-${chunk + TorBoxReadAhead.RANGE - 1}/${fixtureSize + 1}",
            "Content-Length" to "17", "Content-Length" to "bad", "ETag" to "\"changed\"")) {
            reader { uri -> object : FixtureRange(uri) {
                override fun getHeaderField(name: String) = if (start != 0L && name == header) value else super.getHeaderField(name)
            } }.use {
                val data = ByteArray(42) { 1 }
                assertThrows(ProviderFailure::class.java) { it.read(chunk.toLong(), data.size, data) }
                assertTrue(data.all { it == 1.toByte() })
            }
        }
    }

    @Test(timeout = 5000) fun confirmed416FallsBackToOriginalSize() {
        val rejected = AtomicInteger()
        reader { uri -> object : FixtureRange(uri) {
            override fun getResponseCode() = if (end - start + 1 > 512 * 1024) {
                rejected.incrementAndGet()
                416
            } else 206
            override fun getHeaderField(name: String) =
                if (name == "Content-Range" && end - start + 1 > 512 * 1024) "bytes */$fixtureSize"
                else super.getHeaderField(name)
        } }.use {
            verify(it, 0, 6 * chunk)
            assertEquals(1, rejected.get())
        }
    }
}
