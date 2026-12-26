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

    private fun connectOnce(socket: LocalSocket, label: String, sentAt: Long) {
        try {
            socket.connect(LocalSocketAddress(endpoint.path, LocalSocketAddress.Namespace.FILESYSTEM))
        } catch (error: IOException) {
            if (OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc connect failed cmd=[$label] after=${SystemClock.elapsedRealtime() - sentAt}ms " +
                "error=${error.javaClass.simpleName}${error.cause?.let { " cause=${it.javaClass.simpleName}" } ?: ""}")
            throw error
        }
    }

    /** A null result means IPC did not respond. Property-unavailable replies remain distinct. */
    fun request(commands: List<List<Any>>, canDispatch: () -> Boolean = { true },
                done: (List<JSONObject>?) -> Unit) {
        requestControl(commands, false, canDispatch) { replies, _ -> done(replies) }
    }

    fun requestControl(commands: List<List<Any>>, retryTimeout: Boolean, canDispatch: () -> Boolean = { true },
                       done: (List<JSONObject>?, timedOut: Boolean) -> Unit) {
        if (closed) return
        // The deadline starts when the worker begins the job, so time spent queued behind earlier
        // startup requests never consumes this request's own 1.5 s.
        val queuedAt = SystemClock.elapsedRealtime()
        try {
            worker.execute {
                if (closed || !canDispatch()) return@execute
                val label = OrbitMpvDiag.describe(commands)
                val startedAt = SystemClock.elapsedRealtime()
                val queueWait = startedAt - queuedAt
                var attempts = 0
                val result = runIpcControl(retryTimeout) { retry ->
                    if (retry && (closed || !canDispatch())) throw CancellationException()
                    val until = ipcExchangeDeadline(SystemClock.elapsedRealtime())
                    attempts++
                    exchange(commands, until, canDispatch, label, attempts)
                }
                if (OrbitMpvDiag.enabled) {
                    val error = result.exceptionOrNull()
                    val finishedAt = SystemClock.elapsedRealtime()
                    OrbitMpvDiag.log("ipc done cmd=[$label] queueWait=${queueWait}ms exchange=${finishedAt - startedAt}ms " +
                        "attempts=$attempts outcome=${if (error is CancellationException) "cancelled" else OrbitMpvDiag.outcome(error)}" +
                        (if (error != null) " ${OrbitMpvDiag.progressSummary(finishedAt)}" else ""))
                }
                main.post { if (!closed) done(result.getOrNull(), result.timedOut) }
            }
        } catch (_: RejectedExecutionException) {
            OrbitMpvDiag.log("ipc rejected cmd=[${OrbitMpvDiag.describe(commands)}] outcome=connection-error(RejectedExecutionException)")
            if (!closed) main.post { if (!closed) done(null, false) }
        }
    }

    private fun exchange(
        commands: List<List<Any>>,
        deadline: Long,
        canDispatch: () -> Boolean,
        label: String = "",
        attempt: Int = 1,
        connectRetry: Boolean = true,
    ): List<JSONObject> {
        val socket = LocalSocket()
        try {
            return exchangeOn(socket, commands, deadline, canDispatch, label, attempt)
        } catch (error: ConnectFailed) {
            // A transient connect failure (for example while mpv is still opening its IPC socket) gets one retry
            // on a fresh socket, within the same exchange deadline. Nothing was sent yet.
            val cause = error.cause as IOException
            if (!shouldRetryIpcConnect(BuildConfig.FIRE_TV, connectRetry, closed, SystemClock.elapsedRealtime(), deadline)) throw cause
            if (OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc connect retry cmd=[$label]")
            try {
                Thread.sleep(IPC_CONNECT_RETRY_DELAY_MS)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                throw CancellationException()
            }
            if (!canDispatch()) throw CancellationException()
            return exchange(commands, deadline, canDispatch, label, attempt, connectRetry = false)
        } finally {
            runCatching { socket.close() }
        }
    }

    private class ConnectFailed(override val cause: IOException) : IOException(cause)

    private fun exchangeOn(
        socket: LocalSocket,
        commands: List<List<Any>>,
        deadline: Long,
        canDispatch: () -> Boolean,
        label: String,
        attempt: Int,
    ): List<JSONObject> = socket.use { socket ->
        activeSocket = socket
        val sentAt = SystemClock.elapsedRealtime()
        var connected = false
        if (OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc send cmd=[$label] attempt=$attempt t=$sentAt")
        try {
            // Android 11 creates the LocalSocket descriptor on getOutputStream() or connect(). setSoTimeout()
            // (applyDeadline) needs that descriptor, so acquire the output stream first; otherwise it throws
            // "socket not created". The connect-retry path runs this same function on its fresh socket.
            val writer = socket.outputStream.bufferedWriter(Charsets.UTF_8)
            applyDeadline(socket, deadline)
            try {
                connectOnce(socket, label, sentAt)
            } catch (error: IOException) {
                if (closed) throw CancellationException()
                throw ConnectFailed(error)
            }
            connected = true
            if (OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc connect cmd=[$label] after=${SystemClock.elapsedRealtime() - sentAt}ms")
            applyDeadline(socket, deadline)
            if (!canDispatch()) throw CancellationException()
            socketIo(deadline) {
                commands.forEachIndexed { index, command ->
                    writer.write(JSONObject().put("command", JSONArray(command)).put("request_id", index + 1).toString())
                    writer.newLine()
                }
                writer.flush()
            }
            val reader = socket.inputStream.bufferedReader(Charsets.UTF_8)
            val replies = mutableMapOf<Int, JSONObject>()
            var lines = 0
            var events = 0
            // Event lines (no request_id) do not count toward the reply budget; the deadline bounds the read.
            while (lines < MAX_REPLY_LINES) {
                lines++
                applyDeadline(socket, deadline)
                val response = JSONObject(readReply(reader, deadline))
                if (response.has("event")) {
                    events++
                    continue
                }
                val id = response.optInt("request_id")
                if (id in 1..commands.size) replies.putIfAbsent(id, response)
                if (replies.size == commands.size) {
                    if (events > 0 && OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc events skipped cmd=[$label] events=$events")
                    return@use (1..commands.size).map(replies::getValue)
                }
            }
            throw IOException("Player response incomplete")
        } finally {
            activeSocket = null
            if (connected && OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc disconnect cmd=[$label] after=${SystemClock.elapsedRealtime() - sentAt}ms")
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
        if (!closed && OrbitMpvDiag.enabled) OrbitMpvDiag.log("ipc close (link released)")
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

internal const val IPC_EXCHANGE_TIMEOUT_MS = 1_500L
internal const val IPC_CONNECT_RETRY_DELAY_MS = 50L
internal const val MAX_REPLY_LINES = 4_096

/** The 1.5 s exchange deadline starts when the worker begins the attempt, not when the request was queued. */
internal fun ipcExchangeDeadline(attemptStartedAt: Long) = attemptStartedAt + IPC_EXCHANGE_TIMEOUT_MS

/** A failed connect (nothing sent yet) is retried once, on Fire TV, on a fresh socket, inside the same deadline. */
internal fun shouldRetryIpcConnect(fireTv: Boolean, connectRetry: Boolean, closed: Boolean, now: Long, deadline: Long) =
    fireTv && connectRetry && !closed && now < deadline
