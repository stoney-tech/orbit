package com.example.orbittv

import java.io.IOException
import java.util.concurrent.CancellationException
import org.json.JSONException
import org.json.JSONObject

internal fun boundedCount(count: Int) = if (count > 9_999) "9999+" else count.coerceAtLeast(0).toString()

internal enum class DiscoveryStage(val label: String) {
    LIBRARY("TorBox Library"), ACCOUNT("TorBox account search"), ITEM("TorBox file check"), ORION("Orion")
}

internal enum class ReplyKind(val label: String) {
    MISS("Provider reported no match"), EMPTY("Successful empty page"), ROWS("Rows returned"),
    ITEM("Item returned"), MALFORMED("Malformed response"), AUTH("Authentication failed"),
    ACCESS("Access denied"), RATE_LIMIT("Rate limited"), TIMEOUT("Timed out"), TRANSPORT("Transport failure"),
    TLS("TLS connection failed"), CERTIFICATE("Certificate verification failed"),
    CANCELLED("Cancelled"), STALE("Stale reply discarded"), UNKNOWN("Unknown response")
}

/** A successful myitem envelope alone says nothing about its playable children. */
internal enum class ItemEvidence(val label: String) {
    MISSING_ITEM("Item unavailable"), PENDING("Download pending"), NOT_PRESENT("Download not present"),
    LOCKED("Download locked"), FLAGS("Safety restriction"), INVALID_FLAGS("Invalid safety flags"),
    UNKNOWN_READY("Readiness unconfirmed"), MISSING_FILES("File list missing"), INVALID_FILES("File list malformed"),
    EMPTY_FILES("Empty file list"), UNSUPPORTED("No supported video files"), VIDEO("Ready video files")
}

/** In-memory only. No URI, exception text, provider strings, IDs, bodies or headers are accepted here. */
internal class DiscoveryEvidence {
    private data class Key(val stage: DiscoveryStage, val httpClass: Int?, val kind: ReplyKind)
    private class Totals(var requests: Int = 0, var rows: Int = 0)
    private val responses = linkedMapOf<Key, Totals>()
    private val items = linkedMapOf<ItemEvidence, Int>()
    private var verified = 0
    private var possible = 0
    private var rejected = 0
    private var checked = false
    private var rejectedLibraryFiles = 0
    private var rejectedAccountHints = 0
    private val pages = linkedMapOf<Int, Int>()
    private val memberReasons = linkedMapOf<String, Int>()

    @Synchronized fun accountPage(page: Int, possible: Int) { pages[page] = possible }

    @Synchronized fun accountRejections(target: TitleIdentity, files: List<TorBoxFile>) {
        for (file in files) {
            val identity = file.identity
            val reason = when {
                identity == null -> "Unclear or conflicting file metadata"
                target.season != null && identity.season == null -> "No episode mapping"
                target.season != identity.season -> "Different season"
                target.episode != identity.episode -> "Different episode"
                target.year != null && identity.year != null && target.year != identity.year -> "Different year"
                target.imdb != null && identity.imdb != null && target.imdb != identity.imdb -> "Different series ID"
                target.tmdb != null && identity.tmdb != null && target.tmdb != identity.tmdb -> "Different series ID"
                target.playMatch(identity) == null -> "Different title"
                else -> continue
            }
            memberReasons[reason] = (memberReasons[reason] ?: 0) + 1
        }
    }

    /** Only summarize checked children, never hints, network failures or a pending choice. */
    @Synchronized fun episodeMiss(): String? {
        if (!checked || verified != 0 || possible != 0 || rejected <= 0 ||
            memberReasons.values.sum() != rejected) return null
        return memberReasons.entries.sortedByDescending { it.value }.joinToString(" · ") {
            "${it.key} (${boundedCount(it.value)})"
        }
    }

