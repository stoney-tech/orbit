package com.example.orbittv

import android.os.SystemClock
import android.util.Log
import java.io.EOFException
import java.io.IOException
import java.net.SocketTimeoutException

/**
 * QA diagnostics for the Fire TV mpv control link. Lines go to logcat under the tag OrbitMpvDiag.
 * Only command and property names, timings, outcomes and player state are logged: never command
 * arguments, URLs, headers or credentials. Every call is a no-op outside Fire TV and never throws.
 */
internal object OrbitMpvDiag {
    const val TAG = "OrbitMpvDiag"
    private val url = Regex("""(?i)\b[a-z][a-z0-9+.-]*://\S+""")
    private val sensitive = Regex("(?i)(authorization|cookie|token|api[_-]?key|password|passwd|secret)\\s*[:=]\\s*\\S+")
    private val safeName = Regex("[A-Za-z0-9_./-]{1,64}")

    val enabled get() = BuildConfig.FIRE_TV

    /** elapsedRealtime of the last observed time-pos advance; 0 if none yet. Written on the main thread. */
    @Volatile var lastTimePosAdvanceAt = 0L
    @Volatile var lastTimePosMs = -1L

    fun noteTimePos(positionMs: Long, now: Long) {
        if (lastTimePosMs >= 0 && positionMs > lastTimePosMs) lastTimePosAdvanceAt = now
        lastTimePosMs = positionMs
    }

    fun resetProgress() {
        lastTimePosAdvanceAt = 0L
        lastTimePosMs = -1L
    }

    /** Whether time-pos had stopped advancing when a control-link request failed. */
    fun progressSummary(now: Long): String = progressSummary(now, lastTimePosAdvanceAt, lastTimePosMs)

    fun progressSummary(now: Long, advancedAt: Long, positionMs: Long): String = when {
        advancedAt <= 0L -> "timePos=never-advanced pos=${positionMs}ms"
        now - advancedAt > PROGRESS_STALL_MS -> "timePos=stopped-advancing ${now - advancedAt}ms ago pos=${positionMs}ms"
        else -> "timePos=advancing ${now - advancedAt}ms ago pos=${positionMs}ms"
    }

    fun log(message: String) {
        if (!BuildConfig.FIRE_TV) return
        // android.util.Log is not mocked in JVM unit tests; diagnostics must never affect playback.
        runCatching { Log.i(TAG, "t=${SystemClock.elapsedRealtime()}ms $message") }
    }

    /** Names of the commands in one control-link request, with property names for get/set_property. */
    fun describe(commands: List<List<Any>>): String = commands.joinToString(",") { command ->
        val name = command.firstOrNull()?.toString()?.takeIf(safeName::matches) ?: "?"
        val property = command.getOrNull(1)?.toString()?.takeIf { safeName.matches(it) && "://" !in it }
        if ((name == "get_property" || name == "set_property") && property != null) "$name:$property" else name
    }

    fun outcome(error: Throwable?): String = when (error) {
        null -> "ok"
        is SocketTimeoutException -> "timeout(${error.javaClass.simpleName}${messageSuffix(error)})"
        is EOFException -> "eof(${error.javaClass.simpleName}${messageSuffix(error)})"
        else -> "connection-error(${error.javaClass.simpleName}${messageSuffix(error)}" +
            "${error.cause?.let { " cause=${it.javaClass.simpleName}${messageSuffix(it)}" } ?: ""})"
    }

    /** Exception messages such as "socket not created", redacted and shortened; empty when there is no message. */
    private fun messageSuffix(error: Throwable): String {
        val message = error.message?.let(::redact)?.replace('\n', ' ')?.take(120).orEmpty()
        return if (message.isBlank()) "" else ": $message"
    }

    /** Removes URLs and credential-like pairs from mpv log text before it reaches logcat. */
    fun redact(text: String): String = sensitive.replace(url.replace(text, "[url]")) { "${it.groupValues[1]}=[redacted]" }
        .trim().take(400)

    fun mpvLevel(level: Int): String = when (level) {
        10 -> "fatal"
        20 -> "error"
        30 -> "warn"
        40 -> "info"
        50 -> "verbose"
        else -> "debug"
    }

}

internal const val PROGRESS_STALL_MS = 1_500L
