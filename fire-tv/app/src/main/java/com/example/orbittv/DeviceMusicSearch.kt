package com.example.orbittv

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLException
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.nio.file.Files
import org.json.JSONObject

internal data class OnlineSong(
    val id: String, val title: String, val artist: String, val album: String = "",
    val seconds: Int = 0, val heights: List<Int> = emptyList(),
)

internal data class YoutubePreview(val title: String, val entries: List<OnlineSong>)

internal enum class YoutubeDownloadStage(val label: String) {
    PREPARING("Preparing runtime"), EXTRACTING("Extracting media"), DOWNLOADING("Downloading"),
    PROCESSING("Processing media"), IMPORTING("Importing to Orbit");
}

internal data class YoutubeProgress(val stage: YoutubeDownloadStage, val done: Long = 0, val total: Long = 0, val speed: Long = 0)

internal data class YoutubeRuntimeReport(
    val abi: String, val ytDlp: String, val python: String, val quickJs: Boolean,
    val ffmpeg: String, val ffprobe: String, val storage: Boolean, val network: Boolean, val lastResult: String,
) {
    val ready = ytDlp.isNotEmpty() && python.isNotEmpty() && quickJs && ffmpeg.isNotEmpty() && ffprobe.isNotEmpty()

    fun summary(): String = listOf(
        if (ready) "Ready on this device · $abi" else "Some runtime checks failed · $abi",
        "yt-dlp ${ytDlp.ifEmpty { "unavailable" }} · Python ${python.ifEmpty { "unavailable" }}",
        "FFmpeg ${ffmpeg.ifEmpty { "unavailable" }} · FFprobe ${ffprobe.ifEmpty { "unavailable" }}",
        "QuickJS ${if (quickJs) "passed" else "unavailable"} · Storage ${if (storage) "ready" else "low"}",
        if (network) "Internet connected" else "No validated internet connection",
        lastResult,
    ).filter(String::isNotBlank).joinToString("\n")
}

internal class DeviceMusicSearch(private val context: Context) {
    private val preferences = OrbitLibrary(context).preferences
    private val credentials = ProviderCredentials(context)
    private val runtime = AndroidYoutubeRuntime(context)

    fun versions(): Pair<String, Boolean> {
        val report = runtimeReport()
        return report.ytDlp to report.ready
    }

    fun runtimeReport(): YoutubeRuntimeReport {
        initialize()
        val version = run(YoutubeDLRequest(emptyList<String>()).addOption("--version"),
            "orbit-runtime-${java.util.UUID.randomUUID()}", allowAuthentication = false).trim()
        if (version != AndroidYoutubeRuntime.ytDlpVersion) throw ProviderFailure("The installed yt-dlp version does not match Orbit's verified runtime.")
        val python = probe(runtime::pythonVersion).orEmpty()
        val js = probe(runtime::checkQuickJs) == true
        val media = probe { runtime.prepare(mediaTools = true) } != null
        val ffmpeg = if (media) probe(runtime::ffmpegVersion).orEmpty() else ""
        val ffprobe = if (media) probe(runtime::ffprobeVersion).orEmpty() else ""
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val network = manager.getNetworkCapabilities(manager.activeNetwork)
            ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        val storage = context.noBackupFilesDir.usableSpace >= minimumFreeSpace
        return YoutubeRuntimeReport(runtime.abi, version, python, js, ffmpeg, ffprobe, storage, network,
            preferences.getString(lastResultKey, "").orEmpty())
    }

    private fun <T> probe(action: () -> T): T? = try { action() } catch (_: ProviderFailure) { null }

    fun publicVideoStream(id: String): String {
        require(youtubeVideoId.matches(id))
        val request = request(youtubeWatch(id)).addOption("--no-playlist").addOption("--dump-single-json")
            .addOption("-f", "best[ext=mp4][protocol=https]/best[ext=webm][protocol=https]")
        val data = JSONObject(run(request, "stream-$id", allowAuthentication = false))
        val headers = data.optJSONObject("http_headers")
        if (headers != null && headers.keys().asSequence().any { it.equals("cookie", true) || it.equals("authorization", true) }) {
            throw ProviderFailure("Orbit cannot forward account credentials to this stream.")
        }
        val url = data.optString("url")
        val endpoint = runCatching { java.net.URI(url) }.getOrNull()
        if (endpoint?.scheme != "https" || endpoint.rawUserInfo != null || endpoint.port !in listOf(-1, 443) ||
            endpoint.host?.endsWith(".googlevideo.com") != true || data.optBoolean("has_drm")) {
            throw ProviderFailure("YouTube did not return a compatible public stream.")
        }
        return url
    }

