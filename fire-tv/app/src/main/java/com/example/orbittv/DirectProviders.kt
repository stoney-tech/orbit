package com.example.orbittv

import android.content.Context
import android.net.Network
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.CancellationException
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal class RequestScope(
    private val network: Network? = null,
    private val openConnection: ((URI) -> HttpURLConnection)? = null,
) {
    var playbackTrace: PlaybackTrace? = null
    var discovery: DiscoveryEvidence? = null
    var verifyPlaybackFile: ((TorBoxFile) -> Boolean)? = null
    @Volatile private var cancelled = false
    @Volatile private var timedOut = false
    private val connections = mutableSetOf<HttpURLConnection>()
    private val cancellationActions = mutableSetOf<() -> Unit>()
    val networkHandle get() = network?.networkHandle
    val usesTestConnection get() = openConnection != null

    fun onCancellation(action: () -> Unit): () -> Unit {
        synchronized(connections) {
            check()
            cancellationActions.add(action)
        }
        return { synchronized(connections) { cancellationActions.remove(action) } }
    }

    fun check() {
        if (cancelled || Thread.currentThread().isInterrupted) throw CancellationException()
        if (timedOut) throw ProviderFailure("The search reached its time limit.", problem = ProviderProblem.TIMEOUT)
    }

    fun child() = RequestScope(network, openConnection).also {
        it.playbackTrace = playbackTrace
        it.discovery = discovery
        it.verifyPlaybackFile = verifyPlaybackFile
    }

    fun cancel() = stop(timedOut = false)

    private fun stop(timedOut: Boolean) {
        val active = synchronized(connections) {
            if (cancelled || this.timedOut) return
            this.timedOut = timedOut
            cancelled = !timedOut
            connections.toList() to cancellationActions.toList()
        }
        // Disconnect may wait for an in-flight read. Never call it on the UI thread.
        if (active.first.isNotEmpty() || active.second.isNotEmpty()) Thread {
            active.second.forEach { runCatching(it) }
            active.first.forEach { runCatching { it.disconnect() } }
        }.start()
    }

    fun <T> limitSearch(milliseconds: Long, search: () -> T): T {
        val limit = after(milliseconds) { stop(timedOut = true) }
        return try { search() } finally { limit.cancel(false) }
    }

    fun after(milliseconds: Long, action: () -> Unit) =
        deadlines.schedule(Runnable(action), milliseconds, TimeUnit.MILLISECONDS)

    fun <T> open(uri: URI, timeout: Int, readTimeout: Int = timeout, block: (HttpURLConnection) -> T): T {
        check()
        val url = uri.toURL()
        val conn = openConnection?.invoke(uri) ?: (network?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
        conn.instanceFollowRedirects = false
        conn.connectTimeout = timeout
        conn.readTimeout = readTimeout
        conn.useCaches = false
        conn.setRequestProperty("Accept-Encoding", "identity")
        synchronized(connections) {
            check()
            connections.add(conn)
        }
        try {
            return block(conn)
        } finally {
            conn.disconnect()
            synchronized(connections) { connections.remove(conn) }
        }
    }

    private companion object {
        val deadlines by lazy {
            ScheduledThreadPoolExecutor(1) { runnable -> Thread(runnable, "Orbit search deadline").apply { isDaemon = true } }
                .apply { removeOnCancelPolicy = true }
        }
    }
}

private fun form(values: Map<String, Any>) = values.entries.joinToString("&") {
    "${URLEncoder.encode(it.key, Charsets.UTF_8.name())}=${URLEncoder.encode(it.value.toString(), Charsets.UTF_8.name())}"
}

private fun InputStream.bounded(): String = use {
    val limit = 4 * 1024 * 1024
    val bytes = it.readUpTo(limit + 1)
    if (bytes.size > limit) throw ProviderFailure("The provider response is too large. Narrow the request.")
    bytes.toString(Charsets.UTF_8)
}

private fun JSONObject.objects(key: String): List<JSONObject> = optJSONArray(key).objects()
private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList()
else (0 until length()).mapNotNull(::optJSONObject)

internal const val flaggedMessage = "Video unavailable. TorBox marked the file as infected or zipped."

internal const val invalidFlagMessage = "Video unavailable. TorBox returned an invalid safety flag."

internal fun flaggedFailure(message: String = flaggedMessage) =
    ProviderFailure(message, problem = if (message == invalidFlagMessage) ProviderProblem.FILE else ProviderProblem.FLAGGED)

// Missing and JSON null mean unscanned. Never coerce strings or numbers to a Boolean.
private fun JSONObject.infectionIssue(field: String): String? {
    if (isNull(field)) return null
    val flag = opt(field)
    return when {
        flag !is Boolean -> invalidFlagMessage
        flag -> flaggedMessage
        else -> null
    }
}

internal fun JSONObject.fileId() = sequenceOf("id", "file_id").map { optLong(it, -1) }.firstOrNull { it >= 0 }

internal data class TorBoxVideos(
    val files: List<TorBoxFile>,
    val flagged: List<TorBoxFile>,
    val issues: Map<TorBoxRef, String>,
    val downloadIssue: String?,
) {
    fun issueFor(match: (TorBoxFile) -> Boolean): String? =
        flagged.firstOrNull(match)?.let { issues[it.ref] }

    fun available(target: TitleIdentity? = null): List<TorBoxFile> {
        fun matches(file: TorBoxFile) = target == null || file.identity?.let(target::playMatch) != null
        if (files.none(::matches)) {
            val issue = issueFor(::matches) ?: downloadIssue?.takeIf { target == null }
            if (issue != null) throw flaggedFailure(issue)
        }
        return files
    }
}

internal data class TorBoxPage(val videos: TorBoxVideos, val hasMore: Boolean, val signature: Int = 0) {
    val files get() = videos.files
}
internal data class TorBoxDownload(val group: TorBoxGroup, val id: Long)

private fun downloadId(row: JSONObject, group: TorBoxGroup) = sequenceOf("id", group.idField, "download_id")
    .map { row.optLong(it, -1) }.firstOrNull { it > 0 } ?: -1L

internal val TorBoxGroup.listEndpoint get() = "$path/mylist"

internal fun TorBoxDownload.readItem(fresh: Boolean, request: (String, Map<String, Any>) -> JSONObject): JSONObject? {
    val reply = try {
        request("${group.path}/myitem", mapOf("id" to id, "files" to true, "bypass_cache" to fresh))
    } catch (failure: ProviderFailure) {
        // The bridge reports HTTP 404 as FILE before decoding the null body.
        if (failure.problem == ProviderProblem.FILE) return null
        throw failure
    }
    if (reply.has("data") && reply.isNull("data")) return null
    return reply.optJSONObject("data")?.takeIf { downloadId(it, group) == id }
        ?: throw ProviderFailure("TorBox returned an incompatible item.", problem = ProviderProblem.INCOMPATIBLE)
}

private fun torData(reply: TorBoxReply): JSONObject {
    val code = reply.code
    if (code == 409) throw ProviderFailure("TorBox already has this download. Check your TorBox library.")
    verifyProviderHttp(Provider.TORBOX.label, code, reply.retryAfterMs)
    val result = reply.payload ?: throw ProviderFailure("TorBox returned an incompatible response.",
        problem = ProviderProblem.INCOMPATIBLE)
    if (!result.optBoolean("success")) {
        throw when (result.optString("error")) {
            "BAD_TOKEN", "NO_AUTH", "AUTH_ERROR", "UNAUTHORIZED" ->
                ProviderFailure("TorBox rejected the API key.", problem = ProviderProblem.AUTHENTICATION)
            "ITEM_NOT_FOUND", "DOWNLOAD_NOT_FOUND", "DOWNLOAD_NOT_CACHED", "FILE_NOT_FOUND" ->
                ProviderFailure("This TorBox file is not ready or has been removed.", problem = ProviderProblem.FILE)
            "DOWNLOAD_TOO_LARGE", "ACTIVE_LIMIT" ->
                ProviderFailure("This download exceeds a TorBox account limit.", problem = ProviderProblem.ACCESS)
            else -> ProviderFailure("TorBox could not complete this operation for your account.")
        }
    }
    return result
}

internal fun DiscoveryReply.torBoxData(stage: DiscoveryStage, reply: TorBoxReply): JSONObject {
    code = reply.code
    val result = torData(reply)
    if (stage == DiscoveryStage.ITEM) {
        kind = when {
            result.optJSONObject("data") != null -> ReplyKind.ITEM
            result.has("data") && result.isNull("data") -> ReplyKind.MISS
            else -> ReplyKind.MALFORMED
        }
    } else {
        page(result.optJSONArray("data")?.length())
    }
    return result
}

// Submission concerns the entire download, even if a flagged member is not a video.
internal fun savedTorBoxFiles(item: JSONObject?, group: TorBoxGroup, account: TorBoxAccount): List<TorBoxFile> {
    if (item == null) return emptyList()
    val issue = item.infectionIssue("is_infected")
        ?: item.objects("files").firstNotNullOfOrNull { it.infectionIssue("infected") }
    if (issue != null) throw flaggedFailure(issue)
    return DirectProviders.torBoxVideos(listOf(item), group, account).available()
}

internal fun TorBoxRef.requireAvailable(account: TorBoxAccount, verifyFile: ((TorBoxFile) -> Boolean)? = null,
                                       read: (String, Map<String, Any>) -> JSONObject) {
    if (account.id != this.account) throw ProviderFailure("This file belongs to another TorBox account.")
    val item = TorBoxDownload(group, download).readItem(true, read)
    if (item != null) {
        val videos = DirectProviders.torBoxVideos(listOf(item), group, account)
        (videos.downloadIssue ?: videos.issues[this])?.let { throw flaggedFailure(it) }
        val matches = videos.files.filter { it.ref == this }
        if (verifyFile == null && matches.isNotEmpty()) return
        // A matching numeric ID cannot override a changed episode, pack member, or conflicting duplicate.
        if (verifyFile != null && matches.singleOrNull()?.let(verifyFile) == true) return
    }
    throw ProviderFailure("This file is no longer available in your TorBox library.", problem = ProviderProblem.FILE)
}

// A device download job can share its parent scope with other transfers.
internal fun RequestScope.withLinkDeadline(limit: Int, action: (RequestScope) -> CdnAddress): CdnAddress {
    val link = child()
    val detach = onCancellation(link::cancel)
    try {
        return link.limitSearch(limit.toLong()) { action(link).also { link.check() } }
    } finally {
        detach()
    }
}

internal fun TorBoxRef.checkedLink(account: TorBoxAccount, verifyFile: ((TorBoxFile) -> Boolean)? = null,
                                  request: (String, Map<String, Any>) -> TorBoxReply): CdnAddress {
    requireAvailable(account, verifyFile) { endpoint, query -> torData(request(endpoint, query)) }
    val values = mapOf(group.idField to download, "file_id" to file)
    val reply = request("${group.path}/requestdl", values)
    val value = if (reply.code in setOf(302, 303, 307, 308)) reply.location else torData(reply).optString("data")
    return validateCdn(value.orEmpty(), account.key)
        ?: throw ProviderFailure("TorBox did not return a trusted download link.")
}

@JvmOverloads
internal fun torBoxStatus(item: JSONObject, group: TorBoxGroup, account: TorBoxAccount,
                          target: TitleIdentity?, evidence: DiscoveryEvidence? = null): TorBoxFileStatus {
    fun incomplete(reason: ItemEvidence): Nothing {
        evidence?.item(reason)
        throw ProviderFailure("TorBox · ${reason.label}. Exact file verification is incomplete.",
            problem = ProviderProblem.INCOMPATIBLE)
    }
    fun unavailable(reason: ItemEvidence): TorBoxFileStatus {
        evidence?.item(reason)
        return TorBoxFileStatus.Unavailable
    }
    fun safety(issue: String?) {
        evidence?.item(if (issue == invalidFlagMessage) ItemEvidence.INVALID_FLAGS else ItemEvidence.FLAGS)
    }
    item.infectionIssue("is_infected")?.let {
        safety(it)
        throw flaggedFailure(it)
    }
    if (item.optBoolean("airlocked")) return unavailable(ItemEvidence.LOCKED)
    if (!item.has("download_finished")) incomplete(ItemEvidence.UNKNOWN_READY)
    if (!item.optBoolean("download_finished")) {
        evidence?.item(ItemEvidence.PENDING)
        return TorBoxFileStatus.Pending
    }
    if (!item.optBoolean("download_present", true)) return unavailable(ItemEvidence.NOT_PRESENT)
    // Never infer a definitive miss from absent or structurally unreadable member metadata.
    // This runs after the bounded read, outside the retry path, and does not trigger another request.
    if (item.isNull("files")) incomplete(ItemEvidence.MISSING_FILES)
    val children = item.optJSONArray("files") ?: incomplete(ItemEvidence.INVALID_FILES)
    if (children.length() == 0) return unavailable(ItemEvidence.EMPTY_FILES)
    val videos = DirectProviders.torBoxVideos(listOf(item), group, account)
    val ready = try {
        videos.available(target)
    } catch (failure: ProviderFailure) {
        safety(failure.message)
        throw failure
    }
    val malformed = (0 until children.length()).any { index ->
        val child = children.optJSONObject(index)
        child == null || child.fileId() == null ||
            child.hasInvalidLabel() || fileLabels.all { (child.opt(it) as? String).isNullOrBlank() }
    }
    if (malformed) {
        if (ready.isEmpty() || target != null && ready.none { it.identity?.let(target::playMatch) == PlayMatch.VERIFIED })
            incomplete(ItemEvidence.INVALID_FILES)
        evidence?.item(ItemEvidence.INVALID_FILES)
    }
    if (videos.issues.isNotEmpty()) safety(videos.issues.values.first())
    if (ready.isEmpty()) {
        if (videos.issues.isNotEmpty()) return TorBoxFileStatus.Unavailable
        return unavailable(ItemEvidence.UNSUPPORTED)
    }
    evidence?.item(ItemEvidence.VIDEO)
    return TorBoxFileStatus.Ready(ready)
}

private val fileLabels = listOf("short_name", "name", "absolute_path")
private fun JSONObject.hasInvalidLabel() = fileLabels.any { !isNull(it) && opt(it) !is String }

// TMDB can include an empty external_ids object alongside a valid top-level identifier.
internal fun resolvedCatalogueImdbId(result: JSONObject): String? {
    fun valid(source: JSONObject?) = (source?.opt("imdb_id") as? String)
        ?.takeIf(imdbPattern::matches)?.lowercase(Locale.ROOT)
    val nested = valid(result.optJSONObject("external_ids"))
    val direct = valid(result)
    if (nested != null && direct != null && nested != direct)
        throw ProviderFailure("TMDB returned conflicting title identifiers.", problem = ProviderProblem.INCOMPATIBLE)
    return nested ?: direct
}

internal fun missingTorBoxItem(newlySubmitted: Boolean): TorBoxFileStatus =
    if (newlySubmitted) TorBoxFileStatus.Pending else TorBoxFileStatus.Unavailable

internal data class TorBoxSearchHit(val download: TorBoxDownload, val torrentHash: String?, val mayMatch: Boolean)
internal data class TorBoxSearchPage(val hits: List<TorBoxSearchHit>, val hasMore: Boolean, val incomplete: Boolean = false)
internal sealed interface TorBoxFileStatus {
    data class Ready(val files: List<TorBoxFile>) : TorBoxFileStatus
    data object Pending : TorBoxFileStatus
    data object Unavailable : TorBoxFileStatus
}
internal data class DiscoveredSource(
    val hash: String,
    val title: String,
    val resolution: String,
    val codec: String,
    val audio: String,
    val bytes: Long?,
    val container: String,
    val cached: Boolean? = null,
    val provider: Provider,
    val identity: TitleIdentity,
    val listing: OrionListingEvidence? = null,
)
internal data class ProviderResults(
    val files: List<TorBoxFile>,
    val sources: List<DiscoveredSource>,
    val warnings: List<String>,
    val identity: TitleIdentity?,
    val searchDetails: List<String> = emptyList(),
    val searchIncomplete: Boolean = false,
)
internal data class ProviderStatus(
    val configured: Boolean, val enabled: Boolean, val time: Long, val latency: Long,
    val lastError: String?, val problem: ProviderProblem?, val failed: Boolean,
)
internal data class ImdbTitle(val name: String, val rating: Double?)
internal data class CatalogueBrowsePage(val titles: List<CatalogueItem>, val hasNext: Boolean)

internal class DirectProviders(
    context: Context,
    private val scope: RequestScope,
) : TorBoxMediaSource {
    private val settings = OrbitLibrary(context).preferences
    private val torBoxRuntime by lazy { AndroidTorBoxRuntime(context) }
    val credentials = ProviderCredentials(context)
    val localTorznab by lazy { LocalTorznab(context, scope) }
    val localDiscovery by lazy { AndroidDiscovery(localTorznab, credentials, settings, scope) }
    private val blenderDiscovery by lazy { BlenderDiscovery(context, scope) }
    override val timeout get() = settings.getInt("provider-timeout", 12).coerceIn(5, 30) * 1000

    fun enabled(provider: Provider) = settings.getBoolean("enabled:${provider.name}", true)
    fun configured(provider: Provider) = enabled(provider) && credentials.configured(provider)

    fun discoveryConfigured(method: ProviderSearchMethod, torznab: OptionalDiscovery?): Boolean = when (method) {
        ProviderSearchMethod.TORZNAB -> torznab?.let { status(it).configured } == true
        ProviderSearchMethod.ORION -> credentials.configured(Provider.ORION)
        ProviderSearchMethod.AVAILABILITY -> availabilityAddress() != null
        ProviderSearchMethod.BLENDER -> ProviderSearchPreferences(settings).enabled(method)
        else -> false
    }

    fun hasDiscoveryConfiguration() = discoveryConfigured(ProviderSearchMethod.ORION, null) ||
        discoveryConfigured(ProviderSearchMethod.AVAILABILITY, null) ||
        discoveryConfigured(ProviderSearchMethod.BLENDER, null) ||
        OptionalDiscovery.entries.any { it != OptionalDiscovery.AVAILABILITY && status(it).configured }

    fun searchStep(method: ProviderSearchMethod, plan: ProviderSearchPreferences, torznab: OptionalDiscovery?,
                   identity: TitleIdentity? = null): SearchStep {
        if (!plan.enabled(method)) return SearchStep(method, SearchAvailability.DISABLED)
        if (method == ProviderSearchMethod.LOCAL) return SearchStep(method, SearchAvailability.READY)
        val provider = if (method == ProviderSearchMethod.ORION) Provider.ORION else Provider.TORBOX
        if (method.externalDiscovery && !discoveryConfigured(method, torznab)) {
            return SearchStep(method, if (method == ProviderSearchMethod.ORION) SearchAvailability.CREDENTIALS_MISSING
                else SearchAvailability.UNCONFIGURED, if (method == ProviderSearchMethod.ORION) "Orion app and user keys" else null)
        }
        if (!enabled(provider)) return SearchStep(method, SearchAvailability.DISABLED, "${provider.label} connection is disabled")
        if (!credentials.configured(provider)) return SearchStep(method, SearchAvailability.CREDENTIALS_MISSING, provider.label)
        if (method == ProviderSearchMethod.TORZNAB && torznab == OptionalDiscovery.SUBSCRIBED_RSS &&
            !localDiscovery.autoRefresh && !localTorznab.hasFeed()) {
            return SearchStep(method, SearchAvailability.UNCONFIGURED, "Refresh this feed in Connections")
        }
        if (method == ProviderSearchMethod.TORZNAB && torznab == OptionalDiscovery.SUBSCRIBED_RSS &&
            !localTorznab.hasFeed() && !localDiscovery.autoRefresh) {
            return SearchStep(method, SearchAvailability.UNCONFIGURED, "Refresh the subscribed feed")
        }
        if (method == ProviderSearchMethod.AVAILABILITY && identity != null && identity.imdb?.matches(imdbPattern) != true) {
            return SearchStep(method, SearchAvailability.UNSUPPORTED, "This source needs an IMDb title ID")
        }
        if (method == ProviderSearchMethod.BLENDER && identity != null &&
            (identity.season != null || identity.episode != null || identity.year == null)) {
            return SearchStep(method, SearchAvailability.UNSUPPORTED, "Blender movies require a film title and release year")
        }
        return SearchStep(method, SearchAvailability.READY)
    }

    fun blenderReferences(identity: TitleIdentity): PublisherResults = blenderDiscovery.search(identity)

    fun torznabConnection() = ProviderSearchPreferences(settings).torznabConnection { status(it).configured }

    private fun torBox(): TorBoxAccount {
        if (!enabled(Provider.TORBOX)) throw ProviderFailure("Enable TorBox in Settings.", problem = ProviderProblem.CONFIGURATION)
        return credentials.torBox()
            ?: throw ProviderFailure("Connect TorBox in Settings.", problem = ProviderProblem.CONFIGURATION)
    }

    fun connectTorBox(key: String, save: Boolean = true) {
        val result = torRequest("user/me", requireKey(key))
        val account = result.optJSONObject("data")?.optLong("id", -1)?.takeIf { it > 0 }
            ?: throw recordFailure(Provider.TORBOX.name,
                ProviderFailure("TorBox did not return an account ID.", problem = ProviderProblem.INCOMPATIBLE))
        scope.check()
        if (save) credentials.save(TorBoxAccount(account, key))
        else if (credentials.torBox()?.id != account) throw recordFailure(Provider.TORBOX.name,
            ProviderFailure("Reconnect the TorBox account in Settings.", problem = ProviderProblem.AUTHENTICATION))
    }

    fun connectOrion(app: String, user: String, save: Boolean = true) {
        val account = OrionAccount(requireKey(app), requireKey(user))
        orionRequest(account, mapOf("mode" to "user", "action" to "retrieve"))
        scope.check()
        if (save) credentials.save(account)
    }

    fun testSaved(provider: Provider) {
        when (provider) {
            Provider.TORBOX -> connectTorBox(
                credentials.torBox()?.key ?: throw ProviderFailure("Connect TorBox in Settings."), false)
            Provider.ORION -> {
                val account = credentials.orion() ?: throw ProviderFailure("Connect Orion in Settings.")
                connectOrion(account.appKey, account.userKey, false)
            }
            Provider.TMDB -> connectTmdb(credentials.tmdb() ?: throw ProviderFailure("Connect TMDB in Settings."), false)
            Provider.IMDB -> connectImdb(credentials.imdb() ?: throw ProviderFailure("Connect IMDb in Settings."), false)
        }
    }

    fun connectImdb(account: ImdbAccount, save: Boolean = true) {
        ImdbRequest.validate(account)
        // IMDb documents this title as the access test for its Graph API.
        imdbTitle("tt0133093", account) ?: throw ProviderFailure("IMDb did not return the test title. Check your API subscription.")
        scope.check()
        if (save) credentials.save(account)
    }

    fun lookupImdb(id: String): ImdbTitle? {
        if (!imdbPattern.matches(id) || !configured(Provider.IMDB)) return null
        return credentials.imdb()?.let { imdbTitle(id, it) }
    }

    private fun imdbTitle(id: String, account: ImdbAccount): ImdbTitle? = imdbQuery(
        "title(id: \"${id.lowercase(Locale.ROOT)}\") { titleText { text } ratingsSummary { aggregateRating } }",
        account,
    ).optJSONObject("title")?.let { title ->
        val name = safeText(title.optJSONObject("titleText")?.optString("text").orEmpty(), account.apiKey, 180)
            .takeIf { it.isNotBlank() && !it.contains(account.secretAccessKey) &&
                (account.sessionToken.isEmpty() || !it.contains(account.sessionToken)) } ?: return@let null
        val rating = title.optJSONObject("ratingsSummary")?.optDouble("aggregateRating")?.takeIf { it in 0.0..10.0 }
        ImdbTitle(name, rating)
    }

    fun imdbRatings(ids: Collection<String>): Map<String, Double> {
        if (!configured(Provider.IMDB)) return emptyMap()
        val account = credentials.imdb() ?: return emptyMap()
        val titles = ids.filter(imdbPattern::matches).distinct().take(8)
        if (titles.isEmpty()) return emptyMap()
        val fields = titles.mapIndexed { index, id ->
            "item$index: title(id: \"${id.lowercase(Locale.ROOT)}\") { ratingsSummary { aggregateRating } }"
        }.joinToString(" ")
        val data = imdbQuery(fields, account)
        return titles.mapIndexedNotNull { index, id ->
            data.optJSONObject("item$index")?.optJSONObject("ratingsSummary")?.optDouble("aggregateRating")
                ?.takeIf { it in 0.0..10.0 }?.let { id to it }
        }.toMap()
    }

    private fun imdbQuery(fields: String, account: ImdbAccount): JSONObject = tracked(Provider.IMDB) {
        val body = JSONObject().put("query", "query { $fields }").toString()
        scope.open(ImdbRequest.endpoint, timeout) { connection ->
            ImdbRequest.headers(account, body.toByteArray(), java.time.Instant.now()).forEach { (name, value) ->
                connection.setRequestProperty(name, value)
            }
            writeBody(connection, body, "application/json")
            checkStatus(Provider.IMDB, connection.responseCode)
            val response = JSONObject(connection.inputStream.bounded())
            if ((response.optJSONArray("errors")?.length() ?: 0) > 0) {
                throw ProviderFailure("IMDb rejected the query. Check your API key and subscription access.")
            }
            response.optJSONObject("data") ?: JSONObject()
        }
    }

    fun connectTmdb(token: String, save: Boolean = true) {
        tmdbRequest("configuration", requireKey(token))
        scope.check()
        if (save) credentials.saveTmdb(token)
    }

    fun importOrbitKeys(keys: ImportedProviderKeys): ProviderImportResult {
        val messages = keys.standard.map { (provider, key) ->
            scope.check()
            if (credentials.configured(provider)) return@map "${provider.label} · existing credentials kept"
            try {
                when (provider) {
                    Provider.TORBOX -> connectTorBox(key)
                    Provider.TMDB -> connectTmdb(key)
                    Provider.IMDB -> credentials.saveImdbImportedKey(key)
                    Provider.ORION -> return@map "Orion requires the native application key."
                }
                if (provider == Provider.IMDB) "IMDb API key imported · AWS credentials still needed"
                else "${provider.label} · connected"
            } catch (failure: ProviderFailure) {
                "${provider.label} · ${failure.message}"
            }
        }
        scope.check()
        return keys.finish(messages, credentials.configured(Provider.ORION))
    }

    fun catalogue(term: String): List<CatalogueItem> {
        if (!configured(Provider.TMDB)) return emptyList()
        val token = credentials.tmdb() ?: return emptyList()
        val imdb = term.takeIf(imdbPattern::matches)
        val result = if (imdb != null) tmdbRequest("find/$imdb", token, mapOf("external_source" to "imdb_id"))
            else tmdbRequest("search/multi", token, mapOf("query" to term, "include_adult" to false))
        val rows = if (imdb != null) result.objects("movie_results").map { it.put("media_type", "movie") } +
            result.objects("tv_results").map { it.put("media_type", "tv") } else result.objects("results")
        return catalogueItems(rows, token)
    }

    fun discoverCatalogue(series: Boolean, genre: Int? = null): List<CatalogueItem> {
        if (!configured(Provider.TMDB)) return emptyList()
        val token = credentials.tmdb() ?: return emptyList()
        val type = if (series) "tv" else "movie"
        val result = requestCataloguePage(type, token, genre, page = 1)
        return catalogueItems(result.objects("results").map { it.put("media_type", type) }, token)
    }

    fun discoverCataloguePage(series: Boolean, genre: Int?, page: Int): CatalogueBrowsePage {
        require(page in 1..maxTmdbCataloguePage)
        require(genre == null || genre > 0)
        val token = if (configured(Provider.TMDB)) credentials.tmdb() else null
        if (token == null) throw ProviderFailure("Connect TMDB in Settings to browse titles.",
            problem = ProviderProblem.CONFIGURATION)
        val type = if (series) "tv" else "movie"
        val result = requestCataloguePage(type, token, genre, page)
        val rows = result.optJSONArray("results")
        val totalPages = result.optInt("total_pages", -1)
        if (rows == null || totalPages < 0 || (result.has("page") && result.optInt("page", -1) != page)) {
            throw ProviderFailure("TMDB returned an invalid catalogue page.", problem = ProviderProblem.INCOMPATIBLE)
        }
        val titles = catalogueItems(rows.objects().map { it.put("media_type", type) }, token, tmdbCataloguePageSize)
        val hasNext = page < maxTmdbCataloguePage && page < totalPages
        return CatalogueBrowsePage(titles, hasNext)
    }

    private fun requestCataloguePage(type: String, token: String, genre: Int?, page: Int): JSONObject =
        tmdbRequest("discover/$type", token, buildMap {
            put("include_adult", false)
            put("sort_by", "popularity.desc")
            if (genre != null) put("with_genres", genre)
            if (page > 1) put("page", page)
        })

    fun trendingCatalogue(): List<CatalogueItem> {
        if (!configured(Provider.TMDB)) return emptyList()
        val token = credentials.tmdb() ?: return emptyList()
        return catalogueItems(tmdbRequest("trending/all/week", token).objects("results"), token)
    }

    fun artworkForVideo(identity: VideoIdentity): CatalogueItem? {
        val token = credentials.tmdb() ?: return null
        val series = identity.season != null || identity.episode != null || identity.seasons.isNotEmpty()
        val id = identity.tmdb
        if (id != null) {
            val type = if (series) "tv" else "movie"
            val details = tmdbRequest("$type/$id", token)
            if (details.optLong("id") != id) return null
            return catalogueItems(listOf(details.put("media_type", type)), token).singleOrNull()
        }
        val candidates = catalogue(identity.imdb ?: identity.title)
        return candidates.filter { item ->
            item.series == series && (identity.imdb != null ||
                ((identity.year == null || item.year == identity.year) && lookupTitle(item.title) == lookupTitle(identity.title)))
        }.singleOrNull()
    }

    fun catalogueParentSeries(identity: VideoIdentity): Pair<CatalogueItem, CatalogueDetails> {
        val token = credentials.tmdb() ?: throw ProviderFailure("Connect TMDB in Settings to browse episodes.")
        val imdb = identity.imdb?.takeIf(imdbPattern::matches)
        if (identity.tmdb == null && imdb == null && identity.year == null) {
            throw ProviderFailure("The saved episode is missing a verified series identity.")
        }
        var fromEpisode = false
        val seriesId = identity.tmdb ?: if (imdb != null) {
            val found = tmdbRequest("find/$imdb", token, mapOf("external_source" to "imdb_id"))
            val shows = found.objects("tv_results").mapNotNull { it.optLong("id", -1).takeIf { id -> id > 0 } }.distinct()
            if (shows.isNotEmpty()) shows.singleOrNull() else {
                val parent = found.objects("tv_episode_results").filter { row ->
                    identity.season != null && identity.episode != null &&
                        row.optInt("season_number", -1) == identity.season && row.optInt("episode_number", -1) == identity.episode
                }.mapNotNull { it.optLong("show_id", -1).takeIf { id -> id > 0 } }.distinct().singleOrNull()
                fromEpisode = parent != null
                parent
            }
        } else artworkForVideo(identity.copy(imdb = null))?.takeIf { it.series }?.id
        if (seriesId == null || seriesId <= 0) throw ProviderFailure("TMDB could not identify the parent series.")
        val response = requestTitleDetails("tv/$seriesId", seriesId, true, token)
        val item = catalogueItems(listOf(response.put("media_type", "tv")), token).singleOrNull()
            ?: throw ProviderFailure("TMDB did not return the parent series.")
        val details = titleDetails(response, true, token)
        if (imdb != null && !fromEpisode && imdb != details.imdb) {
            throw ProviderFailure("TMDB could not verify the parent series for this episode.")
        }
        return item to details
    }

    fun rankedCatalogue(rank: NetflixRank): List<CatalogueItem> {
        if (!configured(Provider.TMDB)) return emptyList()
        val token = credentials.tmdb() ?: return emptyList()
        val type = if (rank.series) "tv" else "movie"
        fun candidates(query: String): List<CatalogueItem> {
            val result = tmdbRequest("search/$type", token, mapOf("query" to query, "include_adult" to false))
            val rows = result.optJSONArray("results") ?: throw ProviderFailure("TMDB returned incomplete ranked-title results.")
            return catalogueItems(rows.objects().map { it.put("media_type", type) }, token, tmdbCataloguePageSize)
        }
        val primary = candidates(rank.title)
        val literal = rank.exactMatches(primary)
        val alias = rank.catalogueAliasQuery
        val sameEditionCandidates = if (alias == null) literal else {
            // Keep typed alternatives for the existing edition check. Use one fallback query when the
            // editorial wording only found aliases or no matches. No branches affect ordinary Search.
            val results = if (literal.isEmpty()) primary + candidates(alias) else primary
            literal + rank.exactAliasMatches(results)
        }
        val exact = sameEditionCandidates.distinctBy(CatalogueItem::route)
        if (exact.size < 2) return exact
        val streaming = try {
            exact.filter { candidate ->
                scope.check()
                val us = tmdbRequest("${candidate.route}/watch/providers", token)
                    .optJSONObject("results")?.optJSONObject("US")
                listOf("flatrate", "ads").any { category ->
                    us?.objects(category).orEmpty().any { provider ->
                        provider.optString("provider_name") in setOf("Netflix", "Netflix Standard with Ads")
                    }
                }
            }
        } catch (_: ProviderFailure) {
            return exact
        }
        return streaming.ifEmpty { exact }
    }

    fun catalogueGenres(series: Boolean): List<CatalogueGenre> {
        if (!configured(Provider.TMDB)) return emptyList()
        val token = credentials.tmdb() ?: return emptyList()
        val type = if (series) "tv" else "movie"
        return tmdbRequest("genre/$type/list", token).objects("genres").mapNotNull { row ->
            val id = row.optInt("id").takeIf { it > 0 } ?: return@mapNotNull null
            val name = safeText(row.optString("name"), token, 80).takeIf(String::isNotBlank) ?: return@mapNotNull null
            CatalogueGenre(id, name, series)
        }.distinctBy(CatalogueGenre::id)
    }

    fun catalogueGenresFor(identity: VideoIdentity): Set<Int> {
        if (!configured(Provider.TMDB)) return emptySet()
        val token = credentials.tmdb() ?: return emptySet()
        val series = identity.season != null || identity.episode != null || identity.seasons.isNotEmpty()
        val itemId = identity.tmdb ?: identity.imdb?.let { id -> catalogue(id).singleOrNull { it.series == series }?.id }
            ?: return emptySet()
        val type = if (series) "tv" else "movie"
        val result = tmdbRequest("$type/$itemId", token)
        return result.objects("genres").mapNotNull { it.optInt("id").takeIf { id -> id > 0 } }
            .toSet().takeIf { result.optLong("id") == itemId }.orEmpty()
    }

    private fun catalogueItems(rows: List<JSONObject>, token: String, limit: Int = 12): List<CatalogueItem> =
        rows.filterNot { it.optBoolean("adult") }.mapNotNull { row ->
            val type = row.optString("media_type").takeIf { it in setOf("movie", "tv") } ?: return@mapNotNull null
            val id = row.optLong("id").takeIf { it > 0 } ?: return@mapNotNull null
            val title = safeText(row.optString(if (type == "tv") "name" else "title"), token, 180)
                .takeIf(String::isNotBlank) ?: return@mapNotNull null
            val description = safeText(row.optString("overview"), token, 2000)
            val year = row.optString(if (type == "tv") "first_air_date" else "release_date").take(4).toIntOrNull()
            val image = row.optString("backdrop_path").takeIf { it.matches(Regex("/[a-zA-Z0-9_-]+[.](jpg|png)")) }
            val poster = row.optString("poster_path").takeIf { it.matches(Regex("/[a-zA-Z0-9_-]+[.](jpg|png)")) }
            val genreArray = row.optJSONArray("genre_ids")
            val genreIds = if (genreArray == null) emptySet() else (0 until genreArray.length())
                .mapNotNull { genreArray.optInt(it).takeIf { id -> id > 0 } }.toSet()
            CatalogueItem(id, type == "tv", title, description, year, image, poster, genreIds).apply {
                originalTitle = safeText(row.optString(if (type == "tv") "original_name" else "original_title"), token, 180)
                    .takeIf { it.isNotBlank() && it != title }
            }
        }.distinctBy(CatalogueItem::route).take(limit)

    fun catalogueImdbId(item: CatalogueItem): String? {
        val token = credentials.tmdb() ?: throw ProviderFailure("Connect TMDB in Settings.")
        val result = tmdbRequest(item.route, token, mapOf("append_to_response" to "external_ids"))
        if (result.optLong("id", -1) != item.id) throw ProviderFailure("TMDB returned a different title.")
        return resolvedCatalogueImdbId(result)
    }

    fun catalogueDetails(item: CatalogueItem): CatalogueDetails {
        val token = credentials.tmdb() ?: throw ProviderFailure("Connect TMDB in Settings.")
        return titleDetails(requestTitleDetails(item.route, item.id, item.series, token), item.series, token)
    }

    private fun requestTitleDetails(route: String, id: Long, series: Boolean, token: String): JSONObject {
        val certification = if (series) "content_ratings" else "release_dates"
        val result = tmdbRequest(route, token, mapOf(
            "append_to_response" to "external_ids,images,credits,$certification",
            "include_image_language" to "en,null",
        ))
        if (result.optLong("id", -1) != id) throw ProviderFailure("TMDB returned a different title.")
        return result
    }

    private fun titleDetails(result: JSONObject, series: Boolean, token: String): CatalogueDetails {
        val certification = if (series) "content_ratings" else "release_dates"
        val imdb = resolvedCatalogueImdbId(result)
        val seasons = result.objects("seasons").mapNotNull { row ->
            val number = row.optInt("season_number", -1).takeIf { it >= 0 } ?: return@mapNotNull null
            number to safeText(row.optString("name").takeUnless { row.isNull("name") }.orEmpty(), token, 100)
        }.distinctBy { it.first }.toMap()
        fun image(path: String) = path.takeIf { it.matches(Regex("/[a-zA-Z0-9_-]+[.](jpg|png)")) }
        fun names(rows: List<JSONObject>, key: String = "name") = rows.mapNotNull {
            safeText(it.optString(key), token, 80).takeIf(String::isNotBlank)
        }.distinct().take(8)
        val images = result.optJSONObject("images")
        val backdrop = images?.objects("backdrops")?.firstNotNullOfOrNull {
            if (it.isNull("iso_639_1")) image(it.optString("file_path")) else null
        }
        val logo = images?.objects("logos")?.sortedByDescending { it.optString("iso_639_1") == "en" }
            ?.firstNotNullOfOrNull { image(it.optString("file_path")) }
        val us = result.optJSONObject(certification)?.objects("results")?.firstOrNull { it.optString("iso_3166_1") == "US" }
        val rating = if (series) us?.optString("rating") else us?.objects("release_dates")
            ?.firstNotNullOfOrNull { it.optString("certification").takeIf(String::isNotBlank) }
        val crew = result.optJSONObject("credits")
        return CatalogueDetails(imdb, seasons.keys.toList(), safeText(result.optString("overview"), token, 6000),
            backdrop ?: image(result.optString("backdrop_path")), logo,
            result.optInt("runtime").takeIf { it in 1..600 }, names(result.objects("genres")),
            rating?.let { safeText(it, token, 12).takeIf(String::isNotBlank) },
            names(crew?.objects("cast").orEmpty()),
            names(if (series) result.objects("created_by") else crew?.objects("crew").orEmpty()
                .filter { it.optString("job") == "Director" }), seasonNames = seasons)
    }

    fun catalogueEpisodes(item: CatalogueItem, season: Int): List<CatalogueEpisode> {
        require(item.series && season >= 0)
        val token = credentials.tmdb() ?: throw ProviderFailure("Connect TMDB in Settings.")
        val result = tmdbRequest("${item.route}/season/$season", token)
        if (result.optInt("season_number", -1) != season) throw ProviderFailure("TMDB returned a different season.")
        val today = java.time.LocalDate.now()
        return result.objects("episodes").filter { it.optLong("show_id", item.id) == item.id &&
            it.optInt("season_number", -1) == season }.mapNotNull { row ->
            val number = row.optInt("episode_number", -1).takeIf { it > 0 } ?: return@mapNotNull null
            val date = runCatching { java.time.LocalDate.parse(row.optString("air_date")) }.getOrNull()
            val still = row.optString("still_path").takeIf { it.matches(Regex("/[a-zA-Z0-9_-]+[.](jpg|png)")) }
            CatalogueEpisode(number, safeText(row.optString("name"), token, 180), date != null && date <= today,
                still, row.optInt("runtime").takeIf { it in 1..600 },
                safeText(row.optString("overview"), token, 1600))
        }.distinctBy(CatalogueEpisode::number).take(120)
    }

    private fun tmdbRequest(endpoint: String, token: String, query: Map<String, Any> = emptyMap()): JSONObject =
        tracked(Provider.TMDB) {
            val legacy = token.matches(Regex("[a-fA-F0-9]{32}"))
            val args = if (legacy) query + ("api_key" to token) else query
            scope.open(URI("https://api.themoviedb.org/3/$endpoint?${form(args)}"), timeout) { conn ->
                if (!legacy) conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Accept", "application/json")
                checkStatus(Provider.TMDB, conn.responseCode)
                JSONObject(conn.inputStream.bounded())
            }
        }

    fun browse(group: TorBoxGroup, page: Int): TorBoxPage = browse(group, page, torBox())

    private fun browse(group: TorBoxGroup, page: Int, account: TorBoxAccount, fresh: Boolean = false,
                       requestTimeout: Int = timeout, requestScope: RequestScope = scope,
                       readTimeout: Int = requestTimeout): TorBoxPage {
        val options = mutableMapOf<String, Any>("offset" to page.coerceAtLeast(0) * pageSize, "limit" to pageSize, "files" to true)
        if (fresh) options["bypass_cache"] = true
        val diagnostic = torLibraryStatusId(group)
        val response = torRequest(group.listEndpoint, account.key, options, requestTimeout = requestTimeout,
            requestScope = requestScope, diagnostic = diagnostic, readTimeout = readTimeout)
        val rows = response.optJSONArray("data")
            ?: throw recordFailure(diagnostic, ProviderFailure(
                "TorBox did not return a library for ${group.label.lowercase()}.", problem = ProviderProblem.INCOMPATIBLE))
        val items = rows.objects()
        val signature = items.map { downloadId(it, group) }.hashCode()
        return TorBoxPage(torBoxVideos(items, group, account), rows.length() >= pageSize, signature)
    }

    fun savedDownloadFiles(id: Long): List<TorBoxFile> {
        val account = torBox()
        val item = TorBoxDownload(TorBoxGroup.TORRENTS, id).readItem(true) { endpoint, query ->
            torRequest(endpoint, account.key, query)
        }
        return savedTorBoxFiles(item, TorBoxGroup.TORRENTS, account)
    }

    fun checkBeforePublish(ref: TorBoxRef) {
        val account = torBox()
        ref.requireAvailable(account) { endpoint, query -> torRequest(endpoint, account.key, query) }
        scope.check()
    }

    fun searchDownloads(identity: TitleIdentity, page: Int, policy: TorBoxSearchPolicy, deadline: Long): TorBoxSearchPage {
        val query = accountSearchQuery(identity)
        if (query.isEmpty()) return TorBoxSearchPage(emptyList(), false)
        val limit = 30
        val account = torBox()
        val response = retryTorBoxRead("account API search", scope, policy, deadline) { connect, read ->
            torRequest("downloads/search", account.key,
                mapOf("query" to query, "offset" to page * limit, "limit" to limit, "files" to true),
                requestTimeout = connect, diagnostic = torApiSearchStatusId, readTimeout = read)
        }
        val rows = response.optJSONArray("data") ?: throw recordFailure(torApiSearchStatusId,
            ProviderFailure("TorBox API search returned an incompatible result.", problem = ProviderProblem.INCOMPATIBLE))
        val hits = rows.objects().mapNotNull { item ->
            val group = when (item.optString("download_type")) {
                "torrent" -> TorBoxGroup.TORRENTS
                "usenet" -> TorBoxGroup.USENET
                "webdl" -> TorBoxGroup.WEB
                else -> return@mapNotNull null
            }
            val id = downloadId(item, group).takeIf { it > 0 } ?: return@mapNotNull null
            val hash = item.optString("hash").lowercase(Locale.ROOT)
                .takeIf { group == TorBoxGroup.TORRENTS && torrentHash.matches(it) }
            val listed = item.optJSONArray("files")
            val pending = item.has("download_finished") && !item.optBoolean("download_finished") ||
                item.optDouble("progress") < 1.0
            val fileHints = if (listed == null || pending) emptyList() else
                torBoxVideos(listOf(item), group, account, hints = true).files
            // Keep missing, partial and pending metadata eligible for an authoritative per-ID check.
            // Known attachments such as subtitles do not make an otherwise complete file list ambiguous.
            val mayMatch = fileHints.isEmpty() || listed == null ||
                fileHints.any { file -> file.identity?.let {
                    identity.season != null && it.season == null || identity.playMatch(it) != null
                } ?: true } ||
                (fileHints.size < listed.length() && fileHints.size + listed.objects().count(::torBoxSidecar) != listed.length())
            TorBoxSearchHit(TorBoxDownload(group, id), hash, mayMatch)
        }
        scope.discovery?.accountHints(hits.count { !it.mayMatch })
        return TorBoxSearchPage(hits, rows.length() >= limit, incomplete = hits.size != rows.length())
    }

    fun fileStatus(download: TorBoxDownload, policy: TorBoxSearchPolicy, deadline: Long,
                   newlySubmitted: Boolean = false, target: TitleIdentity? = null): TorBoxFileStatus {
        val account = torBox()
        val group = download.group
        val item = retryTorBoxRead("file availability", scope, policy, deadline) { connect, read ->
            download.readItem(fresh = true) { endpoint, query ->
                torRequest(endpoint, account.key, query, requestTimeout = connect, readTimeout = read)
            }
        } ?: return missingTorBoxItem(newlySubmitted).also {
            scope.discovery?.item(if (newlySubmitted) ItemEvidence.PENDING else ItemEvidence.MISSING_ITEM)
        }
        return torBoxStatus(item, group, account, target, scope.discovery).also { status ->
            if (BuildConfig.MEMBER_REVIEW && target != null && status is TorBoxFileStatus.Ready)
                FireTvReview.members(target, item, status.files)
        }
    }

    fun orionSources(identity: TitleIdentity?): ProviderResults {
        if (identity == null || !configured(Provider.ORION)) {
            return ProviderResults(emptyList(), emptyList(), emptyList(), identity)
        }
        var search: OrionSearch? = null
        val result = discoverSources(identity) { searchOrion(identity).also { search = it }.sources }
        return result.copy(searchDetails = search?.details.orEmpty(), searchIncomplete = search?.incomplete == true)
    }

    fun optionalSources(identity: TitleIdentity, source: OptionalDiscovery): ProviderResults =
        if (source == OptionalDiscovery.AVAILABILITY) torBoxSources(identity)
        else discoverSources(identity) {
            val references = torznabReferences(identity, source)
            when {
                references.isNotEmpty() -> references
                source == OptionalDiscovery.LOCAL_TORZNAB -> localLiveReferences(identity)
                source == OptionalDiscovery.SUBSCRIBED_RSS && localDiscovery.refreshFeed(manual = false) ->
                    torznabReferences(identity, source)
                else -> references
            }
        }

    fun torznabReferences(identity: TitleIdentity, source: OptionalDiscovery): List<DiscoveredSource> = when (source) {
        OptionalDiscovery.LOCAL_TORZNAB -> tracked(source.name, source.label) {
            localTorznab.references(identity).mapNotNull { discoveryReference(identity, it.hash, it.title, it.bytes) }
        }
        OptionalDiscovery.IMPORTED_CATALOGUE -> tracked(source.name, source.label) {
            localTorznab.importedReferences(identity).mapNotNull { discoveryReference(identity, it.hash, it.title, it.bytes) }
        }
        OptionalDiscovery.SUBSCRIBED_RSS ->
            localTorznab.feedReferences(identity).mapNotNull { discoveryReference(identity, it.hash, it.title, it.bytes) }
        OptionalDiscovery.DIRECT_TORZNAB -> localLiveReferences(identity)
        OptionalDiscovery.REMOTE_TORZNAB -> credentials.hostedTorznab()?.let { endpoint ->
            val qualifier = identity.season?.let { "S%02dE%02d".format(Locale.ROOT, it, identity.episode) }
                ?: identity.year?.toString()
            val query = listOfNotNull(identity.title, qualifier).joinToString(" ")
            val torBoxKey = credentials.torBox()?.key.orEmpty()
            hostedTorznabFeed(endpoint, "search", query.take(220)).mapNotNull { row ->
                discoveryReference(identity, row.hash, row.title, row.bytes, torBoxKey, endpoint.key)
            }
        }.orEmpty()
        OptionalDiscovery.PAIRED_TORZNAB -> credentials.torznabComputer()?.let { computer ->
            val key = torBox().key
            pairedTorznabRows(computer, identity).mapNotNull { row ->
                discoveryReference(identity, row.optString("hash"), row.optString("title"),
                    row.optLong("size", -1).takeIf { it > 0 }, key, computer.token)
            }
        }.orEmpty()
        OptionalDiscovery.AVAILABILITY -> error("Torznab connection required")
    }

    fun localLiveReferences(identity: TitleIdentity): List<DiscoveredSource> = localDiscovery.liveReferences(identity)
        .asSequence().mapNotNull { discoveryReference(identity, it.hash, it.title, it.bytes) }
        .distinctBy(DiscoveredSource::hash).take(60).toList()

    private fun pairedTorznabRows(computer: MusicComputer, identity: TitleIdentity): List<JSONObject> {
        val source = OptionalDiscovery.PAIRED_TORZNAB
        val options = mutableMapOf<String, Any>("title" to identity.title)
        identity.year?.let { options["year"] = it }
        identity.season?.let { options["season"] = it }
        identity.episode?.let { options["episode"] = it }
        val uri = URI("https://${computer.host}:${computer.port}/lookup?${form(options)}")
        return tracked(source.name, source.label) {
            scope.open(uri, minOf(timeout, 8_000)) { raw ->
                val connection = raw as javax.net.ssl.HttpsURLConnection
                computer.authenticateTorznab(connection)
                verifyProviderHttp(source.label, connection.responseCode)
                val rows = JSONObject(connection.inputStream.bounded()).optJSONArray("results")
                    ?: throw ProviderFailure("The paired Torznab computer returned an incompatible response.",
                        problem = ProviderProblem.INCOMPATIBLE)
                (0 until minOf(rows.length(), 30)).mapNotNull(rows::optJSONObject)
            }
        }
    }

    fun torBoxSources(identity: TitleIdentity): ProviderResults = discoverSources(identity) {
        if (!configured(Provider.TORBOX)) return@discoverSources emptyList()
        val base = availabilityAddress() ?: return@discoverSources emptyList()
        val key = torBox().key
        availabilityRows(base, identity).mapNotNull { row ->
            val title = sequenceOf("raw_title", "name").mapNotNull { row.opt(it) as? String }
                .firstOrNull(String::isNotBlank) ?: return@mapNotNull null
            discoveryReference(identity, row.optString("hash"), title,
                row.optLong("size", -1).takeIf { it > 0 }, key)
        }
    }

    private fun availabilityAddress() =
        torBoxAvailabilityBase(settings.getString("torbox-availability-base", "").orEmpty())

    private fun availabilityRows(base: URI, identity: TitleIdentity): List<JSONObject> {
        val source = OptionalDiscovery.AVAILABILITY
        val imdb = identity.imdb?.lowercase(Locale.ROOT)?.takeIf(imdbPattern::matches)
            ?: throw ProviderFailure("An IMDb title ID is needed for this availability service.",
                problem = ProviderProblem.CONFIGURATION)
        val options = mutableMapOf<String, Any>("metadata" to false, "check_cache" to false, "check_owned" to false)
        identity.season?.let { options["season"] = it }
        identity.episode?.let { options["episode"] = it }
        val address = URI(base.toASCIIString().trimEnd('/') + "/torrents/$imdb?${form(options)}")
        return tracked(source.name, source.label) {
            scope.open(address, minOf(timeout, 8_000)) { connection ->
                connection.setRequestProperty("Accept", "application/json")
                val code = connection.responseCode
                scope.playbackTrace?.stage("${source.label} HTTP $code")
                verifyProviderHttp(source.label, code)
                val response = JSONObject(connection.inputStream.bounded())
                if (!response.optBoolean("success", true)) {
                    throw ProviderFailure("${source.label} could not complete the request.")
                }
                val data = response.optJSONObject("data")
                val rows = data?.optJSONArray("torrents")
                if (rows == null && (data == null || !data.has("torrents") || !data.isNull("torrents"))) {
                    throw ProviderFailure("${source.label} did not return a TorBox-compatible response.",
                        problem = ProviderProblem.INCOMPATIBLE)
                }
                (0 until minOf(rows?.length() ?: 0, 100)).mapNotNull { rows?.optJSONObject(it) }
            }
        }
    }

    private fun hostedTorznabFeed(endpoint: TorznabEndpoint, action: String, query: String = ""): List<TorznabReference> {
        val source = OptionalDiscovery.REMOTE_TORZNAB
        val options = linkedMapOf("t" to action)
        if (endpoint.key.isNotEmpty()) options["apikey"] = endpoint.key
        if (query.isNotBlank()) options["q"] = query
        if (action == "search") options["limit"] = "40"
        val uri = URI(endpoint.url.toASCIIString() + "?" + form(options))
        return tracked(source.name, source.label) {
            scope.open(uri, minOf(timeout, 8_000)) { connection ->
                connection.setRequestProperty("Accept", "application/rss+xml, application/xml")
                verifyProviderHttp(source.label, connection.responseCode)
                readTorznabFeed(connection.inputStream.bounded(), capabilities = action == "caps")
            }
        }
    }

    fun testHostedTorznab(endpoint: TorznabEndpoint) {
        hostedTorznabFeed(endpoint, "caps")
        hostedTorznabFeed(endpoint, "search", "Orbit connectivity check")
    }

    fun testAvailability(base: URI, imdb: String) {
        availabilityRows(base, TitleIdentity("Availability test", null, null, null, imdb))
    }

    fun testPairedTorznab(computer: MusicComputer) {
        pairedTorznabRows(computer, TitleIdentity("Orbit connectivity check", null, null, null, null))
    }

    private fun discoveryReference(identity: TitleIdentity, rawHash: String, rawTitle: String, size: Long?,
                                   vararg secrets: String): DiscoveredSource? {
        val hash = rawHash.lowercase(Locale.ROOT).takeIf(torrentHash::matches) ?: return null
        val name = safeLabel(rawTitle, *secrets)
        val identified = fileIdentity(name) ?: return null
        if (identity.playMatch(identified) == null) return null
        return DiscoveredSource(hash, name, resolutionTag(name).orEmpty(), "", "", size, "",
            provider = Provider.TORBOX, identity = identity)
    }

    private fun discoverSources(identity: TitleIdentity, search: () -> List<DiscoveredSource>): ProviderResults {
        val warnings = mutableListOf<String>()
        val found = try {
            search()
        } catch (failure: ProviderFailure) {
            scope.check()
            warnings += failure.message.orEmpty()
            emptyList()
        }
        val sources = if (configured(Provider.TORBOX)) {
            try {
                withTorBoxCacheStatus(found, null)
            } catch (failure: ProviderFailure) {
                scope.check()
                warnings += failure.message.orEmpty()
                found
            }
        } else found
        return ProviderResults(emptyList(), rankDiscovered(sources), warnings, found.firstOrNull()?.identity ?: identity)
    }

    fun withTorBoxCacheStatus(sources: List<DiscoveredSource>, policy: TorBoxSearchPolicy?): List<DiscoveredSource> {
        if (sources.isEmpty()) return emptyList()
        val cached = cachedHashes(sources.map(DiscoveredSource::hash).distinct(), policy)
        scope.playbackTrace?.stage("TorBox reported ${cached.size} cached references")
        return rankDiscovered(sources.map { it.copy(cached = it.hash in cached) })
    }

    private fun rankDiscovered(sources: List<DiscoveredSource>): List<DiscoveredSource> {
        val quality = settings.getString("provider-quality", "").orEmpty()
        return sources.distinctBy { it.hash }
            .sortedWith(compareByDescending<DiscoveredSource> { it.cached == true }
                .thenByDescending { quality.isNotEmpty() && quality == it.resolution })
    }

    fun playbackFiles(identity: TitleIdentity, fresh: Boolean = false, includePossible: Boolean = false,
                      stopAfterVerified: Boolean = false, policy: TorBoxSearchPolicy? = null):
            Pair<List<TorBoxFile>, List<String>> =
        scanTorBox(fresh, if (stopAfterVerified) { it: TorBoxFile ->
            it.identity?.let(identity::playMatch) == PlayMatch.VERIFIED
        } else null, policy) { file ->
            when (file.identity?.let(identity::playMatch)) {
                PlayMatch.VERIFIED -> true
                PlayMatch.POSSIBLE -> includePossible
                null -> false
            }
        }

    private data class LibraryPage(val group: TorBoxGroup, val index: Int, val page: TorBoxPage?, val warning: String? = null)

    private fun scanTorBox(
        fresh: Boolean,
        stopWhen: ((TorBoxFile) -> Boolean)? = null,
        policy: TorBoxSearchPolicy? = null,
        match: (TorBoxFile) -> Boolean,
    ): Pair<List<TorBoxFile>, List<String>> {
        if (!configured(Provider.TORBOX)) return emptyList<TorBoxFile>() to emptyList()
        val account = torBox()
        val scan = scope.child()
        val detach = scope.onCancellation(scan::cancel)
        val pool = Executors.newFixedThreadPool(TorBoxGroup.entries.size)
        val completions = ExecutorCompletionService<LibraryPage>(pool)
        val pending = mutableSetOf<TorBoxGroup>()
        val signatures = TorBoxGroup.entries.associateWith { mutableSetOf<Int>() }
        val files = linkedMapOf<TorBoxRef, TorBoxFile>()
        var flaggedMatch: String? = null
        val warnings = mutableListOf<String>()
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos((policy?.scanMs ?: 23_000).toLong())
        fun next(group: TorBoxGroup, page: Int) {
            pending += group
            completions.submit {
                val remaining = (deadline - System.nanoTime()) / 1_000_000
                if (remaining <= 0) return@submit LibraryPage(group, page, null)
                try {
                    val result = if (policy == null) browse(group, page, account, fresh && page == 0,
                        minOf(timeout, 8_000, remaining.toInt()).coerceAtLeast(1), scan)
                    else lookupPage(group, page, account, fresh && page == 0, scan, policy, deadline)
                    LibraryPage(group, page, result)
                } catch (failure: ProviderFailure) {
                    LibraryPage(group, page, null, "${group.label} · ${failure.message}")
                }
            }
        }
        fun partial(group: TorBoxGroup) =
            "${group.label} · Only part of this TorBox section could be checked. Open TorBox files to browse it."
        try {
            TorBoxGroup.entries.forEach { next(it, 0) }
            while (pending.isNotEmpty()) {
                scope.check()
                val remaining = deadline - System.nanoTime()
                if (remaining <= 0L) break
                val completed = completions.poll(remaining, TimeUnit.NANOSECONDS) ?: break
                val result = try { completed.get() } catch (failure: ExecutionException) {
                    scope.check()
                    throw failure.cause ?: failure
                }
                pending -= result.group
                val page = result.page
                if (page == null) {
                    warnings += result.warning ?: partial(result.group)
                    continue
                }
                if (page.hasMore && !signatures.getValue(result.group).add(page.signature)) {
                    warnings += partial(result.group)
                    continue
                }
                flaggedMatch = flaggedMatch ?: page.videos.issueFor(match)
                var rejected = 0
                val matches = page.files.filter { file ->
                    val eligible = match(file)
                    if (!eligible) rejected++
                    eligible && files.putIfAbsent(file.ref, file) == null
                }
                scope.discovery?.libraryRejected(rejected)
                if (!page.hasMore || (stopWhen != null && matches.any(stopWhen))) continue
                if (result.index < 19) next(result.group, result.index + 1) else warnings += partial(result.group)
            }
            scope.check()
            pending.forEach { group ->
                val reason = "${group.label} · TorBox did not respond before the account search deadline."
                warnings += reason
                scope.playbackTrace?.stage("TorBox ${group.label} account search timed out")
                recordFailure(torLibraryStatusId(group), ProviderFailure(reason, problem = ProviderProblem.TIMEOUT))
            }
            if (files.isEmpty() && flaggedMatch != null) throw flaggedFailure(flaggedMatch)
            return files.values.toList() to warnings.distinct()
        } finally {
            detach()
            scan.cancel()
            pool.shutdownNow()
        }
    }

    private fun lookupPage(group: TorBoxGroup, page: Int, account: TorBoxAccount, fresh: Boolean,
                           scan: RequestScope, policy: TorBoxSearchPolicy, deadline: Long): TorBoxPage =
        retryTorBoxRead("${group.label} library", scan, policy, deadline) { connect, read ->
            browse(group, page, account, fresh, connect, scan, read)
        }

    private fun <T> retryTorBoxRead(stage: String, requestScope: RequestScope, policy: TorBoxSearchPolicy,
                                    deadline: Long, request: (Int, Int) -> T): T {
        var retry = 0
        while (true) {
            requestScope.check()
            val remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
            if (remaining <= 0) throw ProviderFailure("TorBox $stage timed out.", problem = ProviderProblem.TIMEOUT)
            try {
                val result = request(minOf(policy.connectMs, remaining), minOf(policy.responseMs, remaining))
                requestScope.check()
                return result
            } catch (failure: ProviderFailure) {
                requestScope.check()
                val delay = (failure.retryAfterMs ?: 450L).coerceAtLeast(100L)
                if (!failure.temporary || retry >= policy.retries ||
                    delay >= TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime())) throw failure
                retry++
                requestScope.playbackTrace?.stage("TorBox $stage retry $retry · ${failure.problem.name}")
                Thread.sleep(delay)
            }
        }
    }

    private fun searchOrion(identity: TitleIdentity): OrionSearch {
        val account = credentials.orion() ?: throw ProviderFailure("Orion credentials are missing.",
            problem = ProviderProblem.CONFIGURATION)
        val params = orionSearchParameters(identity)
        val started = System.nanoTime()
        val (data, kind) = orionRequest(account, params)
        val apiElapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started)
        val (rows, search) = orionPage(data)
        val details = search.details + "Orion API response · $apiElapsed ms"
        if (rows.isEmpty()) return OrionSearch(emptyList(), details, search.incomplete || kind == ReplyKind.UNKNOWN)
        val item = data.optJSONObject(if (identity.season != null) "show" else "movie")
            ?: throw ProviderFailure("Orion did not identify the requested title.", problem = ProviderProblem.INCOMPATIBLE)
        val meta = item.optJSONObject("meta") ?: JSONObject()
        val title = meta.optString("title").take(180)
        val year = meta.optInt("year").takeIf { it >= 1800 }
        val imdb = item.optJSONObject("id")?.optString("imdb")?.lowercase(Locale.ROOT)
            ?.let { if (it.startsWith("tt")) it else "tt$it" }?.takeIf(imdbPattern::matches)
        val episode = data.optJSONObject("episode")
        val number = episode?.optJSONObject("number")
        val season = number?.optInt("season", -1)?.takeIf { it >= 0 }
        val index = number?.optInt("episode", -1)?.takeIf { it > 0 }
        val candidate = TitleIdentity(title, year, season, index, imdb)
        if (!identity.matchesOrionItem(candidate)) {
            throw ProviderFailure("Orion · ${boundedCount(rows.size)} rows rejected by identity. Check the title and episode.")
        }
        val verified = candidate.copy(season = identity.season, episode = identity.episode)
        val selection = selectOrionRows(identity, rows, season != null && index != null)
        val sources = selection.matches.map { (row, hash) ->
            val file = row.optJSONObject("file")
            DiscoveredSource(hash, safeLabel(verified.display, account.appKey, account.userKey),
                orionQualityLabel(row.optJSONObject("video")?.optString("quality").orEmpty()).orEmpty(),
                safeLabel(row.optJSONObject("video")?.optString("codec").orEmpty(), account.appKey, account.userKey),
                safeLabel(row.optJSONObject("audio")?.optString("codec").orEmpty(), account.appKey, account.userKey),
                file?.optLong("size", -1)?.takeIf { it > 0 },
                safeLabel(file?.optString("container").orEmpty(), account.appKey, account.userKey),
                provider = Provider.ORION, identity = verified, listing = OrionListingEvidence.read(row))
        }
        return OrionSearch(sources, details + selection.details, search.incomplete || selection.malformed > 0)
    }

    private fun cachedHashes(hashes: List<String>, policy: TorBoxSearchPolicy? = null): Set<String> {
        val key = torBox().key
        val response = if (policy == null) torRequest("torrents/checkcached", key, hashes = hashes)
            else retryTorBoxRead("cache availability", scope, policy,
                System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(policy.scanMs.toLong())) { connect, read ->
                torRequest("torrents/checkcached", key, hashes = hashes, requestTimeout = connect, readTimeout = read)
            }
        val rows = response.optJSONArray("data")
            ?: throw ProviderFailure("TorBox did not return cache availability.")
        return (0 until rows.length()).mapNotNull { rows.opt(it) as? String }.toSet()
    }

    fun isTorrentCached(hash: String): Boolean {
        require(torrentHash.matches(hash))
        return hash in cachedHashes(listOf(hash))
    }

    fun addToTorBox(source: DiscoveredSource, cachedOnly: Boolean = false, policy: TorBoxSearchPolicy? = null): Long? {
        if (FireTvReview.additionsBlocked()) throw ProviderFailure("This check cannot add downloads.")
        if (!torrentHash.matches(source.hash)) throw ProviderFailure("This reference is invalid.")
        val account = torBox()
        val reservation = account.id to source.hash
        if (cachedOnly) synchronized(cachedSubmissions) {
            scope.check()
            val now = android.os.SystemClock.elapsedRealtime()
            cachedSubmissions.entries.removeAll { it.value.expiresAt <= now }
            cachedSubmissions[reservation]?.let {
                return it.id ?: throw ProviderFailure("TorBox may already be preparing this file. Check your TorBox library before retrying.")
            }
            if (cachedSubmissions.size >= 128) cachedSubmissions.remove(cachedSubmissions.keys.first())
            cachedSubmissions[reservation] = CachedSubmission(null, now + 120_000L)
        }
        // Never retry the POST. A timeout may occur after TorBox accepted the request.
        val id = torRequest("torrents/createtorrent", account.key, magnet = "magnet:?xt=urn:btih:${source.hash}",
            cachedOnly = cachedOnly, requestTimeout = policy?.connectMs ?: timeout,
            readTimeout = policy?.responseMs ?: timeout).optJSONObject("data")
            ?.optLong("torrent_id", -1)?.takeIf { it > 0 }
        if (cachedOnly && id != null) synchronized(cachedSubmissions) {
            cachedSubmissions[reservation] = CachedSubmission(id, android.os.SystemClock.elapsedRealtime() + 120_000L)
        }
        return id
    }

    override fun source(ref: TorBoxRef, requestScope: RequestScope): CdnAddress {
        val account = torBox()
        return tracked(Provider.TORBOX.name, Provider.TORBOX.label, requestScope) {
            // The fresh item and signature share one timeout, including on link renewal.
            val limit = timeout
            requestScope.withLinkDeadline(limit) { linkScope ->
                ref.checkedLink(account, linkScope.verifyPlaybackFile) { endpoint, query ->
                    linkScope.check()
                    torReply(endpoint, account.key, query, null, null, false, linkScope, limit, limit)
                }
            }
        }
    }

    override fun validateRedirect(value: String, original: CdnAddress): CdnAddress {
        val key = torBox().key
        if (original.carriesKey) throw ProviderFailure("TorBox returned an unsafe download redirect.")
        val next = runCatching { original.uri.resolve(value).toString() }.getOrNull().orEmpty()
        return validateCdn(next, key)?.takeUnless { it.carriesKey }
            ?: throw ProviderFailure("TorBox returned an unsafe download redirect.")
    }

    private fun torBoxSidecar(file: JSONObject): Boolean {
        val names = downloadNames(file)
        return names.none(::mediaFile) && names.any {
            it.substringAfterLast('.', "").lowercase(Locale.ROOT) in torBoxSidecarExtensions
        }
    }

    private fun torRequest(
        endpoint: String, key: String, values: Map<String, Any> = emptyMap(),
        hashes: List<String>? = null, magnet: String? = null, cachedOnly: Boolean = false, requestTimeout: Int = timeout,
        requestScope: RequestScope = scope, diagnostic: String = Provider.TORBOX.name, readTimeout: Int = requestTimeout,
    ): JSONObject = tracked(diagnostic, Provider.TORBOX.label, requestScope) {
        fun request() = torReply(endpoint, key, values, hashes, magnet, cachedOnly, requestScope, requestTimeout, readTimeout)
        val stage = when {
            requestScope.discovery == null -> null
            endpoint == "downloads/search" -> DiscoveryStage.ACCOUNT
            endpoint.endsWith("/mylist") -> DiscoveryStage.LIBRARY
            endpoint.endsWith("/myitem") -> DiscoveryStage.ITEM
            else -> null
        }
        if (stage == null) torData(request()) else requestScope.observeDiscovery(stage) { sample ->
            sample.torBoxData(stage, request())
        }
    }

    private fun torReply(
        endpoint: String, key: String, query: Map<String, Any>, hashes: List<String>?, magnet: String?, cachedOnly: Boolean,
        requestScope: RequestScope, connectMs: Int, readMs: Int,
    ): TorBoxReply {
        val start = System.nanoTime()
        val test = requestScope.usesTestConnection
        val request = JSONObject().put("endpoint", endpoint).put("token", key).put("query", JSONObject(query))
        if (hashes != null) request.put("hashes", JSONArray(hashes))
        if (magnet != null) request.put("magnet", magnet).put("cachedOnly", cachedOnly)
        val diagnostic = "TorBox ${if (test) "fixture" else "Python"} $endpoint"
        fun elapsed() = (System.nanoTime() - start) / 1_000_000
        return try {
            val reply = if (test) torFixture(endpoint, key, query, hashes, magnet, cachedOnly, requestScope, connectMs, readMs)
            else torBoxRuntime.request(request, requestScope, connectMs, readMs)
            val workerTiming = reply.workerMs?.let { " · $it ms in Python" }.orEmpty()
            requestScope.playbackTrace?.stage("$diagnostic HTTP ${reply.code} (${elapsed()} ms)$workerTiming")
            reply
        } catch (failure: ProviderFailure) {
            requestScope.playbackTrace?.stage("$diagnostic ${failure.problem.name} (${elapsed()} ms)")
            throw failure
        }
    }

    // Injected connections are used by the Android test harness for scripted provider replies.
    private fun torFixture(
        endpoint: String, key: String, query: Map<String, Any>, hashes: List<String>?, magnet: String?, cachedOnly: Boolean,
        requestScope: RequestScope, connectMs: Int, readMs: Int,
    ): TorBoxReply {
        val link = endpoint.endsWith("/requestdl")
        val values = when {
            link -> query + mapOf("token" to key, "redirect" to false)
            hashes != null -> mapOf("format" to "list")
            else -> query
        }
        val uri = URI("https://api.torbox.app/v1/api/$endpoint" + if (values.isEmpty()) "" else "?${form(values)}")
        return requestScope.open(uri, connectMs, readMs) { connection ->
            if (!link) connection.setRequestProperty("Authorization", "Bearer $key")
            if (hashes != null) writeBody(connection, JSONObject().put("hashes", JSONArray(hashes)).toString(), "application/json")
            if (magnet != null) {
                val fields = mutableMapOf("magnet" to magnet, "seed" to "3", "allow_zip" to "false")
                if (cachedOnly) fields["add_only_if_cached"] = "true"
                val body = fields.entries.joinToString(separator = "", postfix = "--OrbitFixture--\r\n") { (name, value) ->
                    "--OrbitFixture\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n"
                }
                writeBody(connection, body, "multipart/form-data; boundary=OrbitFixture")
            }
            val code = connection.responseCode
            val payload = if (code in 200..299) JSONObject(connection.inputStream.bounded()) else null
            if (hashes != null) payload?.optJSONArray("data")?.objects()?.let { rows ->
                val present = rows.filter { it.optBoolean("cached", true) }.map { it.optString("hash") }.filter(hashes::contains)
                payload.put("data", JSONArray(present))
            }
            TorBoxReply(code, payload, connection.getHeaderField("Location"),
                connection.getHeaderField("Retry-After")?.trim()?.toLongOrNull()?.coerceIn(0L, 86_400L)?.times(1_000L))
        }
    }

    private fun orionRequest(account: OrionAccount, values: Map<String, Any>): Pair<JSONObject, ReplyKind> =
        tracked(Provider.ORION) {
            scope.observeDiscovery(DiscoveryStage.ORION) { sample ->
                scope.open(URI("https://api.orionoid.com/"), timeout) { connection ->
                    writeBody(connection, form(values + mapOf("keyapp" to account.appKey, "keyuser" to account.userKey)),
                        "application/x-www-form-urlencoded")
                    val code = connection.responseCode
                    val delay = if (code == 429 || code in 500..599) retryAfterMillis(connection.getHeaderField("Retry-After")) else null
                    val data = sample.orionData(code, values["mode"] as? String, delay) {
                        connection.inputStream.bounded()
                    }
                    data to sample.kind
                }
            }
        }

    private fun writeBody(conn: HttpURLConnection, body: String?, type: String) {
        if (body == null) return
        val bytes = body.toByteArray()
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", type)
        conn.setFixedLengthStreamingMode(bytes.size)
        conn.outputStream.use { it.write(bytes) }
    }

    private fun <T> tracked(provider: Provider, operation: () -> T): T =
        tracked(provider.name, provider.label, operation = operation)

    private fun <T> tracked(id: String, label: String, requestScope: RequestScope = scope, operation: () -> T): T {
        requestScope.check()
        val start = System.nanoTime()
        val result = try {
            operation()
        } catch (failure: IOException) {
            requestScope.check()
            throw recordFailure(id, failure as? ProviderFailure ?: providerNetworkError(label, failure))
        } catch (_: org.json.JSONException) {
            requestScope.check()
            throw recordFailure(id, ProviderFailure("$label returned an incompatible response.",
                problem = ProviderProblem.INCOMPATIBLE))
        }
        requestScope.check()
        settings.edit().putLong("last:$id", System.currentTimeMillis())
            .putBoolean("failed-current:$id", false)
            .putLong("latency:$id", (System.nanoTime() - start) / 1_000_000).apply()
        return result
    }

    private fun recordFailure(id: String, failure: ProviderFailure): ProviderFailure {
        settings.edit().putBoolean("failed-current:$id", true)
            .putString("error:$id", failure.message).putString("problem:$id", failure.problem.name).apply()
        return failure
    }

    fun status(provider: Provider) = readStatus(provider.name, credentials.configured(provider), enabled(provider))

    fun torBoxApiSearchStatus() = readStatus(torApiSearchStatusId, credentials.configured(Provider.TORBOX), enabled(Provider.TORBOX))

    fun torBoxLibraryStatus(group: TorBoxGroup) = readStatus(torLibraryStatusId(group),
        credentials.configured(Provider.TORBOX), enabled(Provider.TORBOX))

    private fun torLibraryStatusId(group: TorBoxGroup) = "${Provider.TORBOX.name}:${group.name}"

    fun status(source: OptionalDiscovery): ProviderStatus = when (source) {
        OptionalDiscovery.SUBSCRIBED_RSS -> localEndpointStatus(LocalDiscoverySource.FEED)
        OptionalDiscovery.DIRECT_TORZNAB -> localEndpointStatus(LocalDiscoverySource.LIVE)
        OptionalDiscovery.AVAILABILITY -> readStatus(source.name, availabilityAddress() != null, true)
        OptionalDiscovery.LOCAL_TORZNAB -> readStatus(source.name, localDiscovery.configured, true)
        OptionalDiscovery.IMPORTED_CATALOGUE -> readStatus(source.name, localTorznab.hasImported(), true)
        OptionalDiscovery.REMOTE_TORZNAB -> readStatus(source.name, credentials.hasHostedTorznab(), true)
        OptionalDiscovery.PAIRED_TORZNAB -> readStatus(source.name, credentials.hasTorznabComputer(), true)
    }

    private fun localEndpointStatus(source: LocalDiscoverySource): ProviderStatus {
        val error = localDiscovery.lastError(source)
        return ProviderStatus(credentials.hasLocalDiscovery(source), true, localDiscovery.lastSuccess(source),
            0, error, localDiscovery.lastProblem(source), error != null)
    }

    fun resetStatus(id: String) {
        val ids = if (id == Provider.TORBOX.name) listOf(id, torApiSearchStatusId) + TorBoxGroup.entries.map(::torLibraryStatusId) else listOf(id)
        settings.edit().apply {
            ids.forEach { key ->
                remove("last:$key").remove("latency:$key").remove("failed-current:$key").remove("error:$key").remove("problem:$key")
            }
        }.apply()
    }

    private fun readStatus(id: String, configured: Boolean, enabled: Boolean) = ProviderStatus(
        configured, enabled, settings.getLong("last:$id", 0), settings.getLong("latency:$id", 0),
        settings.getString("error:$id", null),
        ProviderProblem.entries.firstOrNull { it.name == settings.getString("problem:$id", "") },
        settings.getBoolean("failed-current:$id", false),
    )

    companion object {
        const val pageSize = 50
        private const val maxTmdbCataloguePage = 500
        private const val tmdbCataloguePageSize = 20
        private const val torApiSearchStatusId = "TORBOX:ACCOUNT_SEARCH"
        private data class CachedSubmission(val id: Long?, val expiresAt: Long)
        private val cachedSubmissions = linkedMapOf<Pair<Long, String>, CachedSubmission>()
        private val torrentHash = Regex("[0-9a-f]{40}")
        private val torBoxSidecarExtensions = setOf("srt", "ass", "vtt", "ssa", "sub", "idx", "nfo", "txt", "json",
            "jpg", "jpeg", "png", "webp", "sfv")
        private fun requireKey(value: String) = value.takeIf { it.matches(Regex("[A-Za-z0-9_.~+/-]{8,512}")) }
            ?: throw ProviderFailure("Enter a valid provider key.")
        private fun safeText(value: String, key: String, limit: Int) =
            value.filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }
                .take(limit).trim().takeUnless { it.contains(key) || it == "null" }.orEmpty()
        internal fun torBoxVideos(items: List<JSONObject>, group: TorBoxGroup, account: TorBoxAccount,
                                  hints: Boolean = false): TorBoxVideos {
            val issues = mutableMapOf<TorBoxRef, String>()
            var downloadIssue: String? = null
            val candidates = items.flatMap { item ->
                val parent = item.infectionIssue("is_infected")
                if (parent != null) downloadIssue = parent
                val ready = !item.optBoolean("airlocked") &&
                    (hints || (item.optBoolean("download_finished") && item.optBoolean("download_present", true)))
                downloadVideos(item, group, account, parent, ready, issues)
            }
            // Conflicting rows for the same signed ID must fail closed in either order.
            val (flagged, files) = candidates.partition { it.ref in issues }
            return TorBoxVideos(files, flagged, issues, downloadIssue)
        }

        private fun downloadNames(file: JSONObject) = fileLabels.mapNotNull { file.opt(it) as? String }

        private fun downloadVideos(item: JSONObject, group: TorBoxGroup, account: TorBoxAccount,
                                   parentIssue: String?, ready: Boolean, issues: MutableMap<TorBoxRef, String>): List<TorBoxFile> {
            val id = downloadId(item, group)
            if (id <= 0) return emptyList()
            val pack = item.optString("name").replace('\\', '/')
            val folder = safeLabel(pack, account.key)
            // Keep the visible folder label short. A nested pack can also supply or contradict the series and season.
            val packPath = if ('/' in pack) pack.split('/').map { safeLabel(it, account.key) } else emptyList()
            return item.objects("files").mapNotNull { file ->
                val fileId = file.fileId() ?: return@mapNotNull null
                val ref = TorBoxRef(account.id, group, id, fileId)
                val issue = parentIssue ?: file.infectionIssue("infected")
                    ?: flaggedMessage.takeIf { file.optBoolean("zipped") }
                if (issue != null) issues[ref] = issue
                if (!ready && issue == null) return@mapNotNull null
                if (file.hasInvalidLabel()) return@mapNotNull null
                val names = downloadNames(file).filter(String::isNotBlank)
                val labels = names.map { safeLabel(it, account.key) }.filter(String::isNotBlank).distinct()
                val name = labels.firstOrNull(::mediaFile) ?: return@mapNotNull null
                if (names.any { it.substringAfterLast('.', "").lowercase(Locale.ROOT) in torBoxSidecarExtensions })
                    return@mapNotNull null
                val parents = (packPath + names.flatMap { path ->
                    path.replace('\\', '/').split('/').dropLast(1).map { safeLabel(it, account.key) }
                }).filter(String::isNotBlank).distinct()
                TorBoxFile(ref, name, folder, file.optLong("size", -1).takeIf { it > 0 },
                    parents.joinToString("/").ifBlank { null }, labels - name)
            }
        }

        private fun safeLabel(value: String, vararg keys: String) =
            cleanName(value).takeUnless { label -> keys.any { it.isNotEmpty() && label.contains(it) } }.orEmpty()
        private fun checkStatus(provider: Provider, code: Int) = verifyProviderHttp(provider.label, code)
    }
}