    @Synchronized fun record(stage: DiscoveryStage, sample: DiscoveryReply) {
        val key = Key(stage, sample.code?.takeIf { it in 100..599 }?.div(100), sample.kind)
        val counts = responses.getOrPut(key) { Totals() }
        counts.requests++
        counts.rows = (counts.rows + sample.rows.coerceIn(0, 10_000)).coerceAtMost(10_000)
    }

    @Synchronized fun item(reason: ItemEvidence) {
        items[reason] = (items[reason] ?: 0) + 1
    }

    @Synchronized fun accountFiles(total: Int, exact: Int, ambiguous: Int) {
        checked = true
        verified += exact
        possible += ambiguous
        rejected += total - exact - ambiguous
    }

    @Synchronized fun accountHints(rejected: Int) {
        rejectedAccountHints += rejected
    }

    @Synchronized fun libraryRejected(files: Int) {
        rejectedLibraryFiles += files
    }

    @Synchronized fun details(): List<String> = buildList {
        for ((key, counts) in responses) {
            val http = key.httpClass?.let { "HTTP ${it}xx" } ?: "No HTTP status"
            val rows = if (key.kind in setOf(ReplyKind.ROWS, ReplyKind.EMPTY)) " · ${boundedCount(counts.rows)} rows" else ""
            val attempts = if (counts.requests > 1) " · ${boundedCount(counts.requests)} replies" else ""
            add("${key.stage.label} · $http · ${key.kind.label}$rows$attempts")
        }
        for ((page, possible) in pages) add("TorBox page ${page + 1} · ${boundedCount(possible)} possible entries")
        for ((reason, count) in memberReasons) add("TorBox files · $reason · ${boundedCount(count)}")
        for ((reason, checks) in items) {
            val count = if (checks > 1) " · ${boundedCount(checks)} checks" else ""
            add("TorBox item · ${reason.label}$count")
        }
        if (rejectedLibraryFiles > 0) add("TorBox Library · ${boundedCount(rejectedLibraryFiles)} files rejected by identity")
        if (rejectedAccountHints > 0) add("TorBox account search · ${boundedCount(rejectedAccountHints)} entries had unrelated file metadata")
        if (checked) add("TorBox account files · ${boundedCount(verified)} verified · ${boundedCount(possible)} need confirmation · " +
            "${boundedCount(rejected)} rejected by identity")
    }
}

internal class DiscoveryReply {
    var code: Int? = null
    var kind = ReplyKind.UNKNOWN
    var rows = 0

    fun page(size: Int?) {
        rows = size ?: 0
        kind = when (size) {
            null -> ReplyKind.MALFORMED
            0 -> ReplyKind.EMPTY
            else -> ReplyKind.ROWS
        }
    }

    fun failed(failure: Exception, received: Boolean) {
        kind = when (failure) {
            is CancellationException -> if (received) ReplyKind.STALE else ReplyKind.CANCELLED
            is JSONException -> ReplyKind.MALFORMED
            is IOException -> when ((failure as? ProviderFailure ?: providerNetworkError("Provider", failure)).problem) {
                ProviderProblem.AUTHENTICATION -> ReplyKind.AUTH
                ProviderProblem.ACCESS -> ReplyKind.ACCESS
                ProviderProblem.RATE_LIMIT -> ReplyKind.RATE_LIMIT
                ProviderProblem.TIMEOUT -> ReplyKind.TIMEOUT
                ProviderProblem.CERTIFICATE -> ReplyKind.CERTIFICATE
                ProviderProblem.TLS -> ReplyKind.TLS
                ProviderProblem.DNS, ProviderProblem.UNREACHABLE -> ReplyKind.TRANSPORT
                ProviderProblem.INCOMPATIBLE -> if ((code ?: 0) in 300..399) ReplyKind.UNKNOWN else ReplyKind.MALFORMED
                else -> ReplyKind.UNKNOWN
            }
            else -> ReplyKind.UNKNOWN
        }
    }
}

