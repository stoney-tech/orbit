package com.example.orbittv

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.URI
import java.util.concurrent.CancellationException
import java.util.concurrent.Executors
import java.util.concurrent.Callable
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

internal data class OrbitDownload(
    val source: String,
    val title: String,
    val status: String,
    val done: Long = 0,
    val total: Long = 0,
    val speed: Long = 0,
    val problem: String = "",
    val destination: String = "",
    val document: String = "",
    val validator: String = "",
    val filename: String = "",
    val format: String = "",
    val quality: String = "",
    val artist: String = "",
    val album: String = "",
    val queuedOrder: Long = 0,
    val attempts: Int = 0,
    val youtubeStage: YoutubeDownloadStage? = null,
) {
    val key get() = mediaKey(source)
}

internal class OrbitDownloads(private val context: Context) {
    private val db = context.getSharedPreferences("orbit_downloads", Context.MODE_PRIVATE)
    private val settings = OrbitLibrary(context).preferences
    private val playlistQueue = context.getSharedPreferences("orbit_youtube_collections", Context.MODE_PRIVATE)
    private val files = File(context.noBackupFilesDir, "saved-media")
    private val scheduler get() = context.getSystemService(JobScheduler::class.java)

    fun all() = synchronized(lock) { db.all.keys.mapNotNull(::get).sortedBy { it.title } }

    fun get(key: String): OrbitDownload? = synchronized(lock) {
        runCatching {
            val json = JSONObject(db.getString(key, null) ?: return null)
            OrbitDownload(json.getString("source"), json.getString("title"), json.getString("state"),
                json.optLong("done"), json.optLong("total"), json.optLong("speed"), json.optString("problem"),
                json.optString("destination"), json.optString("document"), json.optString("validator"),
                json.optString("filename"), json.optString("format"), json.optString("quality"),
                json.optString("artist"), json.optString("album"), json.optLong("queuedOrder"), json.optInt("attempts"),
                YoutubeDownloadStage.entries.firstOrNull { it.name == json.optString("youtubeStage") })
        }.getOrNull()
    }

    fun save(item: OrbitDownload) = synchronized(lock) {
        val json = JSONObject().put("source", item.source).put("title", item.title).put("state", item.status)
            .put("done", item.done).put("total", item.total).put("speed", item.speed).put("problem", item.problem)
            .put("destination", item.destination).put("document", item.document).put("validator", item.validator)
            .put("filename", item.filename).put("format", item.format).put("quality", item.quality)
            .put("artist", item.artist).put("album", item.album).put("queuedOrder", item.queuedOrder).put("attempts", item.attempts)
            .put("youtubeStage", item.youtubeStage?.name)
        db.edit().putString(item.key, json.toString()).apply()
    }

    fun enqueue(entry: MediaEntry) {
        check(!BuildConfig.FIRE_TV) { "Stream saves use the TorBox account on Fire TV." }
        val current = get(entry.id)
        if (current != null && current.status in listOf("queued", "resolving", "downloading")) return
        if (savedUri(entry.id) != null) return
        val destination = if (entry.seriesKey?.endsWith(":show") != true && !episodeNumber.containsMatchIn(entry.title))
            "movie-directory" else "tv-directory"
        save((current ?: OrbitDownload(entry.uri, entry.title, "queued",
            destination = settings.getString(destination, "").orEmpty(), filename = entry.originalName))
            .copy(status = "queued", problem = "", speed = 0))
        schedule()
    }

    fun enqueueYoutube(song: OnlineSong, music: Boolean, format: String, quality: String) {
        check(!BuildConfig.FIRE_TV) { "YouTube downloads use the paired computer on Fire TV." }
        require(youtubeVideoId.matches(song.id))
        require(if (music) format in youtubeAudioFormats else format in listOf("mp4", "mkv", "original") && quality in youtubeVideoHeights)
        val source = YoutubeDownloadRef(song.id, music).toString()
        synchronized(lock) {
            val existing = get(mediaKey(source))
            if (existing?.status in listOf("queued", "resolving", "downloading") ||
                (existing != null && savedUri(existing.key) != null)) return
            val destination = settings.getString(if (music) "youtube-music-directory" else "youtube-video-directory", "").orEmpty()
            save(OrbitDownload(source, song.title, "queued", destination = destination, format = format,
                quality = quality, artist = song.artist, album = song.album,
                queuedOrder = maxOf(System.currentTimeMillis(), (all().maxOfOrNull(OrbitDownload::queuedOrder) ?: 0L) + 1)))
        }
        schedule()
    }

