package com.example.orbittv

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

internal data class WatchIdentity(
    val video: VideoIdentity,
    val kind: String,
) {
    private val season get() = if (kind == "episode") video.season ?: 0 else 0
    private val episode get() = if (kind == "episode") video.episode ?: 0 else 0
    val listEntry get() = kind.startsWith("saved-")
    fun matches(other: WatchIdentity): Boolean = kind == other.kind && season == other.season && episode == other.episode &&
        (video.imdb != null && video.imdb == other.video.imdb || video.tmdb != null && video.tmdb == other.video.tmdb)

    fun json() = JSONObject().put("kind", kind).put("imdb", video.imdb).put("tmdb", video.tmdb)
        .put("season", season).put("episode", episode).put("title", video.title.take(240))

    companion object {
        private val imdb = Regex("tt[0-9]{7,12}")
        fun of(video: VideoIdentity?, list: Boolean = false, series: Boolean = video?.episode != null): WatchIdentity? {
            video ?: return null
            val external = video.imdb?.lowercase()?.takeIf(imdb::matches)
            val tmdb = video.tmdb?.takeIf { it in 1..10_000_000_000L }
            if (external == null && tmdb == null) return null
            val kind = if (list) {
                if (series) "saved-series" else "saved-movie"
            } else if (video.episode != null || video.season != null) {
                if (video.episode !in 1..5000 || video.season !in 0..500) return null
                "episode"
            } else "movie"
            val title = video.title.takeUnless { '/' in it || '\\' in it }.orEmpty()
            return WatchIdentity(video.copy(title = title, imdb = external, tmdb = tmdb), kind)
        }

        fun decode(value: JSONObject): WatchIdentity? {
            val kind = value.optString("kind")
            val video = VideoIdentity(value.optString("title").take(240),
                season = value.optInt("season").takeIf { kind == "episode" },
                episode = value.optInt("episode").takeIf { kind == "episode" },
                imdb = value.optString("imdb").takeIf(imdb::matches),
                tmdb = value.optLong("tmdb").takeIf { it > 0 })
            return of(video, kind.startsWith("saved-"), kind == "saved-series")?.takeIf { it.kind == kind }
        }
    }
}

internal data class WatchRecord(
    val key: String, val identity: WatchIdentity, val revision: Long, val position: Long,
    val duration: Long, val status: String, val updated: Long,
) {
    val resume get() = if (status == "progress") position else 0L
    fun json() = JSONObject().put("key", key).put("identity", identity.json()).put("revision", revision)
        .put("position", position).put("duration", duration).put("status", status).put("updated", updated)

    companion object {
        fun decode(value: JSONObject): WatchRecord? {
            val identity = value.optJSONObject("identity")?.let(WatchIdentity::decode) ?: return null
            val status = value.optString("status").takeIf { it in setOf("progress", "watched", "unwatched", "saved", "removed") }
                ?: return null
            val duration = value.optLong("duration", -1).takeIf { it in 0..604_800_000L } ?: return null
            val position = value.optLong("position", -1).takeIf { it in 0..duration } ?: return null
            val revision = value.optLong("revision").takeIf { it > 0 } ?: return null
            return WatchRecord(value.optString("key"), identity, revision, position, duration, status, value.optLong("updated"))
        }
    }
}

// Wire decoding must be strict. The local mirror decoder intentionally tolerates old data.
private fun JSONObject.number(name: String): Long {
    val raw = opt(name)
    require(raw is Int || raw is Long)
    return (raw as Number).toLong().also { require(it in 0..9_007_199_254_740_991L) }
}

private fun JSONObject.watchRecord(): WatchRecord {
    require(!(opt("key") as? String).isNullOrBlank())
    require(number("revision") > 0)
    number("updated")
    val duration = number("duration")
    val position = number("position")
    val id = requireNotNull(optJSONObject("identity"))
    require(id.isNull("title") || id.opt("title") is String)
    if (!id.isNull("imdb")) require(id.opt("imdb") is String && Regex("tt[0-9]{7,12}").matches(id.getString("imdb")))
    if (!id.isNull("tmdb")) require(id.number("tmdb") in 1..10_000_000_000L)
    if (id.optString("kind") == "episode") {
        require(id.number("season") <= 500 && id.number("episode") in 1..5000)
    } else {
        require(id.isNull("season") || id.number("season") == 0L)
        require(id.isNull("episode") || id.number("episode") == 0L)
    }
    val record = requireNotNull(WatchRecord.decode(this))
    require(record.identity.listEntry == (record.status == "saved" || record.status == "removed"))
    require(record.status != "progress" || position < duration)
    return record
}

private class StalledExchange : IllegalArgumentException()