    fun search(query: String, processId: String): List<OnlineSong> = preview(query, processId).entries

    fun preview(query: String, processId: String): YoutubePreview {
        val target = youtubeTarget(query) ?: throw ProviderFailure("Enter a YouTube URL, playlist, or search query.")
        val options = request(target).addOption("--skip-download").addOption("--dump-single-json")
        if (target.startsWith("ytsearch") || "/playlist?" in target) options.addOption("--flat-playlist").addOption("--playlist-end", 60)
        else options.addOption("--no-playlist")
        val data = JSONObject(run(options, processId))
        val results = data.optJSONArray("entries")
        val rows = if (results == null) listOf(data) else (0 until minOf(60, results.length())).mapNotNull(results::optJSONObject)
        val entries = rows.mapNotNull { row ->
            val id = row.optString("id").takeIf(youtubeVideoId::matches) ?: return@mapNotNull null
            val title = label(row.optString("title")).takeIf(String::isNotBlank) ?: return@mapNotNull null
            val formats = row.optJSONArray("formats")
            val heights = if (formats == null) emptyList() else (0 until formats.length()).mapNotNull { index ->
                val format = formats.optJSONObject(index) ?: return@mapNotNull null
                format.optInt("height").takeIf { it.toString() in youtubeVideoHeights && format.optString("vcodec") != "none"
                    && !format.optBoolean("has_drm") }
            }.distinct().sorted()
            OnlineSong(id, title, label(row.optString("artist").ifBlank { row.optString("uploader").ifBlank { row.optString("channel") } }),
                label(row.optString("album")), row.optInt("duration").coerceAtLeast(0), heights)
        }.distinctBy(OnlineSong::id)
        recordExecution(if (entries.isEmpty()) "Last request found no matching media." else "Last request completed media extraction.")
        return YoutubePreview(label(data.optString("title")), entries)
    }

    fun download(ref: YoutubeDownloadRef, format: String, quality: String, directory: File, processId: String,
                 progress: (YoutubeProgress) -> Unit): File =
        downloadTarget(ref, format, quality, directory, processId, youtubeWatch(ref.id), true, progress)

    internal fun downloadLoopbackFixture(ref: YoutubeDownloadRef, format: String, directory: File, target: java.net.URI,
                                         processId: String = "orbit-ytdlp-fixture-${ref.music}",
                                         progress: (YoutubeProgress) -> Unit = {}): File {
        require(target.scheme == "http" && target.host == "127.0.0.1" && target.port > 0 && target.rawUserInfo == null)
        return downloadTarget(ref, format, if (ref.music) "320" else "best", directory,
            processId, target.toString(), false, progress)
    }

    private fun downloadTarget(ref: YoutubeDownloadRef, format: String, quality: String, directory: File, processId: String,
                               target: String, authenticated: Boolean, progress: (YoutubeProgress) -> Unit): File {
        require(youtubeVideoId.matches(ref.id))
        if (!directory.isDirectory || directory.usableSpace < minimumFreeSpace) {
            throw ProviderFailure("Free storage to continue this download.")
        }
        initialize(mediaTools = true)
        val options = request(target).addOption("--no-playlist").addOption("--no-overwrites")
            .addOption("--embed-metadata").addOption("--max-filesize", "2G")
            .addOption("--newline").addOption("--progress").addOption("--progress-delta", "0.7")
            .addOption("--progress-template", "download:orbit-download:%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s")
            .addOption("--progress-template", "postprocess:orbit-processing")
            .addOption("-o", "${directory.absolutePath}/media.%(ext)s")
        if (ref.music) {
            require(format in youtubeAudioFormats)
            options.addOption("-f", if (format == "original") "bestaudio[ext=m4a]/bestaudio[ext=webm]" else "bestaudio/best")
            if (format != "original") {
                options.addOption("--extract-audio").addOption("--audio-format", format)
                if (format == "mp3") options.addOption("--audio-quality", if (quality in listOf("128", "192", "256", "320")) "${quality}K" else "320K")
            }
        } else {
            require(quality in youtubeVideoHeights)
            val height = if (quality == "best") "" else "[height=$quality]"
            val container = if (format == "mp4") "[ext=mp4]" else ""
            val audio = if (format == "mp4") "bestaudio[ext=m4a]" else "bestaudio"
            options.addOption("-f", "bestvideo${height}${container}+$audio/best${height}${container}")
            if (format == "mp4" || format == "mkv") {
                options.addOption("--merge-output-format", format).addOption("--remux-video", format)
            }
        }
        if (format in listOf("mp3", "m4a", "mp4", "flac", "mkv")) options.addOption("--embed-thumbnail")
        progress(YoutubeProgress(YoutubeDownloadStage.EXTRACTING))
        run(options, processId, allowAuthentication = authenticated) { _, _, line ->
            if (line.startsWith("orbit-download:")) {
                val fields = line.removePrefix("orbit-download:").split('|')
                val current = fields.getOrNull(0)?.toLongOrNull() ?: 0
                val total = fields.getOrNull(1)?.toLongOrNull() ?: 0
                val speed = fields.getOrNull(2)?.toDoubleOrNull()?.toLong() ?: 0
                progress(YoutubeProgress(YoutubeDownloadStage.DOWNLOADING, current, total, speed))
            } else if (line == "orbit-processing") {
                progress(YoutubeProgress(YoutubeDownloadStage.PROCESSING))
            }
        }
        val result = directory.listFiles()?.singleOrNull {
            it.isFile && it.nameWithoutExtension == "media" && it.extension in
                listOf("mp3", "m4a", "flac", "wav", "mp4", "mkv", "webm", "opus", "ogg") && it.length() > 0
        } ?: throw ProviderFailure("yt-dlp did not create a complete media file.")
        progress(YoutubeProgress(YoutubeDownloadStage.PROCESSING))
        runtime.inspect(result, ref.music)
        return result
    }

