package com.example.orbittv

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.Serializable
import java.net.URI
import java.net.URLEncoder
import java.util.UUID

internal const val jellyfinPluginId = "orbit.jellyfin"
internal const val localLibraryPluginId = "orbit.local"

internal data class OrbitPluginCard(
    val id: String, val name: String, val description: String, val version: String, val author: String,
    val license: String, val platforms: List<String>, val permissions: List<String>, val compatible: Boolean,
)

internal val orbitPermissionText = mapOf(
    "local-library" to "Read the Orbit library on this device",
    "configured-server" to "Connect to your selected server",
    "plugin-credentials" to "Use credentials for this plugin on that server",
    "playback-progress" to "Send viewing progress to your server",
    "stream-origins" to "Play channel addresses listed in the playlist",
)

internal class OrbitPluginCatalog(private val context: Context) {
    private val preferences = context.getSharedPreferences("orbit-plugin-grants-v1", Context.MODE_PRIVATE)
    val cards: List<OrbitPluginCard> by lazy {
        val json = context.assets.open("orbit-plugins.json").bufferedReader().use { JSONArray(it.readText()) }
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
        val unique = HashSet<String>()
        (0 until json.length()).map { index ->
            val row = json.getJSONObject(index)
            val id = row.getString("id")
            val platforms = row.getJSONArray("platforms").strings()
            val permissions = row.getJSONArray("permissions").strings()
            require(id.matches(Regex("^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){1,5}$")) && unique.add(id))
            require(permissions.toSet().size == permissions.size && permissions.all(orbitPermissionText::containsKey))
            require(row.getJSONObject("integrity").getString("kind") == "bundled")
            val minimum = row.getString("minimumOrbitVersion")
            OrbitPluginCard(id, row.getString("name"), row.getString("description"), row.getString("version"),
                row.getString("author"), row.getString("license"), platforms, permissions,
                row.getInt("apiVersion") == 1 && "android" in platforms && atLeast(version, minimum))
        }
    }

    fun enabled(id: String): Boolean {
        val card = cards.firstOrNull { it.id == id } ?: return false
        if (!card.compatible) return false
        val grants = preferences.getStringSet(id, null)
        return preferences.getBoolean("enabled.$id", id == localLibraryPluginId) &&
            (grants?.containsAll(card.permissions) ?: (id == localLibraryPluginId))
    }

    fun setEnabled(card: OrbitPluginCard, approved: Boolean) {
        require(card.compatible && cards.contains(card))
        preferences.edit().putBoolean("enabled.${card.id}", approved)
            .putStringSet(card.id, if (approved) card.permissions.toSet() else emptySet()).apply()
    }

    private fun atLeast(value: String, minimum: String): Boolean {
        val left = value.substringBefore('-').split('.').mapNotNull(String::toIntOrNull)
        val right = minimum.split('.').mapNotNull(String::toIntOrNull)
        if (left.size != 3 || right.size != 3) return false
        for (i in 0..2) if (left[i] != right[i]) return left[i] > right[i]
        return true
    }
}

internal class OrbitPluginHistory(context: Context, private val reference: OrbitPluginPlayback) {
    private val client = OrbitJellyfin(context)
    private val worker = java.util.concurrent.Executors.newSingleThreadExecutor()
    private var started = false
    private var last = 0L
    private var position = 0L
    private var paused = false

    fun update(time: Long, isPaused: Boolean, prepared: Boolean) {
        if (!prepared) return
        val now = android.os.SystemClock.elapsedRealtime()
        position = time
        val previousPause = paused
        paused = isPaused
        if (!started) {
            started = true
            send("start", time, paused)
        } else if (now - last >= 15_000 || previousPause != paused && now - last >= 2500) {
            send("progress", time, paused)
        } else return
        last = now
    }

    fun close() {
        if (started) send("stop", position, paused)
        worker.shutdown()
    }

