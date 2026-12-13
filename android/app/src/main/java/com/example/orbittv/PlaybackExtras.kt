package com.example.orbittv

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors

/** Runs the shared optional-service code outside the player's startup and request scopes. */
internal class PlaybackExtras(context: Context) {
    private val app = context.applicationContext
    private val directory = File(app.noBackupFilesDir, "playback-extras")
    val cache = File(directory, "subtitles")

    fun run(scope: RequestScope, request: JSONObject): JSONObject {
        val process = try {
            val script = install()
            scope.check()
            AndroidYoutubeRuntime(app).pythonProcess("-B", "-S", script.absolutePath)
                .redirectError(File("/dev/null")).apply { environment().remove("PYTHONPATH") }.start()
        } catch (_: Exception) {
            scope.check()
            return JSONObject().put("status", "unavailable")
        }
        val timeout = scope.after(25_000) { process.destroyForcibly() }
        var disconnect: (() -> Unit)? = null
        return try {
            disconnect = scope.onCancellation { process.destroyForcibly() }
            val version = app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "1"
            process.outputStream.use { it.write(request.put("version", version).put("cache", cache.path).toString().toByteArray()) }
            val output = process.inputStream.use { it.readNBytes(65_537) }
            if (process.waitFor() != 0 || output.size > 65_536) JSONObject().put("status", "unavailable")
            else JSONObject(output.toString(Charsets.UTF_8))
        } catch (_: Exception) {
            scope.check()
            JSONObject().put("status", "unavailable")
        } finally {
            disconnect?.invoke()
            timeout.cancel(false)
            if (process.isAlive) process.destroyForcibly()
        }
    }

    private fun install(): File = synchronized(lock) {
        directory.mkdirs()
        if (!installed) {
            for (name in app.assets.list("").orEmpty().filter { it in sources }) {
                val file = AtomicFile(File(directory, name))
                val output = file.startWrite()
                try {
                    app.assets.open(name).use { it.copyTo(output) }
                    file.finishWrite(output)
                } catch (failure: Throwable) {
                    file.failWrite(output)
                    throw failure
                }
            }
            installed = true
        }
        File(directory, "orbit_extras_worker.py")
    }

    companion object {
        val worker = Executors.newFixedThreadPool(2)
        private val lock = Any()
        private var installed = false
        private val sources = setOf("orbit_extras_worker.py", "orbit_playback_context.py", "orbit_subtitles.py",
            "orbit_skip_markers.py", "orbit_anime_episodes.json")
    }
}

internal class PlaybackExtrasContext(private val movie: Movie) {
    val session: String = UUID.randomUUID().toString()
    private val identity = movie.identity
    val canLookUpEpisode = identity?.imdb != null && identity.episode != null && identity.season != null
    private val uri = Uri.parse(movie.videoUrl.orEmpty())
    val file = hash(listOf(movie.sourceKey ?: movie.resumeSource ?: movie.videoUrl, identity?.imdb, identity?.tmdb,
        identity?.season, identity?.episode, movie.releaseName).joinToString("|"))
    val localVideo = uri.path?.takeIf { uri.scheme in setOf(null, "file") && File(it).isFile }

    fun json(duration: Long = 0, seekable: Boolean = false) = JSONObject().put("session", session)
        .put("file", file).put("imdb", identity?.imdb).put("tmdb", identity?.tmdb)
        .put("season", identity?.season).put("episode", identity?.episode)
        .put("release", movie.releaseName ?: localVideo?.let { File(it).name })
        .put("runtime", duration).put("seekable", seekable)

    companion object {
        fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
            .joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 0xff) }
    }
}

internal class SubtitlePreferences(context: Context) {
    private val settings = OrbitLibrary(context).preferences
    var enabled: Boolean
        get() = settings.getBoolean("opensubtitles-enabled", false)
        set(value) { settings.edit().putBoolean("opensubtitles-enabled", value).apply() }
    var automatic: Boolean
        get() = settings.getBoolean("opensubtitles-auto", false)
        set(value) { settings.edit().putBoolean("opensubtitles-auto", value).apply() }
    var embedded: Boolean
        get() = settings.getBoolean("opensubtitles-embedded", true)
        set(value) { settings.edit().putBoolean("opensubtitles-embedded", value).apply() }
    var languages: String
        get() = settings.getString("opensubtitles-languages", "").orEmpty()
        set(value) { settings.edit().putString("opensubtitles-languages", value.take(128)).apply() }
    var sdh: String
        get() = settings.getString("opensubtitles-sdh", "include").orEmpty()
        set(value) { settings.edit().putString("opensubtitles-sdh", value).apply() }
    var forced: String
        get() = settings.getString("opensubtitles-forced", "include").orEmpty()
        set(value) { settings.edit().putString("opensubtitles-forced", value).apply() }