    private fun request(value: String) = YoutubeDLRequest(value).addOption("--ignore-config")
        .addOption("--no-remote-components").addOption("--no-plugin-dirs")
        .addOption("--socket-timeout", 10).addOption("--retries", 0).addOption("--extractor-retries", 0)

    private fun label(value: String) = value.take(240)
        .filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }.trim()

    private fun initialize(mediaTools: Boolean = false) {
        if (!preferences.getBoolean("youtube-enabled", true)) throw ProviderFailure("Enable yt-dlp in Settings → Providers.")
        runtime.prepare(mediaTools)
    }

    private fun recordExecution(summary: String) {
        if (preferences.getString(lastResultKey, "") != summary) preferences.edit().putString(lastResultKey, summary).apply()
    }

    private fun run(request: YoutubeDLRequest, processId: String,
                    allowAuthentication: Boolean = true, callback: ((Float, Long, String) -> Unit)? = null): String {
        initialize()
        val options = request
        fun execute() = YoutubeDL.execute(options, processId = processId, redirectErrorStream = false, callback = callback).out
        try {
            if (Thread.currentThread().isInterrupted) throw InterruptedException()
            return try {
                execute()
            } catch (failure: YoutubeDLException) {
                val explanation = failure.message.orEmpty()
                if (!allowAuthentication || !youtubeNeedsLogin(explanation) || !preferences.getBoolean("youtube-auth", false)) throw youtubeFailure(explanation)
                val cookies = credentials.youtubeCookies() ?: throw ProviderFailure("Import your own YouTube cookies in Connections.")
                val scratch = Files.createTempDirectory(context.noBackupFilesDir.toPath(), "yt-auth-").toFile()
                try {
                    val file = File(scratch, "cookies.txt")
                    file.writeText(cookies)
                    file.setReadable(false, false)
                    file.setWritable(false, false)
                    file.setReadable(true, true)
                    file.setWritable(true, true)
                    options.addOption("--cookies", file.absolutePath)
                    try {
                        execute().also { preferences.edit().putLong("youtube-auth-last", System.currentTimeMillis()).apply() }
                    } catch (retry: YoutubeDLException) {
                        throw youtubeFailure(retry.message.orEmpty(), true)
                    }
                } finally {
                    scratch.deleteRecursively()
                }
            }
        } catch (failure: ProviderFailure) {
            recordExecution("Last request failed. ${failure.message.orEmpty()}")
            throw failure
        } catch (failure: InterruptedException) {
            YoutubeDL.destroyProcessById(processId)
            throw failure
        } catch (_: YoutubeDL.CanceledException) {
            throw java.util.concurrent.CancellationException()
        }
    }

    companion object {
        private const val minimumFreeSpace = 64L * 1024 * 1024
        const val lastResultKey = "youtube-runtime-last-result"

        fun cancel(processId: String) = YoutubeDL.destroyProcessById(processId)

        // Existing private downloads from Orbit 1.9.4 remain playable.
        fun file(context: Context, id: String): File? = id.takeIf(youtubeVideoId::matches)?.let {
            listOf("m4a", "webm").map { ext -> File(context.noBackupFilesDir, "youtube-audio/$id.$ext") }
                .firstOrNull { candidate -> candidate.isFile && candidate.length() > 0 }
        }
    }
}
