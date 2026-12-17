package com.example.orbittv

import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class VividArtworkLoaderTest {
    // Drive the decoder and UI queues independently without timing or Android dependencies.
    private val worker = object : ThreadPoolExecutor(1, 1, 0L, TimeUnit.SECONDS, ArrayBlockingQueue(1)) {
        override fun execute(command: Runnable) {
            if (!queue.offer(command)) throw RejectedExecutionException()
        }
    }
    private val ui = ArrayDeque<Runnable>()
    private val reads = mutableListOf<TvVividScene>()
    private val a = TvVividScene.VELVET_NEBULA
    private val b = TvVividScene.AURORA_SILK
    private val missing = TvVividScene.RAINLIGHT
    private val loader = VividArtworkLoader(worker, ui::addLast) { scene ->
        reads.add(scene)
        scene.takeUnless { it == missing }
    }
    private var callbacks = 0
    private fun request(scene: TvVividScene) = loader.request(scene) { callbacks++ }
    private fun decode() = worker.queue.remove().run()
    private fun deliver() = ui.removeFirst().run()

    @Test fun rejectedSceneRetriesOnNextDraw() {
        worker.execute {}
        loader.request(a) { fail("rejected callback") }
        assertTrue(reads.isEmpty())
        decode() // free the queue
        request(a)
        decode()
        deliver()
        assertEquals(listOf(a), reads)
        assertEquals(a, loader.image)
        assertEquals(1, callbacks)
    }

    @Test fun latestSceneWinsAndIntermediateRequestIsSkipped() {
        loader.request(a) { fail("stale callback") }
        loader.request(missing) { fail("intermediate callback") }
        request(b)
        decode()
        deliver()
        assertNull(loader.image)
        assertEquals(0, callbacks)
        decode()
        deliver()
        assertEquals(listOf(a, b), reads)
        assertEquals(b, loader.image)
        assertEquals(1, callbacks)
    }

    @Test fun returningToSameSceneDoesNotAcceptEarlierDecode() {
        request(a)
        decode()
        request(b)
        request(a)
        deliver()
        assertNull(loader.image)
        assertEquals(0, callbacks)
        decode()
        deliver()
        assertEquals(listOf(a, a), reads)
        assertEquals(1, callbacks)
    }

    @Test fun missingArtworkDoesNotRetryEveryDraw() {
        request(missing)
        decode()
        deliver()
        repeat(120) { request(missing) }
        assertNull(loader.image)
        assertEquals(0, callbacks)
        assertTrue(worker.queue.isEmpty())
        assertEquals(listOf(missing), reads)
    }

    @Test fun releaseCancelsQueuedWorkAndAllowsReload() {
        repeat(10) {
            request(a)
            val task = worker.queue.element() as Future<*>
            loader.release()
            assertTrue(task.isCancelled)
            assertTrue(worker.queue.isEmpty())
        }
        request(a)
        decode()
        deliver()
        assertEquals(a, loader.image)
        assertEquals(1, callbacks)
        loader.release()
        assertNull(loader.image)
    }

    @Test fun lateResultCannotReplaceOrCancelReloadAfterRelease() {
        loader.request(a) { fail("released callback") }
        decode()
        loader.release()
        request(a)
        deliver()
        assertNull(loader.image)
        assertEquals(0, callbacks)
        decode()
        deliver()
        assertEquals(a, loader.image)
        assertEquals(1, callbacks)
    }
}