    fun codes() = languages.lowercase(Locale.ROOT).split(Regex("[,\\s]+"))
        .filter { it.matches(Regex("[a-z]{2,3}(?:-[a-z0-9]{2,8})?")) }.distinct().take(12)

    fun json() = JSONObject().put("languages", JSONArray(codes())).put("sdh", sdh).put("forced", forced)
}

internal fun subtitleServiceMessage(result: JSONObject): String {
    val quota = result.optJSONObject("allowance")
    val reset = quota?.optString("reset")?.takeIf { it.isNotBlank() }
    val remaining = quota?.optInt("remaining", -1) ?: -1
    return when (result.optString("status")) {
        "ready" -> if (remaining == 0) "Download allowance reached." +
            (reset?.let { " Resets $it." } ?: "")
        else if (remaining > 0) "Ready · $remaining downloads remaining" else "Ready"
        "configuration" -> "Add a valid OpenSubtitles application key in Connections."
        "sign_in" -> "Sign in to OpenSubtitles in Connections."
        "allowance" -> "Download allowance reached." + (reset?.let { " Resets $it." } ?: "")
        "rate_limited" -> "OpenSubtitles is rate-limiting requests. Try again later."
        "link_expired" -> "The temporary subtitle link expired. Choose the subtitle again to retry."
        "media_identity" -> "Orbit needs a verified title and episode to find subtitles."
        "invalid_file" -> "Choose a valid SRT, WebVTT, ASS or SSA subtitle in UTF-8 or UTF-16."
        else -> "OpenSubtitles is unavailable."
    }
}

