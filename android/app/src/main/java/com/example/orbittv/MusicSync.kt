package com.example.orbittv

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

internal class MusicSync(private val context: Context) {
    val preferences = context.getSharedPreferences("orbit_music_sync", Context.MODE_PRIVATE)
    private val downloaded = context.getSharedPreferences("orbit_music_sync_files", Context.MODE_PRIVATE)
    private val credentials = ProviderCredentials(context)
    private val library = OrbitLibrary(context)
    val computer get() = credentials.musicComputer()
    val automatic get() = preferences.getBoolean("automatic", false) || automaticSave
    val automaticSave get() = preferences.getBoolean("save", false)

    fun setAutomatic(value: Boolean) {
        preferences.edit().putBoolean("automatic", value).remove("revision").apply {
            if (!value) putBoolean("save", false)
        }.apply()
    }

    fun setAutomaticSave(value: Boolean) {
        val checksEnabled = automatic
        preferences.edit().putBoolean("automatic", value || checksEnabled).putBoolean("save", value)
            .remove("revision").apply()
    }

    fun pair(input: String, scope: RequestScope) {
        val pairing = MusicPairing.parse(input)
        val device = "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}".trim().take(100)
        val token = MusicSyncClient(pairing.computer, scope).pair(pairing.code, device)
        scope.check()
        credentials.saveMusicComputer(pairing.computer.copy(token = token))
        preferences.edit().remove("revision").remove("checked").putString("status", "Paired with your computer.").apply()
    }

    fun disconnect() {
        credentials.forgetMusicComputer()
        preferences.edit().remove("revision").remove("checked").remove("status").putBoolean("automatic", false)
            .putBoolean("save", false).apply()
        schedule()
    }

    fun status(): String = preferences.getString("status", "Waiting for the first check.").orEmpty()

    fun problem(error: Throwable) {
        val message = when (error) {
            is MusicCatalogueChanged -> error.message.orEmpty()
            is ProviderFailure -> error.message ?: "Music Sync could not complete the check."
            is javax.net.ssl.SSLException -> "Could not verify the computer. Check the pairing details."
            else -> "Could not reach the computer. Check that both devices are on the same network."
        }
        preferences.edit().putString("status", message).apply()
    }

    fun refresh(scope: RequestScope, save: Boolean): Boolean {
        scope.check()
        while (!gate.tryLock(250, TimeUnit.MILLISECONDS)) scope.check()
        var written = 0
        try {
            scope.check()
            val paired = computer ?: throw ProviderFailure("Pair this tablet with your computer first.")
            val client = MusicSyncClient(paired, scope)
            report(if (save) "Checking for tracks to save…" else "Checking your computer for new tracks…")
            var progressTime = 0L
            repeat(4) { attempt ->
                try {
                    transferLibrary(scope, save, paired, client, totalSaved = { written }) {
                        written++
                        val now = android.os.SystemClock.elapsedRealtime()
                        if (now - progressTime >= 350) {
                            report("Saved $written tracks so far · Syncing…")
                            progressTime = now
                        }
                    }
                    return written > 0
                } catch (changed: MusicCatalogueChanged) {
                    scope.check()
                    if (attempt == 3) throw changed
                    report("The desktop library changed. Resuming the check…")
                    Thread.sleep(250L * (attempt + 1))
                }
            }
            error("Music Sync retry loop did not return.")
        } finally {
            gate.unlock()
        }
    }

    private fun report(message: String) = preferences.edit().putString("status", message).apply()

