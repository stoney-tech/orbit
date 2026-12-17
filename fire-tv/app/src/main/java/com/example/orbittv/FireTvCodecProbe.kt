package com.example.orbittv

import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

internal class FireTvCodecProbe(probe: () -> Unit) {
    // A timed-out Binder call can still be running. Keep the same task across retries.
    private val completion by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        FutureTask<Unit> { probe() }.also { task ->
            Thread(task, "Orbit Fire TV codec probe").apply { isDaemon = true }.start()
        }
    }

    fun awaitStartup(timeoutMillis: Long) = awaitsCompletion(timeoutMillis) || awaitsCompletion(timeoutMillis)

    /** Waits on a playback worker for the platform call to return within the attempt's deadline. */
    @Throws(InterruptedException::class)
    fun awaitsCompletion(timeoutMillis: Long): Boolean = try {
        completion.get(timeoutMillis, TimeUnit.MILLISECONDS)
        true
    } catch (_: TimeoutException) {
        false
    } catch (_: ExecutionException) {
        // Leave a completed enumeration error to the existing decoder fallback.
        true
    }
}
