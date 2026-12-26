package com.example.orbittv

import java.io.EOFException
import java.io.IOException
import java.net.SocketTimeoutException
import org.junit.Assert.*
import org.junit.Test

class OrbitMpvDiagTest {
    @Test fun describesCommandAndPropertyNamesOnly() {
        assertEquals("set_property:pause", OrbitMpvDiag.describe(listOf(listOf("set_property", "pause", false))))
        assertEquals("get_property:duration,get_property:seekable",
            OrbitMpvDiag.describe(listOf(listOf("get_property", "duration"), listOf("get_property", "seekable"))))
        assertEquals("set_property:options/cache-secs,set_property:options/demuxer-readahead-secs",
            OrbitMpvDiag.describe(listOf(listOf("set_property", "options/cache-secs", 8.0),
                listOf("set_property", "options/demuxer-readahead-secs", 2.0))))
    }

    @Test fun neverDescribesCommandArguments() {
        val label = OrbitMpvDiag.describe(listOf(listOf("sub-add", "https://example.invalid/subs.srt?token=abc", "select", "title")))
        assertEquals("sub-add", label)
        assertEquals("seek", OrbitMpvDiag.describe(listOf(listOf("seek", 12.0, "absolute+exact"))))
        assertEquals("set_property", OrbitMpvDiag.describe(listOf(listOf("set_property", "https://example.invalid/x"))))
    }

    @Test fun classifiesOutcomes() {
        assertEquals("ok", OrbitMpvDiag.outcome(null))
        assertEquals("timeout(SocketTimeoutException)", OrbitMpvDiag.outcome(SocketTimeoutException()))
        assertEquals("eof(EOFException)", OrbitMpvDiag.outcome(EOFException()))
        assertEquals("connection-error(IOException: refused)", OrbitMpvDiag.outcome(IOException("refused")))
        assertEquals("connection-error(IOException: x cause=ErrnoExceptionFake)",
            OrbitMpvDiag.outcome(IOException("x", IllegalStateException()).let { IOException("x", ErrnoExceptionFake()) }))
        assertEquals("connection-error(IOException: socket not created)", OrbitMpvDiag.outcome(IOException("socket not created")))
        assertEquals("timeout(SocketTimeoutException)", OrbitMpvDiag.outcome(SocketTimeoutException()))
        val leaky = OrbitMpvDiag.outcome(IOException("open https://cdn.example.invalid/v.mkv?token=SECRET failed"))
        assertFalse(leaky.contains("example.invalid"))
        assertFalse(leaky.contains("SECRET"))
    }

    private class ErrnoExceptionFake : IOException()

    @Test fun redactsUrlsAndCredentialsFromMpvLogs() {
        val line = OrbitMpvDiag.redact("Failed to open https://cdn.example.invalid/video.mkv?token=SECRET\n")
        assertFalse(line.contains("example.invalid"))
        assertFalse(line.contains("SECRET"))
        assertTrue(line.contains("[url]"))
        val header = OrbitMpvDiag.redact("header Authorization: Bearer-abc123")
        assertFalse(header.contains("abc123"))
        assertEquals("Invalid seek", OrbitMpvDiag.redact("Invalid seek\n"))
    }

    @Test fun loggingIsSafeWithoutAndroidLog() {
        // android.util.Log is not mocked on the JVM; diagnostics must never throw.
        OrbitMpvDiag.log("test")
    }
}

class FireTvStrayTimeoutTest {
    @Test fun strayTimeoutWhileProgressingIsToleratedOnFireTvOnly() {
        assertTrue(tolerateFireTvStrayTimeout(fireTv = true, timedOut = true, progressing = true))
    }

    @Test fun timeoutsWithoutProgressAndConnectionErrorsStillFail() {
        assertFalse(tolerateFireTvStrayTimeout(fireTv = true, timedOut = true, progressing = false))
        assertFalse(tolerateFireTvStrayTimeout(fireTv = true, timedOut = false, progressing = true))
        assertFalse(tolerateFireTvStrayTimeout(fireTv = false, timedOut = true, progressing = true))
    }
}

class OrbitMpvDiagProgressTest {
    @Test fun reportsWhetherTimePosStoppedAdvancing() {
        assertEquals("timePos=never-advanced pos=-1ms", OrbitMpvDiag.progressSummary(10_000, 0, -1))
        assertEquals("timePos=advancing 400ms ago pos=2500ms", OrbitMpvDiag.progressSummary(10_000, 9_600, 2_500))
        assertEquals("timePos=stopped-advancing 3000ms ago pos=2500ms", OrbitMpvDiag.progressSummary(10_000, 7_000, 2_500))
    }

    @Test fun tracksAdvancesOnly() {
        OrbitMpvDiag.resetProgress()
        OrbitMpvDiag.noteTimePos(0, 1_000)
        assertEquals(0L, OrbitMpvDiag.lastTimePosAdvanceAt)
        OrbitMpvDiag.noteTimePos(40, 1_100)
        assertEquals(1_100L, OrbitMpvDiag.lastTimePosAdvanceAt)
        OrbitMpvDiag.noteTimePos(40, 1_500)
        assertEquals(1_100L, OrbitMpvDiag.lastTimePosAdvanceAt)
        OrbitMpvDiag.resetProgress()
    }
}