// Construct this fully before replacing any rows, applying acknowledgements or advancing the cursor.
internal class WatchPage(private val response: JSONObject, previousEpoch: String, after: Long, operations: Set<String>) {
    private fun rows(name: String): List<JSONObject> {
        val array = requireNotNull(response.optJSONArray(name))
        return List(array.length()) { requireNotNull(array.optJSONObject(it)) }
    }
    private fun flag(name: String) = if (response.has(name)) requireNotNull(response.opt(name) as? Boolean) else false
    val epoch = requireNotNull(response.opt("epoch") as? String).also { require(it.isNotBlank()) }
    val reset = flag("reset")
    val cursor = response.number("cursor")
    val more = flag("more")
    private val ack = rows("acknowledgements")
    val sent = ack.map {
        require(it.opt("accepted") is Boolean)
        requireNotNull(it.opt("operation") as? String).also { operation -> require(operation in operations) }
    }.toSet()
    val rejected = ack.any { !it.optBoolean("accepted") }
    val changed = rows("records").map { it.watchRecord() }

    init {
        require(sent.size == ack.size)
        if (!(reset && previousEpoch != epoch)) {
            require(cursor >= after && (previousEpoch.isEmpty() || epoch == previousEpoch))
            if (cursor == after && sent.isEmpty() && (operations.isNotEmpty() || more || changed.isNotEmpty()))
                throw StalledExchange()
        }
    }
}

internal fun watchRetryMs(failures: Int) = minOf(120000L,5000L shl minOf(failures,5))

internal class WatchPlayback(val identity: WatchIdentity, val device: String, val base: Long, val id: String = UUID.randomUUID().toString()) {
    var sequence = 0L
    var last: Triple<Long,Long,String>? = null
}