internal class PlaybackSubtitles(
    private val activity: PlaybackActivity,
    private val context: PlaybackExtrasContext,
    private val player: () -> PlaybackVideoFragment?,
    private val changed: () -> Unit,
) {
    private val prefs = SubtitlePreferences(activity)
    private val credentials = ProviderCredentials(activity)
    private val extras = PlaybackExtras(activity)
    private val offsets = activity.getSharedPreferences("subtitle-release-timing", Context.MODE_PRIVATE)
    private var scope: RequestScope? = null
    private var selection = 0
    private var attempted = false
    private var cacheRead = false
    private var lastDelayTrack: String? = null
    private var blockedUntil = 0L
    var status: String? = null
        private set
    var choices: List<JSONObject> = emptyList()
        private set
    var files: List<JSONObject> = emptyList()
        private set

    fun destroy() {
        scope?.cancel()
        scope = null
    }

    fun choose(id: Int?) {
        selection++
        attempted = true
        player()?.chooseTrack("sub", id)
        applyDelay()
    }

    private fun delayKey(): String? = player()?.tracks?.firstOrNull { it.kind == "sub" && it.selected }?.let { track ->
        context.file + ":" + (track.externalFile?.let { File(it).name } ?: "embedded-" + track.id)
    }

    fun delayTenths() = delayKey()?.let { offsets.getInt(it, 0) } ?: 0

    fun setDelay(tenths: Int) {
        val key = delayKey() ?: return
        val value = tenths.coerceIn(-100, 100)
        offsets.edit().putInt(key, value).apply()
        lastDelayTrack = key
        player()?.setSubtitleDelay(value)
    }

    private fun applyDelay() {
        val key = delayKey()
        if (key == lastDelayTrack) return
        lastDelayTrack = key
        player()?.setSubtitleDelay(delayTenths())
    }

    fun tracksChanged() {
        applyDelay()
        if (attempted || !prefs.enabled || !prefs.automatic || player()?.playbackPrepared != true) return
        attempted = true
        val wanted = prefs.codes()
        if (wanted.isEmpty()) return
        if (prefs.embedded && prefs.forced != "only") {
            val tracks = player()?.tracks.orEmpty().filter { it.kind == "sub" && it.externalFile == null }
            for (language in wanted) {
                val iso3 = runCatching { Locale.forLanguageTag(language).isO3Language }.getOrNull()
                val match = tracks.firstOrNull { it.language != null && it.language in listOf(language, iso3) }
                if (match != null) {
                    if (!match.selected) player()?.chooseTrack("sub", match.id)
                    applyDelay()
                    return
                }
            }
        }
        val expected = selection
        run("subtitle-cache", JSONObject(), announce = false) { cache ->
            files = rows(cache, "files")
            cacheRead = true
            if (selection != expected) return@run
            val cached = if (prefs.forced == "only" || prefs.sdh == "exclude") null else
                wanted.firstNotNullOfOrNull { code -> files.firstOrNull { it.optString("language") == code } }
            if (cached != null) attach(cached, expected)
            else find(automatic = true)
        }
    }

    fun listCached() {
        if (cacheRead || scope != null) return
        cacheRead = true
        run("subtitle-cache", JSONObject(), announce = false) { files = rows(it, "files") }
    }

    fun find(automatic: Boolean = false) {
        if (!prefs.enabled) {
            if (!automatic) { status = "Enable OpenSubtitles in Connections."; changed() }
            return
        }
        val expected = selection
        run("subtitle-search", JSONObject().put("preferences", prefs.json()).put("localVideo", context.localVideo), !automatic) { result ->
            choices = rows(result, "choices")
            if (result.optString("status") == "ready") {
                if (!automatic) status = if (choices.isEmpty()) "No matching subtitles found." else null
                if (automatic && selection == expected) {
                    choices.firstOrNull { it.optString("match") in setOf("release", "hash") }?.let { download(it, expected) }
                }
            }
        }
    }

    fun download(row: JSONObject, expected: Int = ++selection) {
        attempted = true
        run("subtitle-download", JSONObject().put("id", row.optInt("id")).put("language", row.optString("language")),
            announce = true) { result ->
            if (result.optString("status") == "ready") {
                val file = result.put("language", row.optString("language")).put("provider", "os")
                files = (listOf(file) + files).distinctBy { it.optString("path") }
                attach(file, expected)
                if (result.optJSONObject("allowance")?.optInt("remaining", -1) != 0) status = null
            }
        }
    }

    fun chooseCached(row: JSONObject) {
        attempted = true
        attach(row, ++selection)
    }

    fun import(uri: Uri) {
        if (scope != null) return
        attempted = true
        val expected = ++selection
        val runScope = RequestScope()
        scope = runScope
        status = "Loading subtitle…"
        changed()
        PlaybackExtras.worker.execute {
            val result = runCatching {
                val resolver = activity.contentResolver
                val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }
                val file = File.createTempFile("subtitle-import-", ".tmp", activity.cacheDir)
                try {
                    val bytes = resolver.openInputStream(uri)?.use { it.readNBytes(1_048_577) } ?: error("input")
                    if (bytes.size > 1_048_576) return@runCatching JSONObject().put("status", "invalid_file")
                    file.writeBytes(bytes)
                    extras.run(runScope, request("subtitle-import").put("input", file.path)
                        .put("format", name?.substringAfterLast('.', "").orEmpty()))
                } finally { file.delete() }
            }.getOrElse { JSONObject().put("status", "invalid_file") }
            activity.runOnUiThread {
                if (scope !== runScope || activity.isFinishing) return@runOnUiThread
                scope = null
                status = subtitleServiceMessage(result).takeUnless { result.optString("status") == "ready" }
                if (result.optString("status") == "ready") {
                    val file = result.put("language", "und").put("provider", "local")
                    files = (listOf(file) + files).distinctBy { it.optString("path") }
                    attach(file, expected)
                }
                changed()
            }
        }
    }

    private fun attach(row: JSONObject, expected: Int) {
        if (selection != expected || activity.isFinishing || activity.isDestroyed) return
        val path = File(row.optString("path"))
        if (path.parentFile != extras.cache || !path.isFile) return
        val label = if (row.optString("provider") == "local") "Local subtitle" else "OpenSubtitles"
        player()?.attachSubtitle(path.path, label, row.optString("language", "und"))
    }

    private fun request(operation: String) = JSONObject().put("operation", operation).put("context", context.json())

    private fun run(operation: String, arguments: JSONObject, announce: Boolean, done: (JSONObject) -> Unit) {
        if (scope != null) return
        if (android.os.SystemClock.elapsedRealtime() < blockedUntil && operation != "subtitle-cache") {
            if (announce) { status = "OpenSubtitles is rate-limiting requests. Try again later."; changed() }
            return
        }
        val runScope = RequestScope()
        scope = runScope
        if (announce) { status = if (operation == "subtitle-search") "Finding subtitles…" else "Loading subtitle…"; changed() }
        PlaybackExtras.worker.execute {
            val result = runCatching {
                val request = request(operation)
                arguments.keys().forEach { request.put(it, arguments.opt(it)) }
                request.put("config", credentials.openSubtitles() ?: JSONObject())
                extras.run(runScope, request)
            }.getOrElse { JSONObject().put("status", "unavailable") }
            activity.runOnUiThread {
                if (scope !== runScope || activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                scope = null
                if (result.optString("status") == "rate_limited") {
                    blockedUntil = android.os.SystemClock.elapsedRealtime() +
                        result.optLong("retryAfter", 60).coerceIn(1, 86400) * 1000
                }
                if (announce) status = subtitleServiceMessage(result)
                done(result)
                changed()
            }
        }
    }

    private fun rows(value: JSONObject, key: String): List<JSONObject> {
        val array = value.optJSONArray(key) ?: return emptyList()
        return (0 until array.length().coerceAtMost(64)).mapNotNull(array::optJSONObject)
    }
}
