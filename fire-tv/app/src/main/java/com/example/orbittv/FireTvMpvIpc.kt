package com.example.orbittv

import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.Handler
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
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
                val result = runCatching {
                    if (!BuildConfig.FIRE_TV || !retryTimeout) return@runCatching exchange(commands, deadline, canDispatch)
                    retryStartupTimeout(true) { retry ->
                        if (closed || !canDispatch()) throw CancellationException()
                        val until = if (retry) SystemClock.elapsedRealtime() + 1_500 else deadline
                        try {
                            exchange(commands, until, canDispatch)
                        } catch (error: IOException) {
                            // Android LocalSocket can report SO_TIMEOUT as a plain IOException.
                            if (!closed && SystemClock.elapsedRealtime() >= until) throw SocketTimeoutException()
                            throw error
                        }
                    }
                }
                main.post { if (!closed) done(result.getOrNull(), result.exceptionOrNull() is SocketTimeoutException) }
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
            val writer = socket.outputStream.bufferedWriter(Charsets.UTF_8)
            applyDeadline(socket, deadline)
            socket.connect(LocalSocketAddress(endpoint.path, LocalSocketAddress.Namespace.FILESYSTEM))
            applyDeadline(socket, deadline)
            if (!canDispatch()) throw CancellationException()
            commands.forEachIndexed { index, command ->
                writer.write(JSONObject().put("command", JSONArray(command)).put("request_id", index + 1).toString())
                writer.newLine()
            }
            writer.flush()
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
        if (closed || remaining <= 0) throw IOException("Player control deadline expired")
        socket.soTimeout = remaining.toInt()
    }

    private fun readReply(reader: BufferedReader, deadline: Long): String {
        val line = StringBuilder()
        while (line.length < 131_072 && SystemClock.elapsedRealtime() < deadline && !closed) {
            val character = reader.read()
            if (character == '\n'.code) return line.toString()
            if (character < 0) break
            line.append(character.toChar())
        }
        throw IOException("Player response missing or too large")
    }

    override fun close() {
        closed = true
        worker.shutdownNow()
        runCatching { activeSocket?.close() }
    }
}