    fun enqueueYoutubePlaylist(name: String, songs: List<OnlineSong>, format: String, quality: String, createPlaylist: Boolean) {
        val tracks = songs.distinctBy(OnlineSong::id).take(60)
        if (tracks.isEmpty()) return
        if (createPlaylist) synchronized(lock) {
            val keys = tracks.map { mediaKey(YoutubeDownloadRef(it.id, true).toString()) }
            val id = mediaKey(name + keys.joinToString())
            val plan = JSONObject().put("name", name.trim().take(160)).put("keys", JSONArray(keys))
            playlistQueue.edit().putString(id, plan.toString()).apply()
        }
        for (song in tracks) enqueueYoutube(song, true, format, quality)
        completeYoutubePlaylists()
    }

    private fun completeYoutubePlaylists() = synchronized(lock) {
        if (playlistQueue.all.isEmpty()) return@synchronized
        val library = OrbitLibrary(context)
        for ((id, value) in playlistQueue.all) {
            val plan = runCatching { JSONObject(value as String) }.getOrNull() ?: continue
            val keys = plan.optJSONArray("keys") ?: continue
            val tracks = (0 until keys.length()).mapNotNull { key -> savedUri(keys.getString(key))?.let(::mediaKey) }
            if (tracks.size != keys.length() || tracks.isEmpty()) continue
            library.importDownloadedPlaylist(MusicPlaylist(id, plan.optString("name").ifBlank { "YouTube playlist" }, tracks))
            playlistQueue.edit().remove(id).apply()
        }
    }

    fun request(entry: OrbitDownload, status: String) {
        synchronized(lock) {
            val current = get(entry.key) ?: return
            if (current.status == "complete") return
            save(current.copy(status = status, problem = "", speed = 0, youtubeStage = null,
                attempts = if (status == "queued") 0 else current.attempts))
            if (status == "cancelled" && current.status !in listOf("resolving", "downloading")) part(entry.key).delete()
        }
        if (YoutubeDownloadRef.parse(entry.source) != null && status in listOf("paused", "cancelled")) {
            YoutubeDownloadNotifications.clear(context, entry.key)
            Thread { DeviceMusicSearch.cancel("orbit-youtube-${entry.key}") }.start()
        }
        if (status == "queued") schedule()
    }

    fun reconcile() {
        if (BuildConfig.FIRE_TV) return
        completeYoutubePlaylists()
        // A force stop cancels system jobs. Recover the persisted record on the next launch.
        if (scheduler.getPendingJob(jobId) != null) return
        synchronized(lock) {
            all().filter { it.status in listOf("downloading", "resolving") }.forEach {
                save(it.copy(status = "queued", speed = 0, youtubeStage = null))
            }
        }
        if (all().any { it.status == "queued" }) schedule()
    }

    private fun schedule() {
        if (scheduler.getPendingJob(jobId) != null) return
        val job = JobInfo.Builder(jobId, ComponentName(context, OrbitTransferJob::class.java))
            .setRequiredNetworkType(if (settings.getBoolean("downloads-wifi", true))
                JobInfo.NETWORK_TYPE_UNMETERED else JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .build()
        if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) {
            all().filter { it.status == "queued" }.forEach {
                save(it.copy(status = "failed", problem = "Android could not start the download job."))
            }
        }
    }

    fun savedFile(key: String): File? {
        if (!Regex("[0-9a-f]{64}").matches(key)) return null
        val item = get(key)?.takeIf { it.status == "complete" && it.document.isEmpty() } ?: return null
        return output(key).takeIf { it.isFile && it.length() == item.total }
    }

    fun savedUri(key: String): String? {
        val entry = get(key)?.takeIf { it.status == "complete" } ?: return null
        if (entry.document.isBlank()) return savedFile(key)?.let { OrbitMediaProvider.saved(context, key) }
        val uri = Uri.parse(entry.document)
        return runCatching {
            context.contentResolver.openAssetFileDescriptor(uri, "r")?.use {
                if (it.length < 0 || it.length == entry.total) entry.document else null
            }
        }.getOrNull()
    }

    private fun part(key: String) = File(files, "$key.part")
    private fun output(key: String) = File(files, "$key.video")