    private fun transferLibrary(
        scope: RequestScope, save: Boolean, paired: MusicComputer, client: MusicSyncClient,
        totalSaved: () -> Int, trackSaved: () -> Unit,
    ) {
        val revision = client.changes("", waiting = false)
        val directory = File(context.noBackupFilesDir, "synced-music")
        if (save && !directory.exists() && !directory.mkdirs()) throw ProviderFailure("Orbit could not open music storage.")
        var after = ""
        var pending = 0
        var skipped = 0
        val registered = library.entries().mapTo(mutableSetOf()) { it.uri }
        val existing = downloaded.all
        for (page in 0 until 400) {
            scope.check()
            val block = client.list(after, revision)
            val tracks = block.optJSONArray("items") ?: throw ProviderFailure("The computer returned an unreadable music library.")
            val entries = mutableListOf<MediaEntry>()
            val versions = downloaded.edit()
            fun registerTracks() {
                if (entries.isEmpty()) return
                library.add(entries)
                versions.apply()
                entries.clear()
                preferences.edit().putLong("registered", android.os.SystemClock.elapsedRealtimeNanos()).apply()
            }
            try {
                for (index in 0 until tracks.length()) {
                    scope.check()
                    val track = ComputerTrack.read(tracks.optJSONObject(index) ?: continue) ?: continue
                    val id = mediaKey("${paired.pin}:${track.id}")
                    val file = File(directory, "$id.audio")
                    val uri = musicUri(context, id)
                    val verified = existing[id] == track.version && file.length() == track.bytes && file.isFile
                    if (!verified) {
                        if (!save) {
                            pending++
                            continue
                        }
                        if (directory.usableSpace - track.bytes < 64L * 1024 * 1024) {
                            throw ProviderFailure("Free some tablet storage to save more music.")
                        }
                        val part = File(directory, "$id.part")
                        try {
                            client.download(track, part)
                            scope.check()
                            Files.move(part.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                        } catch (failure: ProviderFailure) {
                            if (!failure.temporary) throw failure
                            scope.check()
                            skipped++
                            continue
                        } finally {
                            part.delete()
                        }
                        versions.putString(id, track.version)
                        trackSaved()
                    }
                    if (!verified || uri !in registered) {
                        entries += MediaEntry(uri, track.title, true, track.artist, track.album, originalName = track.name)
                        registered += uri
                    }
                    if (entries.size >= 10) registerTracks()
                }
            } finally {
                registerTracks()
            }
            val next = block.optString("next").takeUnless { it.isBlank() || it == "null" }
            if (next == null) {
                val written = totalSaved()
                val message = when {
                    written > 0 && skipped > 0 -> "Saved $written. $skipped could not be saved. Check again to retry."
                    skipped > 0 -> "$skipped tracks could not be saved. Check again to retry."
                    written > 0 -> "Saved $written new or updated tracks."
                    pending > 0 -> "$pending tracks are ready to save."
                    else -> "Your tablet is up to date."
                }
                preferences.edit().putString("status", message)
                    .putLong("checked", System.currentTimeMillis()).apply {
                        if (skipped == 0) putString("revision", revision) else remove("revision")
                    }.apply()
                return
            }
            if (next <= after || !next.matches(Regex("[a-f0-9-]{36}"))) throw ProviderFailure("The computer returned an invalid music page.")
            after = next
        }
        throw ProviderFailure("The desktop library exceeds the current Music Sync limit.")
    }

    fun watch(scope: RequestScope, update: () -> Unit) {
        while (automatic) {
            scope.check()
            try {
                val paired = computer ?: return
                val client = MusicSyncClient(paired, scope)
                val previous = preferences.getString("revision", "").orEmpty()
                val now = client.changes(previous, waiting = true)
                if (previous != now) {
                    refresh(scope, automaticSave)
                    update()
                    if (preferences.getString("revision", "").orEmpty() != now) Thread.sleep(4000)
                }
            } catch (failure: Exception) {
                scope.check()
                problem(failure)
                update()
                Thread.sleep(12_000)
            }
        }
    }

    fun schedule(reset: Boolean = false) {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (!automatic || runCatching { computer }.getOrNull() == null) {
            scheduler.cancel(jobId)
            return
        }
        if (reset) scheduler.cancel(jobId)
        if (scheduler.getPendingJob(jobId) == null) {
            scheduler.schedule(JobInfo.Builder(jobId, ComponentName(context, MusicSyncJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setPersisted(true)
                .setPeriodic(15 * 60 * 1000L)
                .build())
        }
    }

    companion object {
        private const val jobId = 5621
        private val gate = ReentrantLock()

        fun musicUri(context: Context, id: String): String = Uri.Builder().scheme("content")
            .authority(context.packageName + ".media").appendPath("music-sync").appendPath(id).build().toString()

        fun file(context: Context, id: String): File? = if (musicHash(id))
            File(context.noBackupFilesDir, "synced-music/$id.audio").takeIf { it.isFile } else null
    }
}

class MusicSyncJob : JobService() {
    private val worker = Executors.newSingleThreadExecutor()
    private var current: RequestScope? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val sync = MusicSync(applicationContext)
        if (!sync.automatic) return false
        val scope = RequestScope(params.network)
        current = scope
        worker.execute {
            val result = runCatching { sync.refresh(scope, sync.automaticSave) }
            mainExecutor.execute {
                if (current !== scope) return@execute
                current = null
                result.onFailure(sync::problem)
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        current?.cancel()
        current = null
        return true
    }

    override fun onDestroy() {
        current?.cancel()
        worker.shutdownNow()
        super.onDestroy()
    }
}
