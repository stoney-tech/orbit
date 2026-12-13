package com.example.orbittv

import android.content.Context
import android.os.Build
import android.util.AtomicFile
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Resolves the 0.18.1 Android wrapper layout. Android installs the native executables. */
internal class AndroidYoutubeRuntime(context: Context) {
    private val app = context.applicationContext
    private val native = File(app.applicationInfo.nativeLibraryDir)
    private val base = File(app.noBackupFilesDir, YoutubeDL.baseName)
    private val pythonHome = File(base, "packages/python/usr")
    private val mediaLibraries = File(base, "packages/ffmpeg/usr/lib")
    private val executable = File(File(base, YoutubeDL.ytdlpDirName), YoutubeDL.ytdlpBin)
    private val python = File(native, "libpython.so")
    private val quickJs = File(native, "libqjs.so")
    private val ffmpeg = File(native, "libffmpeg.so")
    private val ffprobe = File(native, "libffprobe.so")
    private val certificates = File(pythonHome, "etc/tls/cert.pem")
    private val runtimeTemp = File(app.cacheDir, "orbit-ytdlp")

    val abi: String = when (native.name) {
        "arm64" -> "arm64-v8a"
        "arm" -> "armeabi-v7a"
        "x86", "x86_64" -> native.name
        else -> Build.SUPPORTED_ABIS.firstOrNull() ?: "Unknown"
    }

    fun prepare(mediaTools: Boolean = false): Unit = synchronized(initialization) {
        if (!pythonReady) {
            checkExecutable(python, "Python")
            checkExecutable(quickJs, "QuickJS")
            try {
                installPayload()
                YoutubeDL.init(app)
                if (!certificates.isFile || certificates.length() == 0L) {
                    throw ProviderFailure("The packaged HTTPS certificate bundle is unavailable.")
                }
                pythonReady = true
            } catch (failure: ProviderFailure) {
                throw failure
            } catch (_: Exception) {
                throw ProviderFailure("Android could not unpack the bundled Python runtime. Check free storage and reinstall Orbit if needed.")
            }
        }
        if (mediaTools && !mediaReady) {
            checkExecutable(ffmpeg, "FFmpeg")
            checkExecutable(ffprobe, "FFprobe")
            try {
                FFmpeg.init(app)
                mediaReady = true
            } catch (_: Exception) {
                throw ProviderFailure("Android could not unpack the bundled FFmpeg tools. Check free storage and reinstall Orbit if needed.")
            }
        }
    }

    fun pythonVersion(): String = version(python, "Python", "--version")

    fun checkQuickJs(): Boolean =
        run(quickJs, "QuickJS", "-e", "console.log('orbit-runtime-ok')").trim() == "orbit-runtime-ok"

    fun ffmpegVersion(): String = version(ffmpeg, "FFmpeg", "-version")

    fun ffprobeVersion(): String = version(ffprobe, "FFprobe", "-version")

    fun inspect(file: File, music: Boolean): Long {
        val media = try {
            JSONObject(run(ffprobe, "FFprobe", "-v", "error", "-show_entries",
                "stream=codec_type,duration:format=duration", "-of", "json", file.absolutePath))
        } catch (failure: ProviderFailure) {
            throw ProviderFailure("FFprobe could not verify the downloaded media.")
        } catch (_: org.json.JSONException) {
            throw ProviderFailure("FFprobe returned invalid media information.")
        }
        val required = if (music) "audio" else "video"
        val tracks = media.optJSONArray("streams")
        val formatDuration = media.optJSONObject("format")?.optDouble("duration") ?: Double.NaN
        for (index in 0 until (tracks?.length() ?: 0)) {
            val stream = tracks?.optJSONObject(index) ?: continue
            if (stream.optString("codec_type") != required) continue
            val duration = formatDuration.takeIf { it.isFinite() && it > 0 } ?: stream.optDouble("duration")
            if (duration.isFinite() && duration > 0) return (duration * 1000).toLong()
        }
        throw ProviderFailure("The downloaded file does not contain playable $required.")
    }