    private fun send(event: String, time: Long, isPaused: Boolean) {
        worker.execute { runCatching { client.progress(reference, event, time, isPaused, RequestScope()) } }
    }
}

internal data class OrbitPluginItem(
    val id: String, val title: String, val kind: String, val description: String, val year: Int? = null,
    val duration: Long = 0, val position: Long = 0, val seriesId: String? = null,
    val season: Int? = null, val episode: Int? = null, val local: MediaEntry? = null,
) {
    val playable: Boolean get() = kind in setOf("Movie", "Episode", "Recording")
    val browsable: Boolean get() = kind in setOf("Folder", "CollectionFolder", "Series", "Season", "Playlist",
        "MusicAlbum", "MusicArtist", "BoxSet")
}
internal data class OrbitPluginPage(val items: List<OrbitPluginItem>, val next: Int?)
internal data class JellyfinConnection(val id: String, val name: String, val server: String)
data class OrbitPluginPlayback(val connection: String, val item: String, val mediaSource: String, val session: String?) : Serializable
internal class JellyfinVideo(val size: Long, val position: Long, val ref: OrbitPluginPlayback,
                            val read: (RequestScope, Long, Int, ByteArray) -> Unit)
private class JellyfinAccount(val visible: JellyfinConnection, val user: String, val token: String)
private fun JSONArray.strings() = (0 until length()).map { getString(it) }

internal class OrbitJellyfin(context: Context) {
    private val credentials = ProviderCredentials(context.applicationContext)
    private val catalog = OrbitPluginCatalog(context.applicationContext)

    fun connections(): List<JellyfinConnection> = accounts().map { it.visible }

    fun connect(name: String, server: String, username: String, password: String, scope: RequestScope): JellyfinConnection {
        checkEnabled()
        val base = serverAddress(server)
        if (username.isBlank() || username.length > 150 || password.length > 500)
            throw ProviderFailure("Enter a Jellyfin username and password.")
        val connection = JellyfinConnection(UUID.randomUUID().toString(),
            name.filterNot(Char::isISOControl).trim().take(80).ifBlank { base.host }, base.toString())
        val data = request(base, "Users/AuthenticateByName", connection.id, null, scope,
            body = JSONObject().put("Username", username.trim()).put("Pw", password))
        val token = data.optString("AccessToken").takeIf(tokenPattern::matches)
            ?: throw ProviderFailure("Jellyfin did not return a usable account.")
        val user = itemId(data.optJSONObject("User")?.optString("Id").orEmpty())
        scope.check()
        synchronized(storeLock) {
            val current = accounts()
            if (current.size >= 12) throw ProviderFailure("Remove an existing Jellyfin connection first.")
            if (current.any { it.visible.server == connection.server && it.user == user })
                throw ProviderFailure("Remove the existing connection before reconnecting this account.")
            save(current + JellyfinAccount(connection, user, token))
        }
        return connection
    }

    fun remove(id: String) = synchronized(storeLock) { save(accounts().filterNot { it.visible.id == id }) }

    fun test(id: String, scope: RequestScope) {
        val account = account(id)
        call(account, "Users/" + account.user, scope)
    }

