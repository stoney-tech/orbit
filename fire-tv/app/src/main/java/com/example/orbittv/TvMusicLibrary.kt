package com.example.orbittv

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import javax.net.ssl.SSLException

private const val tvMusicScheme = "orbit-music"
private const val maxCataloguePages = 80
private const val maxPageTracks = 100
private const val maxCatalogueBytes = 8 * 1024 * 1024

internal fun isTvMusicUri(value: String) = value.startsWith("$tvMusicScheme://")
internal fun tvMusicServerKey(computer: MusicComputer) = mediaKey("tv-music:${computer.pin}")

internal data class TvMusicCatalogue(
    val revision: String,
    val complete: Boolean,
    val tracks: Map<String, ComputerTrack>,
) {
    fun entries(server: String) = tracks.values.map { track ->
        val uri = Uri.Builder().scheme(tvMusicScheme).authority(server).appendPath(track.id).build()
        MediaEntry(uri.toString(), track.title, true, track.artist, track.album, originalName = track.name)
    }
}

internal object TvMusicCache {
    private var active: Pair<String, TvMusicCatalogue>? = null

    fun track(context: Context, computer: MusicComputer, uri: Uri): ComputerTrack? {
        val server = tvMusicServerKey(computer)
        val id = uri.pathSegments.singleOrNull()?.takeIf(musicTrackId::matches) ?: return null
        if (uri.scheme != tvMusicScheme || uri.authority != server || uri.query != null || uri.fragment != null) return null
        return read(context, server)?.tracks?.get(id)
    }

    @Synchronized
    fun read(context: Context, server: String): TvMusicCatalogue? {
        val file = file(context, server)
        val key = file.baseFile.absolutePath
        active?.let { (savedKey, catalogue) -> if (savedKey == key) return catalogue }
        val cached = runCatching {
            val json = file.openRead().use { stream ->
                val bytes = stream.readUpTo(maxCatalogueBytes + 1)
                if (bytes.size > maxCatalogueBytes) return null
                JSONObject(String(bytes, StandardCharsets.UTF_8))
            }
            val items = json.getJSONArray("tracks")
            if (items.length() > maxCataloguePages * maxPageTracks) return null
            val tracks = (0 until items.length()).mapNotNull { ComputerTrack.read(items.getJSONObject(it)) }
                .associateBy(ComputerTrack::id)
            TvMusicCatalogue(json.getString("revision"), json.getBoolean("complete"), tracks)
        }.getOrNull() ?: return null
        active = key to cached
        return cached
    }

    @Synchronized
    fun update(context: Context, server: String, catalogue: TvMusicCatalogue, save: Boolean) {
        val file = file(context, server)
        active = file.baseFile.absolutePath to catalogue
        if (!save) return
        val rows = JSONArray()
        catalogue.tracks.values.forEach { track ->
            rows.put(JSONObject().put("id", track.id).put("title", track.title)
                .put("artist", track.artist).put("album", track.album).put("name", track.name)
                .put("size", track.bytes).put("version", track.version))
        }
        val bytes = JSONObject().put("revision", catalogue.revision).put("complete", catalogue.complete)
            .put("tracks", rows).toString().toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > maxCatalogueBytes) return
        runCatching {
            val stream = file.startWrite()
            try {
                stream.write(bytes)
                file.finishWrite(stream)
            } catch (failure: Exception) {
                file.failWrite(stream)
                throw failure
            }
            file.baseFile.parentFile?.listFiles { candidate -> candidate.extension == "json" && candidate != file.baseFile }
                ?.sortedByDescending(File::lastModified)?.drop(1)?.forEach { AtomicFile(it).delete() }
        }
    }

    private fun file(context: Context, server: String): AtomicFile =
        AtomicFile(File(context.noBackupFilesDir, "tv-music/$server.json"))
}

internal data class TvMusicState(
    val paired: Boolean = false,
    val loading: Boolean = false,
    val status: String = "Pair Orbit on your computer to browse its music library.",
    val entries: List<MediaEntry> = emptyList(),
    val hasCatalogue: Boolean = false,
    val offline: Boolean = false,
)

