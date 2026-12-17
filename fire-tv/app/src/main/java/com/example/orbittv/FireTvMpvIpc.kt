package com.example.orbittv

import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.Handler
import android.os.SystemClock
import android.system.ErrnoException
import android.system.OsConstants
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CancellationException
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** A failed player must be able to time out without blocking Fire TV input dispatch. */
internal class FireTvMpvIpc(private val endpoint: File, private val main: Handler) : AutoCloseable {
    private val worker = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(16)) { task ->
        Thread(task, "Orbit Fire TV player controls").apply { isDaemon = true }
    }
    @Volatile private var closed = false
    @Volatile private var activeSocket: LocalSocket? = null

    /** A null result means IPC did not respond. Property-unavailable replies remain distinct. */
    fun request(commands: List<List<Any>>, canDispatch: () -> Boolean = { true },
                done: (List<JSONObject>?) -> Unit) {
        requestControl(commands, false, canDispatch) { replies, _ -> done(replies) }
    }

    fun requestControl(commands: List<List<Any>>, retryTimeout: Boolean, canDispatch: () -> Boolean = { true },
                       done: (List<JSONObject>?, timedOut: Boolean) -> Unit) {
        if (closed) return
        val deadline = SystemClock.elapsedRealtime() + 1_500
        try {
            worker.execute {
                if (closed || !canDispatch()) return@execute
                val result = runIpcControl(retryTimeout) { retry ->
                    if (retry && (closed || !canDispatch())) throw CancellationException()
                    val until = if (retry) SystemClock.elapsedRealtime() + 1_500 else deadline
                    exchange(commands, until, canDispatch)
                }
                main.post { if (!closed) done(result.getOrNull(), result.timedOut) }
            }
        } catch (_: RejectedExecutionException) {
            if (!closed) main.post { if (!closed) done(null, false) }
        }
    }

    private fun exchange(
        commands: List<List<Any>>,
        deadline: Long,
        canDispatch: () -> Boolean,
    ): List<JSONObject> = LocalSocket().use { socket ->
        activeSocket = socket
        try {
            applyDeadline(socket, deadline)
            socket.connect(LocalSocketAddress(endpoint.path, LocalSocketAddress.Namespace.FILESYSTEM))
            applyDeadline(socket, deadline)
            if (!canDispatch()) throw CancellationException()
            val writer = socket.outputStream.bufferedWriter(Charsets.UTF_8)
            socketIo(deadline) {
                commands.forEachIndexed { index, command ->
                    writer.write(JSONObject().put("command", JSONArray(command)).put("request_id", index + 1).toString())
                    writer.newLine()
                }
                writer.flush()
            }
            val reader = socket.inputStream.bufferedReader(Charsets.UTF_8)
            val replies = mutableMapOf<Int, JSONObject>()
            repeat(64) {
                applyDeadline(socket, deadline)
                val response = JSONObject(readReply(reader, deadline))
                val id = response.optInt("request_id")
                if (id in 1..commands.size) replies.putIfAbsent(id, response)
                if (replies.size == commands.size) return@use (1..commands.size).map(replies::getValue)
            }
            throw IOException("Player response incomplete")
        } finally {
            activeSocket = null
        }
    }

    private fun applyDeadline(socket: LocalSocket, deadline: Long) {
        val remaining = deadline - SystemClock.elapsedRealtime()
        if (closed) throw CancellationException()
        if (remaining <= 0) throw SocketTimeoutException("Player control deadline expired")
        socket.soTimeout = remaining.toInt()
    }

    // Connect, socket configuration and protocol errors must never inherit a stream timeout.
    private inline fun <T> socketIo(deadline: Long, operation: () -> T): T = try {
        operation()
    } catch (error: IOException) {
        if (closed) throw CancellationException()
        throw classifySocketIo(error, SystemClock.elapsedRealtime() >= deadline)
    }

    private fun readReply(reader: BufferedReader, deadline: Long): String {
        val line = StringBuilder()
        while (true) {
            if (closed) throw CancellationException()
            if (line.length >= 131_072) throw IOException("Player response too large")
            if (SystemClock.elapsedRealtime() >= deadline) throw SocketTimeoutException("Player control deadline expired")
            val character = socketIo(deadline) { reader.read() }
            if (character < 0) throw EOFException("Player response ended prematurely")
            if (character == '\n'.code) return line.toString()
            line.append(character.toChar())
        }
    }

    override fun close() {
        closed = true
        worker.shutdownNow()
        runCatching { activeSocket?.close() }
    }
}

internal inline fun <T> runIpcControl(retryTimeout: Boolean, attempt: (Boolean) -> T): Result<T> =
    runCatching { retryStartupTimeout(BuildConfig.FIRE_TV && retryTimeout, attempt) }

internal val Result<*>.timedOut get() = exceptionOrNull() is SocketTimeoutException

// Android LocalSocket may surface SO_TIMEOUT as errno or a plain IOException without a cause.
internal fun classifySocketIo(error: IOException, expired: Boolean): IOException {
    if (error is SocketTimeoutException || error is EOFException) return error
    val cause = error.cause
    val timeout = when (cause) {
        // On Android/Linux EWOULDBLOCK is EAGAIN.
        is ErrnoException -> cause.errno == OsConstants.EAGAIN || cause.errno == OsConstants.ETIMEDOUT
        null -> error.javaClass == IOException::class.java && expired
        else -> false
    }
    return if (timeout) SocketTimeoutException("Player control deadline expired").apply { initCause(error) }
    else error
}
