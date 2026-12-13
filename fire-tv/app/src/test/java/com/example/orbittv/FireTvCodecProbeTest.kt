package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit.SECONDS
import java.util.concurrent.atomic.AtomicInteger

class FireTvCodecProbeTest {
    @Test(timeout = 10_000)
    fun repeatedTimeoutsKeepOneWorkerAndTheProbeCanRecover() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val calls = AtomicInteger()
        val probe = FireTvCodecProbe {
            calls.incrementAndGet()
            started.countDown()
            release.await()
        }

        try {
            assertEquals(0, calls.get())
            assertFalse(probe.awaitsCompletion(100))
            assertTrue(started.await(5, SECONDS))
            assertFalse(probe.awaitsCompletion(100))
            assertEquals(1, calls.get())

            release.countDown()
            assertTrue(probe.awaitsCompletion(5_000))
            assertEquals(1, calls.get())
        } finally {
            release.countDown()
        }
    }

    @Test(timeout = 10_000)
    fun aCompletedProbeExceptionAllowsTheExistingDecoderPath() {
        val probe = FireTvCodecProbe { throw IllegalStateException("Fixture codec list unavailable") }

        assertTrue(probe.awaitsCompletion(5_000))
    }

    @Test(timeout = 10_000)
    fun interruptingAWaiterDoesNotCancelTheProbe() {
        val release = CountDownLatch(1)
        val probe = FireTvCodecProbe { release.await() }

        try {
            assertFalse(probe.awaitsCompletion(100))
            val waiter = FutureTask {
                Thread.currentThread().interrupt()
                try {
                    probe.awaitsCompletion(5_000)
                    false
                } catch (_: InterruptedException) {
                    true
                }
            }
            Thread(waiter).apply { isDaemon = true }.start()

            assertTrue(waiter.get(5, SECONDS))
            assertFalse(probe.awaitsCompletion(100))
            release.countDown()
            assertTrue(probe.awaitsCompletion(5_000))
        } finally {
            release.countDown()
        }
    }
}