    fun browse(id: String, parent: String?, query: String?, offset: Int, scope: RequestScope): OrbitPluginPage {
        val account = account(id)
        if (offset !in 0..20_000 || query != null && (query.trim().length < 2 || query.length > 160))
            throw ProviderFailure("Enter between 2 and 160 characters.")
        if (parent == null && query == null) {
            val folders = listOf(OrbitPluginItem("@resume", "Continue Watching", "Folder", ""),
                OrbitPluginItem("@favorites", "Favorites", "Folder", ""), OrbitPluginItem("@new", "Recently Added", "Folder", ""))
            val all = folders + items(call(account, "UserViews", scope, mapOf("userId" to account.user)), 200)
            return OrbitPluginPage(all.drop(offset).take(pageSize), (offset + pageSize).takeIf { it < all.size })
        }
        val filters = mutableMapOf("userId" to account.user, "fields" to "ProviderIds,Overview,ParentId",
            "startIndex" to offset.toString(), "limit" to pageSize.toString(), "enableTotalRecordCount" to "true")
        if (query != null) {
            filters["searchTerm"] = query.trim()
            filters["recursive"] = "true"
            filters["includeItemTypes"] = "Movie,Series,Episode,Recording,MusicAlbum,MusicArtist,Audio,Playlist"
        } else when (parent) {
            "@favorites" -> { filters["isFavorite"] = "true"; filters["recursive"] = "true" }
            "@new" -> { filters["sortBy"] = "DateCreated"; filters["sortOrder"] = "Descending"; filters["recursive"] = "true" }
            "@resume" -> Unit
            else -> filters["parentId"] = itemId(parent.orEmpty())
        }
        val result = call(account, if (parent == "@resume") "Items/Resume" else "Items", scope, filters)
        val rows = items(result, pageSize)
        val total = result.optInt("TotalRecordCount", Int.MAX_VALUE)
        val visible = if (parent == "@resume") rows.distinctBy { it.seriesId ?: it.id } else rows
        return OrbitPluginPage(visible, (offset + pageSize).takeIf {
            result.optJSONArray("Items")?.length() == pageSize && it < total
        })
    }

    fun details(id: String, key: String, scope: RequestScope): OrbitPluginItem {
        val account = account(id)
        return item(call(account, "Items/" + itemId(key), scope, mapOf("userId" to account.user)))
            ?: throw ProviderFailure("Jellyfin returned incomplete title information.")
    }

    fun resolve(id: String, key: String, scope: RequestScope): JellyfinVideo {
        val account = account(id)
        val item = details(id, key, scope)
        if (!item.playable) throw ProviderFailure("Select a movie, episode or recording.")
        val response = call(account, "Items/" + item.id + "/PlaybackInfo", scope,
            body = JSONObject().put("UserId", account.user).put("EnableDirectPlay", true)
                .put("EnableDirectStream", false).put("EnableTranscoding", false).put("StartTimeTicks", item.position * 10_000))
        val sources = response.optJSONArray("MediaSources") ?: throw ProviderFailure("Jellyfin did not return a video source.")
        val direct = (0 until minOf(24, sources.length())).mapNotNull(sources::optJSONObject)
            .firstOrNull { it.optBoolean("SupportsDirectPlay") && idPattern.matches(it.optString("Id")) }
            ?: throw ProviderFailure("Jellyfin did not offer Direct Play for this video.")
        val ref = OrbitPluginPlayback(id, item.id, direct.getString("Id"),
            response.optString("PlaySessionId").takeIf(idPattern::matches))
        val size = withMedia(account, ref, scope, 0, 0) { conn ->
            val header = conn.getHeaderField("Content-Range").orEmpty()
            rangeHeader.matchEntire(header)?.takeIf { it.groupValues[1] == "0" && it.groupValues[2] == "0" }
                ?.groupValues?.get(3)?.toLongOrNull()?.takeIf { it > 0 }
                ?: throw ProviderFailure("The server did not provide a seekable video.")
        }
        return JellyfinVideo(size, item.position, ref) { reader, start, length, buffer ->
            checkEnabled()
            read(account, ref, size, reader, start, length, buffer)
        }
    }

    private fun read(account: JellyfinAccount, ref: OrbitPluginPlayback, total: Long, scope: RequestScope,
                     start: Long, size: Int, buffer: ByteArray) {
        require(size in 1..buffer.size && start >= 0 && start <= total - size)
        withMedia(account, ref, scope, start, start + size - 1L) { conn ->
            val expected = "bytes $start-${start + size - 1}/$total"
            if (conn.getHeaderField("Content-Range") != expected) throw ProviderFailure("Jellyfin returned a different video range.")
            conn.inputStream.use {
                if (it.readUpTo(buffer, 0, size) != size) throw ProviderFailure("Jellyfin did not finish sending the video range.")
            }
        }
    }

