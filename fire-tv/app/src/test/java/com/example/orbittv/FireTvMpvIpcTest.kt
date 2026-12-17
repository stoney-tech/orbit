package com.example.orbittv

import java.io.EOFException
import java.io.IOException
import java.net.SocketException
import java.net.SocketTimeoutException
import org.junit.Assert.*
import org.junit.Test

class FireTvMpvIpcTest {
    private fun checkFailure(error: IOException, stream: Boolean, expired: Boolean, timeout: Boolean,
                             startup: Boolean = true) {
        val attempts = mutableListOf<Boolean>()
        val result = runIpcControl<Unit>(startup) { retry ->
            attempts += retry
            // Connect failures leave exchange directly. Only read/write errors use SO_TIMEOUT.
            throw if (stream) classifySocketIo(error, expired) else error
        }
        assertEquals(timeout, result.timedOut)
        assertEquals(if (BuildConfig.FIRE_TV && timeout && startup) listOf(false, true) else listOf(false), attempts)
        if (!timeout) assertSame(error, result.exceptionOrNull())
    }

    @Test fun lateConnectFailureDoesNotRetry() {
        checkFailure(IOException("Connection refused"), stream = false, expired = true, timeout = false)
    }

    @Test fun lateEofIsNotATimeout() {
        checkFailure(EOFException(), stream = true, expired = true, timeout = false)
    }

    @Test fun socketTimeoutRetriesOnceOnlyDuringFireTvStartup() {
        checkFailure(SocketTimeoutException(), stream = false, expired = true, timeout = true)
        checkFailure(SocketTimeoutException(), stream = true, expired = false, timeout = true)
    }

    @Test fun expiredLocalSocketReadOrWriteRetriesOnceOnlyDuringFireTvStartup() {
        checkFailure(IOException(), stream = true, expired = true, timeout = true)
        checkFailure(IOException(), stream = true, expired = true, timeout = true, startup = false)
    }

    @Test fun earlyStreamFailureAndLateConnectionResetAreFinal() {
        checkFailure(IOException(), stream = true, expired = false, timeout = false)
        checkFailure(SocketException("Connection reset"), stream = true, expired = true, timeout = false)
        checkFailure(IOException(SocketException()), stream = true, expired = true, timeout = false)
    }
}