// Record each actual HTTP exchange independently of later identity filtering and cache verification.
internal fun <T> RequestScope.observeDiscovery(stage: DiscoveryStage, request: (DiscoveryReply) -> T): T {
    val evidence = discovery
    val sample = DiscoveryReply()
    var received = false
    try {
        check()
        val result = request(sample)
        received = true
        check()
        return result
    } catch (error: Exception) {
        // A disconnected socket during cancellation is not a provider outage.
        val failure = try {
            check()
            error
        } catch (interrupted: CancellationException) {
            interrupted
        } catch (deadline: ProviderFailure) {
            deadline
        }
        sample.failed(failure, received)
        throw failure
    } finally {
        evidence?.record(stage, sample)
        if (sample.kind == ReplyKind.STALE || sample.kind == ReplyKind.CANCELLED) {
            playbackTrace?.stage("${stage.label} · ${sample.kind.label}")
        }
    }
}

internal fun accountSearchQuery(identity: TitleIdentity) =
    normalizeTitle(identity.title).split(' ').take(10).joinToString(" ").take(200).trim()

internal fun orionSearchParameters(identity: TitleIdentity): Map<String, Any> = buildMap {
    put("mode", "stream")
    put("action", "retrieve")
    put("type", if (identity.season != null) "show" else "movie")
    put("streamtype", "torrent")
    put("protocoltorrent", "magnet")
    put("limitcount", orionResultLimit)
    put("sortvalue", "videoquality")
    put("sortorder", "descending")
    if (identity.imdb != null) put("idimdb", identity.imdb.removePrefix("tt"))
    else put("query", identity.title + (identity.year?.let { " $it" } ?: ""))
    identity.season?.let { put("numberseason", it) }
    identity.episode?.let { put("numberepisode", it) }
}

internal fun DiscoveryReply.orionData(status: Int, mode: String?, retryAfterMs: Long? = null, body: () -> String): JSONObject {
    code = status
    verifyProviderHttp(Provider.ORION.label, status, retryAfterMs)
    val response = JSONObject(body())
    val data = orionResponseData(response, mode)
    if (mode == "stream") {
        // Only explicit miss types can reach here with a non-success status.
        if (response.optJSONObject("result")?.optString("status") != "success") kind = ReplyKind.MISS
        else data.optJSONArray("streams")?.let { page(it.length()) }
    }
    return data
}

/** The page can contain useful rows alongside unreadable or unrelated rows. */
internal class OrionSelection(
    val matches: List<Pair<JSONObject, String>>,
    val identityRejected: Int,
    val malformed: Int,
    val unsupported: Int,
) {
    val details get() = buildList {
        if (identityRejected > 0) add("Orion · ${boundedCount(identityRejected)} rows rejected by identity")
        if (malformed > 0) add("Orion · ${boundedCount(malformed)} malformed references")
        if (unsupported > 0) add("Orion · ${boundedCount(unsupported)} unsupported stream types")
    }
}

internal fun selectOrionRows(identity: TitleIdentity, rows: List<JSONObject>, hasEpisode: Boolean): OrionSelection {
    var rejected = 0
    var malformed = 0
    var unsupported = 0
    val matches = rows.mapNotNull { row ->
        if (row.optJSONObject("stream")?.optString("type") != "torrent") {
            unsupported++
            return@mapNotNull null
        }
        val file = row.optJSONObject("file")
        if (identity.season != null && !identity.acceptsOrionEpisode(file?.optString("name").orEmpty(), hasEpisode)) {
            rejected++
            return@mapNotNull null
        }
        val links = row.optJSONArray("links")
        val magnet = (0 until (links?.length() ?: 0)).firstNotNullOfOrNull { magnetHash(links?.optString(it).orEmpty()) }
        val declared = magnetHash("magnet:?xt=urn:btih:" + file?.optString("hash").orEmpty())
        val hash = magnet ?: declared
        if (hash == null || declared != null && magnet != null && declared != magnet) {
            malformed++
            return@mapNotNull null
        }
        row to hash
    }
    return OrionSelection(matches, rejected, malformed, unsupported)
}
