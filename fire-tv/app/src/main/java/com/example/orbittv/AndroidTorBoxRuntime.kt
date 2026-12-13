package com.example.orbittv

import android.content.Context
import android.util.AtomicFile
import org.json.JSONException
import org.json.JSONObject
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.atomic.AtomicBoolean

internal data class TorBoxReply(
    val code: Int,
    val payload: JSONObject?,
    val location: String? = null,
    val retryAfterMs: Long? = null,
    val workerMs: Long? = null,
)

/** Invokes the bundled Norbits provider with the same isolated CPython installation as yt-dlp. */
internal class AndroidTorBoxRuntime(context: Context) {
    private val app = context.applicationContext
    private val python = AndroidYoutubeRuntime(app)

    fun request(input: JSONObject, scope: RequestScope, connectMs: Int, readMs: Int): TorBoxReply {
        scope.check()
        val worker = acquire(scope)
        val owned = AtomicBoolean(true)
        val expired = AtomicBoolean(false)
        val deadline = scope.after(connectMs.toLong() + readMs + 2_000L) {
            if (owned.compareAndSet(true, false)) {
                expired.set(true)
                worker.close()
            }
        }
        var detach: (() -> Unit)? = null
        var healthy = false
        val result = try {
            detach = scope.onCancellation { if (owned.compareAndSet(true, false)) worker.close() }
            input.put("connectMs", connectMs).put("readMs", readMs)
            scope.networkHandle?.let { input.put("networkHandle", it) }
            worker.input.write(input.toString())
            worker.input.newLine()
            worker.input.flush()
            val size = worker.output.readInt()
            if (size !in 1..maxOutput) throw runtimeFailure("The bundled TorBox Python provider returned an invalid response length.")
            val output = ByteArray(size)
            worker.output.readFully(output)
            scope.check()
            if (expired.get()) throw timeout()
            JSONObject(output.toString(Charsets.UTF_8)).also { healthy = true }
        } catch (failure: IOException) {
            scope.check()
            if (expired.get()) throw timeout()
            throw failure as? ProviderFailure ?: runtimeFailure("Android could not communicate with the TorBox Python provider.")
        } catch (_: JSONException) {
            throw runtimeFailure("The bundled TorBox Python provider returned an invalid reply.")
        } finally {
            deadline.cancel(false)
            detach?.invoke()
            if (owned.compareAndSet(true, false)) {
                if (healthy && worker.process.isAlive) recycle(worker, scope) else worker.close()
            }
        }
        result.optString("problem").takeIf(String::isNotBlank)?.let { problem ->
            throw when (problem) {
                "AUTHENTICATION" -> ProviderFailure("TorBox rejected the API credentials.", problem = ProviderProblem.AUTHENTICATION)
                "DNS" -> ProviderFailure("TorBox hostname could not be resolved.", true, ProviderProblem.DNS)
                "TIMEOUT" -> timeout()
                "TLS" -> ProviderFailure("Android could not verify the TLS connection to TorBox.", problem = ProviderProblem.TLS)
                "UNREACHABLE" -> ProviderFailure("Android could not reach TorBox.", true, ProviderProblem.UNREACHABLE)
                else -> ProviderFailure("TorBox returned an incompatible response.", problem = ProviderProblem.INCOMPATIBLE)
            }
        }
        val status = result.optInt("status", -1)
        if (status !in 100..599) throw runtimeFailure("The bundled TorBox Python provider returned an invalid status.")
        return TorBoxReply(status, result.optJSONObject("payload"), result.optString("location").takeIf(String::isNotEmpty),
            result.optLong("retryAfterMs", -1).takeIf { it >= 0 }, result.optLong("workerMs", -1).takeIf { it >= 0 })
    }

    private fun acquire(scope: RequestScope): Worker {
        val key = WorkerKey(app.noBackupFilesDir, scope.networkHandle)
        synchronized(workers) {
            val slot = idle
            if (slot != null && slot.worker.key == key) {
                idle = null
                slot.expiry?.cancel(false)
                if (slot.worker.process.isAlive) return slot.worker
            }
        }
        val builder = try {
            python.pythonProcess("-B", "-s", installBridge().absolutePath)
                .redirectError(File("/dev/null")).apply { environment().remove("PYTHONPATH") }
        } catch (_: IOException) {
            throw runtimeFailure("TorBox could not initialize its bundled Python runtime and provider module.")
        }
        scope.check()
        try {
            return Worker(key, builder.start())
        } catch (_: IOException) {
            throw runtimeFailure("Android could not start the bundled TorBox Python provider.")
        }
    }

    private fun recycle(worker: Worker, scope: RequestScope) {
        val slot = IdleWorker(worker)
        val previous = synchronized(workers) {
            val old = idle
            old?.expiry?.cancel(false)
            idle = slot
            slot.expiry = scope.after(5_000L) {
                val inactive = synchronized(workers) {
                    if (idle !== slot) false else {
                        idle = null
                        true
                    }
                }
                if (inactive) worker.close()
            }
            old
        }
        previous?.worker?.close()
    }

    private fun installBridge(): File {
        val directory = File(app.noBackupFilesDir, "orbit-torbox-python")
        val bridge = File(directory, "orbit_torbox_bridge.py")
        synchronized(installation) {
            if (installed == directory && bridge.isFile) return bridge
            for (name in listOf("norbits_torbox.py", bridge.name)) {
                val asset = AtomicFile(File(directory, name))
                val stream = asset.startWrite()
                try {
                    app.assets.open(name).use { it.copyTo(stream) }
                    asset.finishWrite(stream)
                } catch (failure: IOException) {
                    asset.failWrite(stream)
                    throw failure
                }
            }
            installed = directory
        }
        return bridge
    }

    private fun timeout() = ProviderFailure("TorBox did not respond in time.", true, ProviderProblem.TIMEOUT)

    private fun runtimeFailure(message: String) = ProviderFailure(message, problem = ProviderProblem.RUNTIME)

    private data class WorkerKey(val directory: File, val networkHandle: Long?)

    private class Worker(val key: WorkerKey, val process: Process) {
        val input = process.outputStream.bufferedWriter(Charsets.UTF_8)
        val output = DataInputStream(process.inputStream.buffered())

        fun close() { process.destroyForcibly() }
    }

    private class IdleWorker(val worker: Worker, var expiry: ScheduledFuture<*>? = null)

    private companion object {
        const val maxOutput = 4 * 1024 * 1024 + 32 * 1024
        val installation = Any()
        val workers = Any()
        var installed: File? = null
        var idle: IdleWorker? = null
    }
}