    fun transfer(item: OrbitDownload, scope: RequestScope) {
        val youtube = YoutubeDownloadRef.parse(item.source)
        if (youtube != null) {
            transferYoutube(item, youtube, scope)
            return
        }
        var job = item.copy(status = "resolving", speed = 0)
        if (!updateActive(job)) return
        val ref = TorBoxRef.parse(job.source) ?: throw ProviderFailure("This download does not have a valid TorBox file reference.")
        val provider = DirectProviders(context, scope)
        val transfer = TorBoxTransfer(provider, scope, ref)
        if (!files.isDirectory && !files.mkdirs()) throw ProviderFailure("Android could not open the download storage.")
        val pending = part(job.key)
        val recovered = output(job.key)
        // If process death followed an atomic rename, register that exact file without a second copy.
        if (job.destination.isEmpty() && recovered.isFile && job.total == transfer.size &&
            recovered.length() == transfer.size && job.validator != "" && job.validator == transfer.validator) {
            provider.checkBeforePublish(ref)
            finish(job.copy(status = "complete", done = transfer.size, speed = 0))
            return
        }
        val resume = pending.length().takeIf { it <= transfer.size && job.total == transfer.size &&
            job.validator.isNotEmpty() && job.validator == transfer.validator } ?: 0
        if (files.usableSpace < transfer.size - resume + 32 * 1024 * 1024) {
            throw ProviderFailure("There is not enough free space to save this file.")
        }
        job = job.copy(status = "downloading", total = transfer.size, done = resume,
            validator = transfer.validator.orEmpty())
        if (!updateActive(job)) return
        RandomAccessFile(pending, "rw").use { destination ->
            destination.setLength(resume)
            destination.seek(resume)
            var written = resume
            var lastBytes = written
            var lastUpdate = System.nanoTime()
            val buffer = ByteArray(256 * 1024)
            transfer.copyFrom(resume) { input ->
                while (written < transfer.size) {
                    scope.check()
                    val count = input.read(buffer, 0, minOf(buffer.size.toLong(), transfer.size - written).toInt())
                    if (count < 0) throw IOException("Incomplete transfer")
                    destination.write(buffer, 0, count)
                    written += count
                    val now = System.nanoTime()
                    if (now - lastUpdate >= 1_000_000_000L) {
                        val speed = ((written - lastBytes) * 1e9 / (now - lastUpdate)).toLong()
                        job = job.copy(done = written, speed = speed)
                        if (!updateActive(job)) throw CancellationException()
                        lastBytes = written
                        lastUpdate = now
                    }
                }
                if (input.read() != -1) throw ProviderFailure("TorBox returned more bytes than expected.")
            }
            destination.fd.sync()
        }
        if (pending.length() != transfer.size) throw IOException("Incomplete transfer")
        scope.check()
        if (!updateActive(job.copy(done = transfer.size, speed = 0))) return
        // Check before exposing any bytes to the selected directory. A slow document
        // copy gets a second check immediately before the final rename.
        provider.checkBeforePublish(ref)
        if (job.destination.isBlank()) {
            synchronized(lock) {
                if (get(job.key)?.status != "downloading") return
                if (!pending.renameTo(recovered)) throw ProviderFailure("Android could not finalize the saved video.")
                finish(job.copy(status = "complete", done = transfer.size, speed = 0))
            }
        } else publishDocument(job, pending, scope) { provider.checkBeforePublish(ref) }
    }

    internal fun transferYoutubeFixture(item: OrbitDownload, target: URI, scope: RequestScope) {
        val ref = requireNotNull(YoutubeDownloadRef.parse(item.source))
        transferYoutube(item, ref, scope, target)
    }