    private fun installPayload() {
        if (executable.isFile && digest(executable) == ytDlpSha256) return
        val folder = executable.parentFile!!
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("Cannot create runtime directory")
        val atom = AtomicFile(executable)
        val checksum = MessageDigest.getInstance("SHA-256")
        val output = atom.startWrite()
        try {
            app.resources.openRawResource(R.raw.orbit_ytdlp).use { source ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = source.read(buffer)
                    if (read < 0) break
                    checksum.update(buffer, 0, read)
                    output.write(buffer, 0, read)
                }
            }
            if (checksum.digest().hex() != ytDlpSha256) {
                throw ProviderFailure("The packaged yt-dlp runtime did not pass verification. Reinstall Orbit.")
            }
            atom.finishWrite(output)
        } catch (failure: Exception) {
            atom.failWrite(output)
            throw failure
        }
    }

    private fun digest(file: File): String {
        val checksum = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                checksum.update(buffer, 0, read)
            }
        }
        return checksum.digest().hex()
    }

    private fun checkExecutable(file: File, label: String) {
        if (!file.isFile || !file.canExecute()) throw ProviderFailure("The $label executable is unavailable for Android $abi.")
    }

    private fun version(file: File, label: String, flag: String): String {
        val first = run(file, label, flag).lineSequence().firstOrNull().orEmpty()
        return versionNumber.find(first)?.value ?: throw ProviderFailure("$label returned an unrecognized version.")
    }

    fun pythonProcess(vararg args: String): ProcessBuilder {
        prepare()
        return processBuilder(python, args)
    }

    private fun processBuilder(file: File, args: Array<out String>): ProcessBuilder {
        if (!runtimeTemp.isDirectory && !runtimeTemp.mkdirs() && !runtimeTemp.isDirectory) {
            throw ProviderFailure("Android could not open storage for the yt-dlp runtime.")
        }
        return ProcessBuilder(listOf(file.absolutePath) + args).directory(runtimeTemp).apply {
            environment().apply {
                this["LD_LIBRARY_PATH"] = "${File(pythonHome, "lib")}:${mediaLibraries.absolutePath}"
                this["PYTHONHOME"] = pythonHome.absolutePath
                this["SSL_CERT_FILE"] = certificates.absolutePath
                this["TMPDIR"] = runtimeTemp.absolutePath
            }
        }
    }

    private fun run(file: File, label: String, vararg args: String): String {
        checkExecutable(file, label)
        val builder = processBuilder(file, args)
        val output = File.createTempFile("tool-", ".out", runtimeTemp)
        var process: Process? = null
        try {
            builder.redirectErrorStream(true).redirectOutput(output)
            process = builder.start()
            if (!process.waitFor(10, TimeUnit.SECONDS)) throw ProviderFailure("$label timed out on this device.")
            if (process.exitValue() != 0 || output.length() > 128 * 1024) {
                throw ProviderFailure("$label did not complete on this device.")
            }
            return output.readText()
        } catch (_: IOException) {
            throw ProviderFailure("Android could not execute $label for $abi.")
        } finally {
            if (process?.isAlive == true) process.destroyForcibly()
            output.delete()
        }
    }

    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

    companion object {
        // Official yt-dlp release archive. Android runs it through the installed Python executable.
        const val ytDlpVersion = "2026.11.23"
        private const val ytDlpSha256 = "e8665ed64d6b9172773e812f891fb707a0cb1ee8d9ef4fc1acb00cabee4c5256"
        private val versionNumber = Regex("[0-9]+(?:\\.[0-9]+)+[a-z0-9.-]*", RegexOption.IGNORE_CASE)
        private val initialization = Any()
        private var pythonReady = false
        private var mediaReady = false
    }
}