    fun progress(ref: OrbitPluginPlayback, event: String, position: Long, paused: Boolean, scope: RequestScope) {
        val account = account(ref.connection)
        val path = when (event) {
            "start" -> "Sessions/Playing"
            "progress" -> "Sessions/Playing/Progress"
            "stop" -> "Sessions/Playing/Stopped"
            else -> return
        }
        val body = JSONObject().put("ItemId", ref.item).put("MediaSourceId", ref.mediaSource).put("PlaySessionId", ref.session)
            .put("PositionTicks", position.coerceIn(0, 86_400_000L) * 10_000).put("IsPaused", paused)
            .put("CanSeek", true).put("PlayMethod", "DirectPlay")
        request(serverAddress(account.visible.server), path, account.visible.id, account.token, scope, body = body, responseBody = false)
    }

    private fun <T> withMedia(account: JellyfinAccount, ref: OrbitPluginPlayback, scope: RequestScope, start: Long, end: Long,
                              read: (java.net.HttpURLConnection) -> T): T {
        val args = mapOf("static" to "true", "mediaSourceId" to itemId(ref.mediaSource), "deviceId" to account.visible.id) +
            (ref.session?.let { mapOf("playSessionId" to itemId(it)) } ?: emptyMap())
        return scope.open(endpoint(serverAddress(account.visible.server), "Videos/" + itemId(ref.item) + "/stream", args), 8000) { conn ->
            conn.setRequestProperty("Authorization", auth(account.visible.id, account.token))
            conn.setRequestProperty("Range", "bytes=$start-$end")
            val code = conn.responseCode
            status(code)
            if (code != 206) throw ProviderFailure("This Jellyfin stream does not support seeking.")
            read(conn)
        }
    }

    private fun call(account: JellyfinAccount, path: String, scope: RequestScope, args: Map<String, String> = emptyMap(),
                     body: JSONObject? = null) =
        request(serverAddress(account.visible.server), path, account.visible.id, account.token, scope, args, body)

    private fun request(base: URI, path: String, device: String, token: String?, scope: RequestScope,
                        args: Map<String, String> = emptyMap(), body: JSONObject? = null, responseBody: Boolean = true) =
        scope.open(endpoint(base, path, args), 8000) { conn ->
            conn.setRequestProperty("Authorization", auth(device, token))
            conn.setRequestProperty("Accept", "application/json")
            if (body != null) {
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            status(conn.responseCode)
            if (!responseBody) return@open JSONObject()
            val bytes = conn.inputStream.use { it.readUpTo(2 * 1024 * 1024 + 1) }
            if (bytes.size > 2 * 1024 * 1024) throw ProviderFailure("Jellyfin returned a page that is too large.")
            runCatching { JSONObject(bytes.toString(Charsets.UTF_8)) }
                .getOrElse { throw ProviderFailure("Jellyfin returned an invalid response.") }
        }

    private fun accounts(): List<JellyfinAccount> {
        val rows = credentials.jellyfinSettings()?.optJSONArray("servers") ?: return emptyList()
        if (rows.length() > 12) throw ProviderFailure("Orbit could not read the Jellyfin connections.")
        return (0 until rows.length()).map {
            val row = rows.getJSONObject(it)
            JellyfinAccount(JellyfinConnection(row.getString("id"), row.getString("name"), row.getString("server")),
                itemId(row.getString("account")), row.getString("token").takeIf(tokenPattern::matches)
                    ?: throw ProviderFailure("Reconnect your Jellyfin server."))
        }
    }

    private fun save(accounts: List<JellyfinAccount>) {
        credentials.saveJellyfinSettings(JSONObject().put("servers", JSONArray(accounts.map { row ->
            JSONObject().put("id", row.visible.id).put("name", row.visible.name).put("server", row.visible.server)
                .put("account", row.user).put("token", row.token)
        })))
    }

    private fun checkEnabled() {
        if (!catalog.enabled(jellyfinPluginId)) throw ProviderFailure("Enable Jellyfin in Settings first.")
    }
    private fun account(id: String): JellyfinAccount {
        checkEnabled()
        return accounts().firstOrNull { it.visible.id == id } ?: throw ProviderFailure("Choose a saved Jellyfin server.")
    }

    private fun items(value: JSONObject, limit: Int): List<OrbitPluginItem> {
        val rows = value.optJSONArray("Items") ?: throw ProviderFailure("Jellyfin returned an invalid library page.")
        if (rows.length() > limit) throw ProviderFailure("Jellyfin returned a page that is too large.")
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.let(::item) }
    }

