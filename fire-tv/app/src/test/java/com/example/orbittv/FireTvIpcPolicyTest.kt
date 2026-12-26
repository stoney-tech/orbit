package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class FireTvIpcPolicyTest {
    @Test fun exchangeDeadlineStartsWhenTheWorkerBegins() {
        // A job queued at t=0 that waited 1,400 ms behind startup requests still gets the full 1.5 s.
        val queuedAt = 0L
        val workerStartedAt = queuedAt + 1_400
        assertEquals(workerStartedAt + 1_500, ipcExchangeDeadline(workerStartedAt))
        assertTrue(ipcExchangeDeadline(workerStartedAt) - workerStartedAt == IPC_EXCHANGE_TIMEOUT_MS)
        assertEquals(1_500L, IPC_EXCHANGE_TIMEOUT_MS)
    }

    @Test fun connectFailureIsRetriedOnceOnFireTvWithinTheDeadline() {
        assertTrue(shouldRetryIpcConnect(fireTv = true, connectRetry = true, closed = false, now = 100, deadline = 1_500))
        // The retry itself never retries again.
        assertFalse(shouldRetryIpcConnect(fireTv = true, connectRetry = false, closed = false, now = 100, deadline = 1_500))
        assertFalse(shouldRetryIpcConnect(fireTv = false, connectRetry = true, closed = false, now = 100, deadline = 1_500))
        assertFalse(shouldRetryIpcConnect(fireTv = true, connectRetry = true, closed = true, now = 100, deadline = 1_500))
        assertFalse(shouldRetryIpcConnect(fireTv = true, connectRetry = true, closed = false, now = 1_500, deadline = 1_500))
    }

    @Test fun replyBudgetToleratesStartupEventBursts() {
        assertTrue(MAX_REPLY_LINES > 64)
    }
}
