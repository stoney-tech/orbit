package com.example.orbittv

import java.io.Closeable
import java.io.IOException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CancellationException
import java.util.concurrent.Future
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal class TorBoxPrefetchFailure(cause: IOException) :
    IOException("TorBox read-ahead failed.", cause)

/** One producer per open descriptor. Only the descriptor callback accesses disk. */
internal class TorBoxReadAhead(
    private val size: Long,
    private val parent: RequestScope,
    cacheBlocks: Int,
    private val metrics: FireTvRangeMetrics? = null,
    private val fetch: (RequestScope, Long, Int, (ByteArray) -> Unit) -> Unit,
) : Closeable {
    companion object {
        const val CHUNK = 128 * 1024
        const val RANGE = 4 * 1024 * 1024
        const val AHEAD = 8
    }

    private class Window(val scope: RequestScope) {
        val ready = LinkedHashMap<Long, ByteArray>()
        var task: Future<*>? = null
        var error: Exception? = null
    }

    private val lock = Object()
    private val worker = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(1)) {
        Thread(it, "TorBox read-ahead").apply { isDaemon = true }
    }
    private val limit = cacheBlocks.coerceIn(1, 32) * (512 * 1024 / CHUNK)
    private val cache = LinkedHashMap<Long, ByteArray>(limit, .75f, true)
    private var current: Window? = null
    private var generation = 0L
    private var next = -1L
    private var closed = false
    private var detach: (() -> Unit)? = null

    init { detach = parent.onCancellation { close() } }

    internal fun bufferedChunks() = synchronized(lock) { cache.size + (current?.ready?.size ?: 0) }

    // Called directly on player seek as well as on discontinuous descriptor reads.
    fun seek() = synchronized(lock) {
        generation++
        next = -1L
        current?.let {
            current = null
            it.ready.clear()
            it.scope.cancel()
            it.task?.cancel(true)
            worker.purge()
        }
        lock.notifyAll()
    }

    override fun close() = synchronized(lock) {
        if (!closed) {
            closed = true
            seek()
            detach?.invoke()
            cache.clear()
            worker.shutdownNow()
        }
    }

    private fun checkGeneration(expected: Long) {
        if (closed || generation != expected) throw CancellationException()
        parent.check()
    }

    fun read(offset: Long, length: Int, output: ByteArray, disk: VideoRangeFiles? = null): Int {
        require(offset >= 0 && length in 0..output.size)
        if (length == 0) return 0
        if (offset >= size) {
            seek()
            return 0
        }
        val expected = synchronized(lock) {
            if (offset != next) seek()
            checkGeneration(generation)
            generation
        }
        val requested = minOf(length.toLong(), size - offset).toInt()
        var written = 0
        while (written < requested) {
            val position = offset + written
            val start = position - position % CHUNK
            val count = minOf(CHUNK.toLong(), size - start).toInt()
            val checkDisk = synchronized(lock) { current == null && start !in cache }
            val saved = if (checkDisk) disk?.read(start)?.takeIf { it.size == count } else null
            var persist: ByteArray? = null
            synchronized(lock) {
                checkGeneration(expected)
                // Consume every queued block in order, even if the old LRU overlaps this window.
                val hit = if (current == null || position != start) cache[start] else null
                val bytes = saved ?: hit ?: take(start, expected).also { persist = it }
                cache[start] = bytes
                if (cache.size > limit) cache.remove(cache.keys.first())
                val index = (position - start).toInt()
                val n = minOf(bytes.size - index, requested - written)
                bytes.copyInto(output, written, index, index + n)
                written += n
                next = offset + written
            }
            persist?.let { disk?.write(start, it) }
        }
        synchronized(lock) { checkGeneration(expected) }
        return written
    }

    private fun take(start: Long, expected: Long): ByteArray {
        val window = current ?: Window(parent.child()).also {
            current = it
            it.task = worker.submit { produce(it, start) }
        }
        val buffered = start in window.ready
        while (true) {
            checkGeneration(expected)
            window.ready.remove(start)?.let {
                if (buffered) metrics?.recordLookAheadRead(it.size)
                lock.notifyAll()
                return it
            }
            window.error?.let { throw it }
            lock.wait()
        }
    }

    private fun produce(window: Window, start: Long) {
        var position = start
        try {
            while (position < size) {
                val end = position + minOf(RANGE.toLong(), size - position)
                var retried = false
                while (position < end) {
                    window.scope.check()
                    try {
                        val before = position
                        fetch(window.scope, position, (end - position).toInt()) { bytes ->
                            if (bytes.size != minOf(CHUNK.toLong(), end - position).toInt()) {
                                throw IOException("Incomplete TorBox range")
                            }
                            synchronized(lock) {
                                while (current === window && window.ready.size >= AHEAD) lock.wait()
                                if (current !== window) throw CancellationException()
                                window.ready[position] = bytes
                                position += bytes.size
                                lock.notifyAll()
                            }
                        }
                        if (before == position) throw IOException("Empty TorBox range")
                    } catch (failure: IOException) {
                        window.scope.check()
                        if (retried || (failure is ProviderFailure && !failure.temporary)) throw failure
                        retried = true
                        Thread.sleep(300)
                    }
                }
            }
        } catch (failure: Exception) {
            synchronized(lock) {
                if (current !== window) return
                window.error = if (position > start && failure is IOException) TorBoxPrefetchFailure(failure) else failure
                lock.notifyAll()
            }
        }
    }
}