    private fun item(value: JSONObject): OrbitPluginItem? {
        val id = value.optString("Id").takeIf(idPattern::matches) ?: return null
        val title = value.optString("Name").trim().take(512).takeIf(String::isNotBlank) ?: return null
        val user = value.optJSONObject("UserData")
        return OrbitPluginItem(id, title, value.optString("Type"), value.optString("Overview").take(6000),
            value.optInt("ProductionYear").takeIf { it in 1870..2100 }, value.optLong("RunTimeTicks").coerceAtLeast(0L) / 10_000,
            (user?.optLong("PlaybackPositionTicks") ?: 0).coerceAtLeast(0) / 10_000,
            value.optString("SeriesId").takeIf(idPattern::matches), value.optInt("ParentIndexNumber", -1).takeIf { it >= 0 },
            value.optInt("IndexNumber", -1).takeIf { it >= 0 })
    }

    private companion object {
        val storeLock = Any()
        const val pageSize = 30
        val idPattern = Regex("^[a-zA-Z0-9_-]{1,128}$")
        val tokenPattern = Regex("^[a-zA-Z0-9._~-]{16,256}$")
        val rangeHeader = Regex("^bytes (\\d+)-(\\d+)/(\\d+)$")
        fun itemId(value: String) = value.takeIf(idPattern::matches) ?: throw ProviderFailure("This Jellyfin item is unavailable.")
        fun serverAddress(value: String): URI {
            val uri = runCatching { URI(value.trim()) }.getOrNull()
            val loopback = uri?.host in setOf("127.0.0.1", "[::1]")
            if (uri == null || uri.host == null || uri.userInfo != null || uri.rawFragment != null || uri.rawQuery != null ||
                !(uri.scheme == "https" || uri.scheme == "http" && loopback) ||
                !uri.rawPath.orEmpty().split('/').all { it.matches(Regex("^[a-zA-Z0-9_.~-]*$")) && it !in setOf(".", "..") })
                throw ProviderFailure("Use an HTTPS server address. HTTP is available for loopback servers.")
            return URI(uri.toString().trimEnd('/') + "/")
        }
        fun endpoint(base: URI, path: String, args: Map<String, String>): URI =
            base.resolve(path + if (args.isEmpty()) "" else args.entries.joinToString("&", prefix = "?") {
                "${it.key}=${URLEncoder.encode(it.value, Charsets.UTF_8.name())}"
            })
        fun auth(device: String, token: String?): String =
            "MediaBrowser Client=\"Orbit\", Device=\"Orbit Android\", DeviceId=\"${itemId(device)}\", Version=\"1.0.0\"" +
                (token?.let { ", Token=\"$it\"" } ?: "")
        fun status(code: Int) {
            when (code) {
                in 200..299 -> Unit
                401, 403 -> throw ProviderFailure("Jellyfin rejected this account or its access to the item.")
                404 -> throw ProviderFailure("This item is unavailable on the Jellyfin server.")
                429 -> throw ProviderFailure("Jellyfin is rate limiting requests. Try again shortly.")
                else -> throw ProviderFailure("The Jellyfin server returned an error.")
            }
        }
    }
}