internal class TvMusicLibrary(
    private val context: Context,
    private val openScope: () -> RequestScope = { RequestScope() },
    private val onChanged: () -> Unit,
) {
    private val preferences = context.getSharedPreferences("orbit_tv_music", Context.MODE_PRIVATE)
    private val credentials = ProviderCredentials(context)
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private var foreground = false
    private var networkRegistered = false
    private var current: RequestScope? = null
    private var consecutiveFailures = 0
    private val retry = Runnable { load(checkServer = true) }
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            main.post {
                if (foreground && current == null && consecutiveFailures > 0) refresh()
            }
        }
    }

    var state: TvMusicState = if (preferences.getBoolean("has-paired-server", false)) {
        TvMusicState(paired = true, loading = true, status = "Loading the local music library…")
    } else TvMusicState()
        private set

    val primarySelected get() = preferences.getBoolean("server-primary", true)

    fun start() {
        if (foreground) return
        foreground = true
        networkRegistered = runCatching { connectivity.registerDefaultNetworkCallback(network) }.isSuccess
        load(checkServer = primarySelected)
    }

    fun refresh() {
        if (!foreground) return
        main.removeCallbacks(retry)
        consecutiveFailures = 0
        current?.cancel()
        load(checkServer = true)
    }

    fun selectPrimary(selected: Boolean) {
        if (selected == primarySelected) return
        preferences.edit().putBoolean("server-primary", selected).apply()
        onChanged()
        if (selected) refresh()
        else if (foreground) {
            main.removeCallbacks(retry)
            consecutiveFailures = 0
            current?.cancel()
            load(checkServer = false)
        }
    }

    fun stop() {
        foreground = false
        main.removeCallbacks(retry)
        current?.cancel()
        current = null
        if (networkRegistered) {
            connectivity.unregisterNetworkCallback(network)
            networkRegistered = false
        }
    }

    fun close() {
        stop()
        worker.shutdownNow()
    }

    private fun load(checkServer: Boolean) {
        if (!foreground) return
        val scope = openScope()
        current = scope
        worker.execute {
            var paired = false
            var lastCatalogue: TvMusicCatalogue? = null
            var server = ""
            try {
                scope.check()
                val computer = credentials.musicComputer()
                val loaded = if (computer == null) {
                    TvMusicState()
                } else {
                    paired = true
                    server = tvMusicServerKey(computer)
                    lastCatalogue = TvMusicCache.read(context, server)
                    val cached = lastCatalogue
                    if (!checkServer) {
                        val message = "Local server paired · Device library selected."
                        cached?.let { display(server, it, message) } ?: TvMusicState(paired = true, status = message)
                    } else {
                        val message = "Checking the local music server…"
                        deliver(scope, cached?.let { display(server, it, message, true) }
                            ?: TvMusicState(paired = true, loading = true, status = message))
                        val client = MusicSyncClient(computer, scope)
                        val revision = client.changes("", waiting = false)
                        val catalogue = if (cached?.complete == true && cached.revision == revision) cached
                        else {
                            var firstPage = true
                            scope.limitSearch(30_000) {
                                readTvMusicCatalogue(client, revision, scope) { partial ->
                                    if (cached?.complete != true && partial.tracks.size > (cached?.tracks?.size ?: 0)) {
                                        TvMusicCache.update(context, server, partial, save = firstPage)
                                        firstPage = false
                                        lastCatalogue = partial
                                        deliver(scope, display(server, partial, "Loading more tracks…", true))
                                    }
                                }
                            }.also { value ->
                                scope.check()
                                TvMusicCache.update(context, server, value, save = true)
                            }
                        }
                        display(server, catalogue, when {
                            !catalogue.complete -> "Showing the first ${catalogue.tracks.size} tracks from this server."
                            catalogue.tracks.isEmpty() -> "The local music server has no available tracks."
                            else -> "Local music server · ${catalogue.tracks.size} tracks."
                        })
                    }
                }
                finish(scope, loaded)
            } catch (error: Exception) {
                val rePair = error is SSLException || error is ProviderFailure &&
                    error.message.orEmpty().startsWith("Pair this tablet")
                val previous = lastCatalogue
                val message = when {
                    rePair -> "Pair the local music server again in Connections."
                    !paired -> "Open Connections to check the local music server pairing."
                    previous?.tracks?.isNotEmpty() == true -> "Server unavailable · Showing ${previous.tracks.size} cached tracks."
                    else -> "The local music server is unavailable."
                }
                val cached = previous?.let { display(server, it, message) }
                    ?: TvMusicState(paired = paired, status = message)
                finish(scope, cached.copy(offline = paired), retryable = paired && !rePair)
            }
        }
    }

    private fun display(server: String, catalogue: TvMusicCatalogue, status: String, loading: Boolean = false) =
        TvMusicState(true, loading, status, catalogue.entries(server), true)

    private fun deliver(scope: RequestScope, result: TvMusicState) = main.post {
        if (current === scope) publish(result)
    }

    private fun finish(scope: RequestScope, result: TvMusicState, retryable: Boolean = false) = main.post {
        if (current !== scope) return@post
        current = null
        if (preferences.getBoolean("has-paired-server", false) != result.paired) {
            preferences.edit().putBoolean("has-paired-server", result.paired).apply()
        }
        publish(result)
        if (retryable && foreground && primarySelected) {
            consecutiveFailures += 1
            val delay = listOf(3_000L, 10_000L, 30_000L).getOrNull(consecutiveFailures - 1)
            if (delay != null) main.postDelayed(retry, delay)
        } else consecutiveFailures = 0
    }

    private fun publish(result: TvMusicState) {
        val stable = if (result.entries == state.entries) result.copy(entries = state.entries) else result
        if (stable != state) {
            state = stable
            onChanged()
        }
    }
}

internal fun readTvMusicCatalogue(
    client: MusicSyncClient,
    revision: String,
    scope: RequestScope,
    onProgress: (TvMusicCatalogue) -> Unit,
): TvMusicCatalogue {
    val tracks = linkedMapOf<String, ComputerTrack>()
    var after = ""
    repeat(maxCataloguePages) {
        scope.check()
        val block = client.list(after, revision)
        val items = block.optJSONArray("items") ?: throw ProviderFailure("The computer returned an unreadable music library.")
        if (items.length() > maxPageTracks) throw ProviderFailure("The computer returned too many tracks in one page.")
        for (index in 0 until items.length()) {
            val track = items.optJSONObject(index)?.let(ComputerTrack::read) ?: continue
            tracks[track.id] = track
        }
        val next = block.optString("next").takeUnless { it.isBlank() || it == "null" }
        scope.check()
        if (next == null) return TvMusicCatalogue(revision, true, tracks)
        if (next <= after || !musicTrackId.matches(next)) throw ProviderFailure("The computer returned an invalid music page.")
        after = next
        onProgress(TvMusicCatalogue(revision, false, tracks.toMap()))
    }
    return TvMusicCatalogue(revision, false, tracks)
}