// Run inside tracked(), before a successful connection can be recorded.
internal fun orionResponseData(response: JSONObject, mode: String?): JSONObject {
    val result = response.optJSONObject("result")
    val status = result?.opt("status") as? String
    val type = (result?.opt("type") as? String).orEmpty()
    if (status != "success") {
        if (status.isNullOrBlank()) throw ProviderFailure("Orion returned an incomplete response.",
            problem = ProviderProblem.INCOMPATIBLE)
        if (mode == "stream" && type in setOf("streammissing", "streamnone", "streamempty"))
            return JSONObject()
        throw when {
            type == "subscriptionstreams" || type.contains("limit", true) ->
                ProviderFailure("Orion search rate limit reached.", true, ProviderProblem.RATE_LIMIT)
            type.contains("auth", true) || type.contains("key", true) ->
                ProviderFailure("Orion rejected the application or user key.", problem = ProviderProblem.AUTHENTICATION)
            else -> ProviderFailure("Orion could not complete the request. Test your connection in Settings.")
        }
    }
    // A malformed success envelope is not an empty, completed search.
    val data = response.optJSONObject("data") ?: throw ProviderFailure(
        "Orion returned an incomplete response. Retry the connection.", problem = ProviderProblem.INCOMPATIBLE)
    if (mode == "stream" && data.length() > 0 && data.optJSONArray("streams") == null)
        throw ProviderFailure("Orion did not return a stream list.", problem = ProviderProblem.INCOMPATIBLE)
    if (mode == "user" && (data.length() == 0 || data.has("streams") && data.isNull("id")))
        throw ProviderFailure("Orion did not verify this account.", problem = ProviderProblem.INCOMPATIBLE)
    return data
}

internal fun orionPage(data: JSONObject): Pair<List<JSONObject>, OrionPageEvidence> {
    val streams = data.optJSONArray("streams")
    val count = streams?.length() ?: 0
    val page = OrionPageEvidence.read(data, count)
    val checked = minOf(count, orionResultLimit)
    val rows = (0 until checked).mapNotNull { index ->
        streams?.optJSONObject(index)?.takeIf { !(it.optJSONObject("stream")?.opt("type") as? String).isNullOrBlank() }
    }
    if (rows.size == checked) return rows to page
    return rows to page.copy(incomplete = true,
        details = page.details + "Orion · Some results could not be read. Retry the search.")
}