    private fun transferYoutube(item: OrbitDownload, ref: YoutubeDownloadRef, scope: RequestScope, fixture: URI? = null) {
        val job = item.copy(status = "resolving", speed = 0, youtubeStage = YoutubeDownloadStage.PREPARING)
        if (!updateActive(job)) return
        if (!files.isDirectory && !files.mkdirs()) throw ProviderFailure("Android could not open download storage.")
        val recovered = output(item.key)
        val record = get(item.key) ?: return
        if (record.destination.isEmpty() && recovered.isFile && record.total > 0 && recovered.length() == record.total) {
            synchronized(lock) {
                if (get(item.key)?.status == "resolving") finish(record.copy(status = "complete", done = record.total, youtubeStage = null))
            }
            return
        }
        val directory = java.nio.file.Files.createTempDirectory(files.toPath(), "youtube-${item.key.take(12)}-").toFile()
        val processId = "orbit-youtube-${item.key}"
        YoutubeDownloadNotifications.progress(context, job)
        var cancelRegistration: (() -> Unit)? = null
        try {
            cancelRegistration = scope.onCancellation { DeviceMusicSearch.cancel(processId) }
            var lastReport = 0L
            var lastStage = job.youtubeStage
            val report: (YoutubeProgress) -> Unit = { progress ->
                val now = android.os.SystemClock.elapsedRealtime()
                if (progress.stage != lastStage || now - lastReport >= 900) {
                    lastReport = now
                    lastStage = progress.stage
                    val update = job.copy(status = "downloading", done = progress.done, total = progress.total,
                        speed = progress.speed, youtubeStage = progress.stage)
                    if (updateActive(update)) YoutubeDownloadNotifications.progress(context, update)
                    else runCatching { DeviceMusicSearch.cancel(processId) }
                }
            }
            val runtime = DeviceMusicSearch(context)
            val downloaded = if (fixture == null) runtime.download(ref, job.format, job.quality, directory, processId, report)
            else runtime.downloadLoopbackFixture(ref, job.format, directory, fixture, processId, report)
            scope.check()
            val completed = job.copy(status = "downloading", youtubeStage = YoutubeDownloadStage.IMPORTING,
                filename = "${ref.id}.${downloaded.extension}",
                total = downloaded.length(), done = downloaded.length(), speed = 0)
            if (!updateActive(completed)) return
            YoutubeDownloadNotifications.progress(context, completed)
            if (completed.destination.isNotBlank()) publishDocument(completed, downloaded, scope)
            else synchronized(lock) {
                if (get(item.key)?.status != "downloading") return
                if (!downloaded.renameTo(recovered)) throw ProviderFailure("Android could not finalize the YouTube download.")
                finish(completed.copy(status = "complete", youtubeStage = null))
            }
        } finally {
            cancelRegistration?.invoke()
            YoutubeDownloadNotifications.clear(context, job.key)
            directory.deleteRecursively()
        }
    }

    private fun publishDocument(job: OrbitDownload, pending: File, scope: RequestScope, beforeRename: () -> Unit = {}) {
        val resolver = context.contentResolver
        val tree = Uri.parse(job.destination)
        val root = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val extension = job.filename.substringAfterLast('.', "").lowercase()
            .takeIf { it.matches(Regex("[a-z0-9]{2,6}")) }
        val mime = extension?.let { android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) }
            ?: "application/octet-stream"
        val temporary = DocumentsContract.createDocument(resolver, root, mime,
            "Orbit ${job.key.take(12)}.part") ?: throw ProviderFailure("The selected folder could not create a download file.")
        var registered = false
        var document = temporary
        try {
            resolver.openOutputStream(temporary, "wt")?.use { out ->
                pending.inputStream().use { input ->
                    val block = ByteArray(256 * 1024)
                    var count = input.read(block)
                    while (count != -1) {
                        scope.check()
                        if (get(job.key)?.status != "downloading") throw CancellationException()
                        out.write(block, 0, count)
                        count = input.read(block)
                    }
                }
            } ?: throw ProviderFailure("Android could not write to the selected folder.")
            beforeRename()
            val title = cleanName(job.title).take(120).ifBlank { "Orbit video" }
            synchronized(lock) {
                if (get(job.key)?.status != "downloading") return
                document = DocumentsContract.renameDocument(resolver, temporary,
                    if (extension != null) "$title.$extension" else title)
                    ?: throw ProviderFailure("The selected folder could not finalize the saved file.")
                val length = resolver.openAssetFileDescriptor(document, "r")?.use { it.length }
                if (length != null && length >= 0 && length != job.total) {
                    throw ProviderFailure("The selected folder did not save the complete file.")
                }
                finish(job.copy(status = "complete", done = job.total, speed = 0, document = document.toString(), youtubeStage = null))
                registered = true
            }
            pending.delete()
        } finally {
            if (!registered) runCatching { DocumentsContract.deleteDocument(resolver, document) }
        }
    }

    private fun finish(job: OrbitDownload) {
        // Register the stable provider reference. The player reads the saved path first.
        val youtube = YoutubeDownloadRef.parse(job.source)
        val source = if (youtube == null) job.source else job.document.ifBlank { OrbitMediaProvider.saved(context, job.key) }
        val library = OrbitLibrary(context)
        if (youtube == null || library.entries().none { it.uri == source }) {
            library.add(listOf(MediaEntry(source, job.title, youtube?.music == true, job.artist, job.album,
                originalName = job.filename)))
        }
        save(job)
        if (youtube != null) settings.edit().putString(DeviceMusicSearch.lastResultKey,
            "Last download was verified and imported into Orbit.").apply()
        if (youtube?.music == true) completeYoutubePlaylists()
    }

    fun updateActive(item: OrbitDownload): Boolean = synchronized(lock) {
        val state = get(item.key)?.status
        if (state !in listOf("queued", "resolving", "downloading")) return false
        save(item)
        true
    }

    fun transferFailed(item: OrbitDownload, status: String, message: String): Unit = synchronized(lock) {
        val current = get(item.key) ?: return
        if (updateActive(current.copy(status = status, speed = 0, problem = message, youtubeStage = null)) &&
            YoutubeDownloadRef.parse(item.source) != null) {
            settings.edit().putString(DeviceMusicSearch.lastResultKey, "Last download failed. $message").apply()
        }
    }

    fun retryYoutube(item: OrbitDownload, message: String): Boolean = synchronized(lock) {
        val current = get(item.key) ?: return false
        if (current.status !in listOf("queued", "resolving", "downloading")) return false
        val retry = current.attempts < 2
        save(current.copy(status = if (retry) "queued" else "failed", attempts = current.attempts + 1,
            speed = 0, problem = message, youtubeStage = null))
        if (!retry) settings.edit().putString(DeviceMusicSearch.lastResultKey, "Last download failed. $message").apply()
        retry
    }

    fun discardCancelled(item: OrbitDownload) {
        synchronized(lock) {
            if (get(item.key)?.status == "cancelled") part(item.key).delete()
        }
    }

    companion object {
        private val lock = Any()
        const val jobId = 527410
    }
}