internal class WatchingSync private constructor(private val context: Context) {
    private data class Change(val record: WatchRecord, val base: Long, val session: String, val operation: String, val sequence: Long) {
        fun json() = record.json().put("base",base).put("session",session).put("operation",operation).put("sequence",sequence)
        fun wire() = JSONObject().put("identity",record.identity.json()).put("position",record.position).put("duration",record.duration)
            .put("status",record.status).put("base",base).put("session",session).put("operation",operation).put("sequence",sequence)
        companion object {
            fun decode(json: JSONObject) = WatchRecord.decode(json)?.let {
                Change(it,json.optLong("base"),json.optString("session"),json.optString("operation"),json.optLong("sequence"))
            }
        }
    }
    private data class Mirror(val epoch: String = "", val cursor: Long = 0, val records: List<WatchRecord> = emptyList(),
                              val outbox: List<Change> = emptyList(), val last: Long = 0)
    private val credentials = ProviderCredentials(context)
    private val prefs = context.getSharedPreferences("orbit_watching_sync", Context.MODE_PRIVATE)
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val network = Executors.newSingleThreadExecutor()
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { wake() }
    }
    @Volatile private var mirror = Mirror()
    @Volatile private var auth: Pair<String,String>? = null
    @Volatile private var enabled = prefs.getBoolean("enabled", true)
    @Volatile private var visibleCache: Pair<Mirror,List<WatchRecord>>? = null
    @Volatile private var problem = ""
    private var foreground = false
    @Volatile private var progressVisible = false
    private var watchingNetwork = false
    private var busy = false
    private var batchPending = false
    private var timer: ScheduledFuture<*>? = null
    private var failures = 0
    private var registrationPending = false
    private var retryAfter = 0L

    init {
        worker.execute {
            auth = runCatching { credentials.watchingDevice() }.getOrNull()
            if (auth != null) {
                mirror = runCatching {
                    val json = JSONObject(prefs.getString("mirror", "{}").orEmpty())
                    if (json.optString("device") != auth?.first) Mirror() else
                        Mirror(json.optString("epoch"),json.optLong("cursor"),
                            json.optJSONArray("records").objects().mapNotNull(WatchRecord::decode),
                            json.optJSONArray("queue").objects().mapNotNull(Change::decode),json.optLong("last"))
                }.getOrDefault(Mirror())
                notifyChange()
                sync()
            }
        }
    }

    val linked get() = auth != null
    val active get() = linked && enabled
    val device get() = auth?.first
    val last get() = mirror.last
    val pending get() = mirror.outbox.size
    val status get() = problem

    fun visible(): List<WatchRecord> {
        if (!active) return emptyList()
        val state = mirror
        visibleCache?.let { if (it.first === state) return it.second }
        return merge(state.records, state.outbox.map(Change::record)).also { visibleCache = state to it }
    }

    fun record(identity: WatchIdentity?): WatchRecord? = identity?.let { target -> visible().firstOrNull { it.identity.matches(target) } }

    fun start(identity: WatchIdentity?): WatchPlayback? {
        val current = auth ?: return null
        if (!active || identity == null) return null
        val base = mirror.records.firstOrNull { it.identity.matches(identity) }?.revision ?: 0
        return WatchPlayback(identity,current.first,base)
    }

    fun checkpoint(playback: WatchPlayback?, position: Long, duration: Long, status: String = "progress") {
        if (playback == null || !active || duration !in 0..604_800_000L || position !in 0..duration ||
            (status == "progress" && position >= duration)) return
        val step = Triple(position,duration,status)
        if (playback.last == step) return
        playback.last = step
        val operation = UUID.randomUUID().toString()
        val change = Change(WatchRecord("pending:$operation",playback.identity,Long.MAX_VALUE,position,duration,status,
            System.currentTimeMillis()),playback.base,playback.id,operation,++playback.sequence)
        worker.execute {
            if (!active || device != playback.device) return@execute
            mirror = mirror.copy(outbox = mirror.outbox.filterNot { it.record.identity.matches(playback.identity) } + change)
            if (!persist()) return@execute
            notifyChange()
            sync()
        }
    }

    fun setForeground(value: Boolean, listener: () -> Unit) {
        if (value) listeners.add(listener) else listeners.remove(listener)
        worker.execute {
            foreground = listeners.isNotEmpty()
            updateNetworkWatch()
            if (value) sync() else schedule()
        }
    }

    fun wake() {
        worker.execute { sync() }
    }

    fun setProgressVisible(value: Boolean) {
        if (progressVisible == value) return
        progressVisible = value
        worker.execute { if (value && foreground) sync() else schedule() }
    }

    fun deviceAction(action: String, value: String = "", done: (Result<JSONObject>) -> Unit) {
        worker.execute {
            val before = auth
            val body = JSONObject().put("action",action)
            val newToken = if (action == "create" || action == "join") randomToken() else null
            if (newToken != null) {
                if (before != null || registrationPending) {
                    context.mainExecutor.execute { done(Result.failure(IOException("Disconnect this device first."))) }
                    return@execute
                }
                registrationPending = true
                body.put("tokenHash", hash(newToken)).put("label", "Orbit Android")
                if (action == "join") body.put("code",value)
            } else if (action == "revoke") body.put("device",value)
            network.execute {
                val result = runCatching {
                    if (action == "enable") JSONObject()
                    else request("devices",before?.second,body.takeUnless { action == "devices" })
                }.recoverCatching { failure ->
                    if (failure is SyncHttp && failure.code == 401 && action == "disconnect") JSONObject() else throw failure
                }
                worker.execute {
                    if (newToken != null) registrationPending = false
                    val updated = result.mapCatching { response ->
                        if (auth != before) return@mapCatching response
                        when (action) {
                            "create", "join" -> {
                                val id = response.getString("device")
                                credentials.saveWatchingDevice(id, checkNotNull(newToken))
                                auth = id to newToken
                                mirror = Mirror()
                                setEnabled(true)
                            }
                            "enable" -> setEnabled(value == "true")
                            "disconnect" -> {
                                credentials.forgetWatchingDevice()
                                auth = null
                                mirror = Mirror()
                                prefs.edit().remove("mirror").apply()
                            }
                            "delete-history" -> {
                                mirror = mirror.copy(outbox = emptyList())
                                persist()
                            }
                        }
                        updateNetworkWatch()
                        if (action in setOf("create","join","enable","disconnect","delete-history")) {
                            retryAfter = 0
                            problem = ""
                            notifyChange()
                            sync()
                        }
                        response
                    }
                    context.mainExecutor.execute { done(updated) }
                }
            }
        }
    }

    private fun setEnabled(value: Boolean) {
        enabled = value
        prefs.edit().putBoolean("enabled", value).apply()
    }

    private fun updateNetworkWatch() {
        val needed = active && foreground
        if (needed == watchingNetwork) return
        watchingNetwork = needed
        if (needed) connectivity?.registerDefaultNetworkCallback(networkCallback) else
            runCatching { connectivity?.unregisterNetworkCallback(networkCallback) }
    }

    private fun persist(): Boolean {
        val state = mirror
        val payload = JSONObject().put("device",device).put("epoch",state.epoch).put("cursor",state.cursor).put("last",state.last)
            .put("records",JSONArray(state.records.map(WatchRecord::json))).put("queue",JSONArray(state.outbox.map(Change::json)))
        return prefs.edit().putString("mirror",payload.toString()).commit()
    }

    private fun schedule() {
        timer?.cancel(false)
        if (active && (foreground && progressVisible || mirror.outbox.isNotEmpty()))
            timer = worker.schedule({ sync() }, if (retryAfter == 0L) 5000L else maxOf(0L, retryAfter-SystemClock.elapsedRealtime()),TimeUnit.MILLISECONDS)
    }

    private fun sync() {
        val current = auth ?: return
        if (!active || SystemClock.elapsedRealtime() < retryAfter) { schedule(); return }
        if (busy) { batchPending = true; return }
        val state = mirror
        val body = JSONObject().put("epoch",state.epoch).put("after",state.cursor)
            .put("changes",JSONArray(state.outbox.take(20).map(Change::wire)))
        busy = true
        timer?.cancel(false)
        network.execute {
            val result = runCatching { request("exchange",current.second,body) }
            worker.execute {
                busy = false
                if (auth != current || !active) { if (batchPending) { batchPending=false; sync() }; return@execute }
                var again = batchPending
                batchPending = false
                result.mapCatching { response ->
                    val page = WatchPage(response,state.epoch,state.cursor,state.outbox.take(20).map { it.operation }.toSet())
                    val epoch = page.epoch
                    val reset = page.reset
                    val sent = page.sent
                    val changed = page.changed
                    val replaced = reset && mirror.epoch.isNotEmpty() && epoch != mirror.epoch
                    val old = mirror
                    mirror = Mirror(epoch,page.cursor,merge(if (reset) emptyList() else old.records,changed),
                        if (replaced) emptyList() else old.outbox.filterNot { it.operation in sent },System.currentTimeMillis())
                    val updated = page.cursor != old.cursor || changed.isNotEmpty() || reset || sent.isNotEmpty()
                    if (updated) persist()
                    val previousProblem = problem
                    problem = when {
                        replaced -> "Hosted watching history was cleared."
                        page.rejected -> "A newer device update was kept."
                        else -> ""
                    }
                    failures = 0
                    retryAfter = 0
                    if (updated || problem != previousProblem) notifyChange()
                    again = again || page.more || mirror.outbox.isNotEmpty()
                }.onFailure {
                    if (it is SyncHttp && it.code == 401) {
                        setEnabled(false)
                        problem = "This device is no longer linked."
                        updateNetworkWatch()
                        notifyChange()
                    } else {
                        problem = when {
                            it is StalledExchange -> "Orbit synchronization made no progress. Retrying later."
                            it is IllegalArgumentException || it is org.json.JSONException -> "Invalid synchronization response. Retrying later."
                            pending > 0 -> "Offline · changes saved on this device."
                            else -> "Waiting for synchronization."
                        }
                        retryAfter = SystemClock.elapsedRealtime() + watchRetryMs(failures++)
                        notifyChange()
                    }
                }
                if (again && retryAfter == 0L && active) sync() else schedule()
            }
        }
    }

    private fun notifyChange() = context.mainExecutor.execute { listeners.forEach { it() } }

    private fun request(path: String, token: String?, body: JSONObject?): JSONObject =
        RequestScope().open(URI.create("$site/api/sync/$path"),7000) { connection ->
            connection.setRequestProperty("Origin",site)
            if (token != null) connection.setRequestProperty("Authorization","Bearer $token")
            if (body != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type","application/json")
                val bytes = body.toString().toByteArray()
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            val code = connection.responseCode
            if (code != 200) throw SyncHttp(code)
            val bytes = connection.inputStream.use { it.readNBytes(128*1024+1) }
            if (bytes.size > 128*1024) throw IOException("Orbit returned too much synchronization data.")
            JSONObject(bytes.toString(Charsets.UTF_8))
        }

    private class SyncHttp(val code: Int) : IOException(when (code) {
        401 -> "This device is no longer linked."
        409 -> "This link code has expired or was already used."
        429 -> "Too many attempts. Try again later."
        else -> "The Orbit synchronization service is unavailable."
    })

    companion object {
        private const val site = "https://orbitmedia.app"
        @Volatile private var instance: WatchingSync? = null
        fun get(context: Context) = instance ?: synchronized(this) {
            instance ?: WatchingSync(context.applicationContext).also { instance=it }
        }

        private fun JSONArray?.objects() = if (this == null) emptyList() else (0 until length()).mapNotNull(::optJSONObject)
        private fun merge(previous: List<WatchRecord>, changes: List<WatchRecord>): List<WatchRecord> {
            if (changes.isEmpty()) return previous
            val next = previous.toMutableList()
            for (record in changes) {
                next.removeAll { (it.key == record.key || it.identity.matches(record.identity)) && it.revision <= record.revision }
                if (next.none { it.key == record.key || it.identity.matches(record.identity) }) next.add(record)
            }
            return next
        }
        private fun randomToken(): String = ByteArray(32).also { SecureRandom().nextBytes(it) }.hex()
        private fun hash(token: String) = MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).hex()
        private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 255) }
    }
}
