package com.example.orbittv

import java.io.File
import org.junit.Assert.*
import org.junit.Test

/**
 * Locks in the LocalSocket setup order behind the Candidate 3 "socket not created" failure.
 * android.net.LocalSocket is not usable on the JVM, so this checks the source order instead: on Android 11 the
 * descriptor is created by getOutputStream()/connect(), and setSoTimeout() (applyDeadline) fails before that.
 */
class FireTvIpcSocketOrderTest {
    private fun source(name: String): String {
        val candidates = listOf(
            "src/main/java/com/example/orbittv/${name}",
            "app/src/main/java/com/example/orbittv/${name}",
            "fire-tv/app/src/main/java/com/example/orbittv/${name}",
        ).map(::File)
        return (candidates.firstOrNull { it.isFile } ?: error("${name} not found from " + File(".").absolutePath)).readText()
    }

    @Test fun outputStreamIsAcquiredBeforeTheFirstDeadline() {
        val text = source("FireTvMpvIpc.kt")
        val from = text.indexOf("private fun exchangeOn(")
        assertTrue("missing exchangeOn", from >= 0)
        val exchange = text.substring(from)
        val output = exchange.indexOf("socket.outputStream")
        val deadline = exchange.indexOf("applyDeadline(socket, deadline)")
        val connect = exchange.indexOf("connectOnce(socket, label, sentAt)")
        assertTrue("outputStream missing", output >= 0)
        assertTrue("output stream must be acquired before the first applyDeadline", output < deadline)
        assertTrue("first applyDeadline must come before connect", deadline < connect)
        assertTrue("deadline must be re-applied after connect", exchange.indexOf("applyDeadline(socket, deadline)", connect) > connect)
        assertEquals("the writer is created once and reused", 1, Regex("socket\\.outputStream").findAll(exchange).count())
    }

    @Test fun otherLocalSocketUsersSetTimeoutsOnlyAfterTheDescriptorExists() {
        for (name in listOf("VideoBuffering.kt", "AndroidVideoAudio.kt")) {
            val text = source(name)
            for (block in text.split("LocalSocket().use").drop(1)) {
                val socketBlock = block.substringBefore("\n    }")
                val timeout = socketBlock.indexOf("soTimeout")
                if (timeout < 0) continue
                val created = listOf(socketBlock.indexOf("connect("), socketBlock.indexOf("outputStream"), socketBlock.indexOf("inputStream"))
                    .filter { it >= 0 }.minOrNull() ?: Int.MAX_VALUE
                assertTrue("${name} sets soTimeout before the socket descriptor exists", created < timeout)
            }
        }
    }
}