class OrbitTransferJob : JobService() {
    private val worker = Executors.newSingleThreadExecutor()
    private var running: RequestScope? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (BuildConfig.FIRE_TV) return false
        val scope = RequestScope(params.network)
        running = scope
        worker.execute {
            val downloads = OrbitDownloads(this)
            val reschedule = AtomicBoolean(false)
            val preferences = OrbitLibrary(this).preferences
            val count = preferences.getInt("downloads-concurrency", 1).coerceIn(1, 3)
            val youtubeDelay = preferences.getInt("youtube-job-delay", 0).coerceIn(0, 10) * 1000L
            val nextYoutubeStart = AtomicLong()
            val transfers = Executors.newFixedThreadPool(count)
            try {
                val items = downloads.all().filter { it.status in listOf("queued", "resolving", "downloading") }
                    .sortedBy(OrbitDownload::queuedOrder)
                transfers.invokeAll(items.map { job -> Callable {
                    scope.check()
                    try {
                        if (youtubeDelay > 0 && YoutubeDownloadRef.parse(job.source) != null) {
                            val now = android.os.SystemClock.elapsedRealtime()
                            val start = nextYoutubeStart.getAndUpdate { maxOf(now, it) + youtubeDelay }
                            while (true) {
                                scope.check()
                                val remaining = start - android.os.SystemClock.elapsedRealtime()
                                if (remaining <= 0) break
                                Thread.sleep(minOf(remaining, 200))
                            }
                        }
                        downloads.transfer(job, scope)
                    } catch (failure: ProviderFailure) {
                        scope.check()
                        if (failure.temporary && YoutubeDownloadRef.parse(job.source) != null) {
                            if (downloads.retryYoutube(job, failure.message.orEmpty())) reschedule.set(true)
                        } else {
                            if (failure.temporary) reschedule.set(true)
                            downloads.transferFailed(job, if (failure.temporary) "queued" else "failed", failure.message.orEmpty())
                        }
                    } catch (_: IOException) {
                        scope.check()
                        if (YoutubeDownloadRef.parse(job.source) != null) {
                            if (downloads.retryYoutube(job, "The transfer was interrupted.")) reschedule.set(true)
                        } else {
                            downloads.transferFailed(job, "queued", "Transfer interrupted. Android will retry.")
                            reschedule.set(true)
                        }
                    } catch (_: CancellationException) {
                        scope.check()
                    } catch (_: SecurityException) {
                        downloads.transferFailed(job, "failed", "The selected download folder is no longer writable.")
                    } catch (_: IllegalArgumentException) {
                        downloads.transferFailed(job, "failed", "The selected download folder is unavailable.")
                    } finally {
                        downloads.discardCancelled(job)
                    }
                } }).forEach { result ->
                    try {
                        result.get()
                    } catch (_: java.util.concurrent.ExecutionException) {
                        // Individual jobs persist their own state. Unfinished transfers need another run.
                        reschedule.set(true)
                    }
                }
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            } finally {
                transfers.shutdownNow()
                Handler(Looper.getMainLooper()).post {
                    if (running === scope) {
                        running = null
                        jobFinished(params, reschedule.get() || downloads.all().any { it.status == "queued" })
                    }
                }
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        running = null
        return true
    }

    override fun onDestroy() {
        running?.cancel()
        running = null
        worker.shutdownNow()
        super.onDestroy()
    }
}
