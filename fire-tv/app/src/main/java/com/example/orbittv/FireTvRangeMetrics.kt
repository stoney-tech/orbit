package com.example.orbittv

/** Per-stream counters. Compare snapshots to measure a window without sampling every range. */
internal class FireTvRangeMetrics {
    private var attemptedReads = 0L
    private var verifiedReads = 0L
    private var failedReads = 0L
    private var requestedBytes = 0L
    private var verifiedBytes = 0L
    private var readNanos = 0L
    private var verifiedNetworkReads = 0L
    private var verifiedNetworkBytes = 0L
    private var lookAheadReads = 0L
    private var lookAheadBytes = 0L
    private var httpAttempts = 0L
    private var headersReceived = 0L
    private var headerNanos = 0L
    private var httpNanos = 0L
    private var bodyBytes = 0L
    private var bodyNanos = 0L

    @Synchronized fun startRead(bytes: Int) {
        attemptedReads++
        requestedBytes += bytes
    }

    @Synchronized fun finishRead(bytes: Int, elapsedNanos: Long) {
        if (bytes == 0) failedReads++ else verifiedReads++
        verifiedBytes += bytes
        readNanos += elapsedNanos
    }

    @Synchronized fun recordVerifiedNetworkRead(bytes: Int) {
        verifiedNetworkReads++
        verifiedNetworkBytes += bytes
    }

    @Synchronized fun recordLookAheadRead(bytes: Int) {
        lookAheadReads++
        lookAheadBytes += bytes
    }

    @Synchronized fun startHttp() {
        httpAttempts++
    }

    @Synchronized fun finishHttp(elapsedNanos: Long, headersNanos: Long?, receivedBytes: Long, readBodyNanos: Long) {
        if (headersNanos != null) {
            headersReceived++
            headerNanos += headersNanos
        }
        httpNanos += elapsedNanos
        bodyBytes += receivedBytes
        bodyNanos += readBodyNanos
    }

    @Synchronized fun snapshot() = FireTvRangeSnapshot(
        System.nanoTime(), attemptedReads, verifiedReads, failedReads, requestedBytes, verifiedBytes, readNanos,
        verifiedNetworkReads, verifiedNetworkBytes, lookAheadReads, lookAheadBytes,
        httpAttempts, headersReceived, headerNanos, httpNanos, bodyBytes, bodyNanos,
    )
}

/** Body totals include the probe and bytes from incomplete attempts. Disk and memory hits bypass these counters. */
internal data class FireTvRangeSnapshot(
    val timeNanos: Long,
    val attemptedReads: Long,
    val verifiedReads: Long,
    val failedReads: Long,
    val requestedBytes: Long,
    val verifiedBytes: Long,
    val readNanos: Long,
    val verifiedNetworkReads: Long,
    val verifiedNetworkBytes: Long,
    val lookAheadReads: Long,
    val lookAheadBytes: Long,
    val httpAttempts: Long,
    val headersReceived: Long,
    val headerNanos: Long,
    val httpNanos: Long,
    val bodyBytes: Long,
    val bodyNanos: Long,
)
