package com.example.orbittv

import android.content.Context
import android.util.AtomicFile
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

internal data class PublisherFile(val name: String, val bytes: Long)
internal data class PublisherReference(val source: DiscoveredSource, val file: PublisherFile)
internal data class PublisherResults(val status: String, val references: List<PublisherReference>)

/** The bundled publisher adapter reads public metadata without TorBox credentials. */
internal class BlenderDiscovery(context: Context, private val scope: RequestScope) {
    private val app = context.applicationContext

    fun search(identity: TitleIdentity): PublisherResults {
        val year = identity.year
        if (year == null || identity.season != null || identity.episode != null) {
            return PublisherResults("outside_catalogue", emptyList())
        }
        val response = invoke(identity.title, year)
        return try {
            val status = response.getString("status")
            val references = when (status) {
                "found" -> {
                    val rows = response.getJSONArray("references")
                    if (rows.length() !in 1..5) throw incompatible()
                    (0 until rows.length()).map { index ->
                        val item = rows.getJSONObject(index)
                        val hash = item.getString("hash")
                        val file = PublisherFile(item.getString("name"), item.getLong("bytes"))
                        if (!hashPattern.matches(hash) || file.bytes <= 0 || file.name.length > 180 ||
                            cleanName(file.name) != file.name || !file.name.endsWith(".mp4", ignoreCase = true)) {
                            throw incompatible()
                        }
                        PublisherReference(
                            DiscoveredSource(hash, identity.display, resolutionTag(file.name).orEmpty(), "", "",
                                file.bytes, "mp4", provider = Provider.TORBOX, identity = identity),
                            file,
                        )
                    }
                }
                "outside_catalogue", "not_listed", "ambiguous", "no_files" -> emptyList()
                "http_error" -> {
                    verifyProviderHttp(label, response.getInt("code"))
                    throw incompatible()
                }
                "network_error" -> throw ProviderFailure("Orbit could not reach Blender’s catalogue.",
                    problem = ProviderProblem.UNREACHABLE)
                "timeout" -> throw timeout()
                else -> throw incompatible()
            }
            PublisherResults(status, references)
        } catch (_: JSONException) {
            throw incompatible()
        }
    }

    private fun invoke(title: String, year: Int): JSONObject {
        val process = try {
            val script = install()
            val builder = AndroidYoutubeRuntime(app).pythonProcess("-B", "-S", script.absolutePath, "--", title, year.toString())
                .redirectError(File("/dev/null")).apply { environment().remove("PYTHONPATH") }
            scope.check()
            builder.start()
        } catch (failure: IOException) {
            scope.check()
            throw ProviderFailure("Android could not start Blender discovery.", problem = ProviderProblem.RUNTIME)
        }
        val timedOut = AtomicBoolean()
        val deadline = scope.after(36_000) {
            timedOut.set(true)
            process.destroyForcibly()
        }
        var detach: (() -> Unit)? = null
        try {
            detach = scope.onCancellation { process.destroyForcibly() }
            process.outputStream.close()
            val bytes = process.inputStream.use { it.readNBytes(maxOutput + 1) }
            if (bytes.size > maxOutput) throw incompatible()
            val exitCode = process.waitFor()
            scope.check()
            if (timedOut.get()) throw timeout()
            if (exitCode != 0) throw incompatible()
            return JSONObject(bytes.toString(Charsets.UTF_8))
        } catch (failure: ProviderFailure) {
            throw failure
        } catch (_: IOException) {
            scope.check()
            if (timedOut.get()) throw timeout()
            throw incompatible()
        } catch (_: JSONException) {
            throw incompatible()
        } finally {
            detach?.invoke()
            deadline.cancel(false)
            if (process.isAlive) process.destroyForcibly()
        }
    }

    private fun install(): File = synchronized(installLock) {
        val script = File(app.noBackupFilesDir, "orbit_blender_discovery.py")
        val atom = AtomicFile(script)
        val output = atom.startWrite()
        try {
            app.assets.open(script.name).use { input -> input.copyTo(output) }
            atom.finishWrite(output)
        } catch (failure: Throwable) {
            atom.failWrite(output)
            throw failure
        }
        script
    }

    private fun timeout() = ProviderFailure("Blender discovery timed out.", problem = ProviderProblem.TIMEOUT)
    private fun incompatible() = ProviderFailure("Blender’s catalogue returned unusable movie metadata.",
        problem = ProviderProblem.INCOMPATIBLE)

    private companion object {
        const val label = "Blender Open Movies"
        const val maxOutput = 16_384
        val hashPattern = Regex("[0-9a-f]{40}")
        val installLock = Any()
    }
}
