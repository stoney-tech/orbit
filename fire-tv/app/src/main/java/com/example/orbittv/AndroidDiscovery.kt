package com.example.orbittv

import android.content.SharedPreferences
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ceil

internal enum class LocalDiscoverySource(val label: String, val intervalMs: Long) {
    FEED("Subscribed RSS feed", 60_000),
    LIVE("Live Torznab query", 3_000);

    val slot get() = "local-discovery-$name"

    fun address(value: String): URI? = runCatching { URI(value.trim()) }.getOrNull()?.takeIf {
        it.scheme == "https" && !it.host.isNullOrBlank() && it.rawUserInfo == null && it.rawFragment == null &&
            value.length <= 2048 && (this == FEED || it.rawQuery == null)
    }
}

internal fun LocalDiscoverySource.formEndpoint(
    addressText: String, useCredential: Boolean, entered: String, saved: TorznabEndpoint?,
): TorznabEndpoint? {
    val url = address(addressText) ?: return null
    if (!useCredential) return TorznabEndpoint(url, "")
    val key = entered.trim().ifBlank { saved?.takeIf { it.url == url }?.key.orEmpty() }
    if (key.isBlank() || key.length > 512 || key.any { it.isISOControl() || it.isWhitespace() }) return null
    return TorznabEndpoint(url, key)
}

internal fun TorznabEndpoint.matchesDiscoveryEndpoint(other: TorznabEndpoint?) =
    other != null && url == other.url && key == other.key

internal class AndroidDiscovery(
    private val store: LocalTorznab,
    private val credentials: ProviderCredentials,
    private val settings: SharedPreferences,
    private val scope: RequestScope,
) {
    val configured get() = store.configured() || LocalDiscoverySource.entries.any(credentials::hasLocalDiscovery)
    val autoRefresh get() = settings.getBoolean("local-discovery-auto-refresh", true)
    fun setAutoRefresh(enabled: Boolean) = settings.edit().putBoolean("local-discovery-auto-refresh", enabled).apply()

    fun lastSuccess(source: LocalDiscoverySource) = settings.getLong(key(source, "last"), 0)
    fun needsLiveTest() = settings.getBoolean(key(LocalDiscoverySource.LIVE, "needs-test"), false)
    fun lastError(source: LocalDiscoverySource) = settings.getString(key(source, "error"), null)
        ?: "Test the saved Direct Torznab source before searching.".takeIf { source == LocalDiscoverySource.LIVE && needsLiveTest() }
    fun lastProblem(source: LocalDiscoverySource) = ProviderProblem.entries.firstOrNull {
        it.name == settings.getString(key(source, "problem"), null)
    }

    fun save(source: LocalDiscoverySource, endpoint: TorznabEndpoint?) = synchronized(requestLock) {
        if (source in active) throw ProviderFailure("Wait for the current ${source.label.lowercase(Locale.ROOT)} request.")
        val old = runCatching { credentials.localDiscovery(source) }.getOrNull()
        if (old != null && endpoint != null && old.url == endpoint.url && old.key == endpoint.key) return@synchronized
        if (source == LocalDiscoverySource.FEED) store.remove(LocalTorznab.feedId)
        if (endpoint == null) credentials.forgetLocalDiscovery(source) else credentials.saveLocalDiscovery(source, endpoint)
        settings.edit().remove(key(source, "last")).remove(key(source, "error")).remove(key(source, "problem")).apply {
            // Previously working installations keep their current configuration. A new
            // address or key requires a fresh capabilities and search check.
            if (source == LocalDiscoverySource.LIVE) putBoolean(key(source, "needs-test"), endpoint != null)
            if (old?.url != endpoint?.url) remove(key(source, "next"))
            if (source == LocalDiscoverySource.FEED) remove(feedEtag).remove(feedModified)
        }.apply()
    }

    fun refreshDue() = autoRefresh && credentials.hasLocalDiscovery(LocalDiscoverySource.FEED) &&
        System.currentTimeMillis() - lastSuccess(LocalDiscoverySource.FEED) >= oneDay

    fun refreshFeed(manual: Boolean, expected: TorznabEndpoint? = null): Boolean {
        val source = LocalDiscoverySource.FEED
        if (!manual && !refreshDue()) return false
        return request(source, skipIfLimited = !manual, expected = expected) { endpoint, current ->
            current.open(endpoint.url, 8_000, readTimeout = 12_000) { connection ->
                connection.setRequestProperty("Accept", rssAccept)
                if (endpoint.key.isNotEmpty()) connection.setRequestProperty("Authorization", "Bearer ${endpoint.key}")
                val conditional = store.hasFeed()
                if (conditional) {
                    settings.getString(feedEtag, null)?.let { connection.setRequestProperty("If-None-Match", it) }
                    settings.getString(feedModified, null)?.let { connection.setRequestProperty("If-Modified-Since", it) }
                }
                val code = connection.responseCode
                if (code == HttpURLConnection.HTTP_NOT_MODIFIED && conditional) return@open false
                verifyProviderHttp(source.label, code, retryDelay(connection))
                val rows = connection.inputStream.use(store::readFeed).withoutSecret(endpoint.key)
                current.check()
                store.replaceFeed(rows)
                settings.edit().putString(feedEtag, header(connection, "ETag"))
                    .putString(feedModified, header(connection, "Last-Modified")).apply()
                true
            }
        } ?: false
    }

    fun liveReferences(identity: TitleIdentity): List<TorznabReference> = request(LocalDiscoverySource.LIVE) { endpoint, current ->
        val suffix = identity.season?.let { "S%02dE%02d".format(Locale.ROOT, it, identity.episode) }
            ?: identity.year?.toString()
        val query = listOfNotNull(identity.title, suffix).joinToString(" ").take(220)
        openLive(endpoint, current, linkedMapOf("t" to "search", "q" to query, "limit" to "60")) { connection ->
            connection.inputStream.use(store::readFeed).withoutSecret(endpoint.key)
        }
    }.orEmpty()

    fun testLiveSource(expected: TorznabEndpoint) {
        val reply = request(LocalDiscoverySource.LIVE, expected = expected) { endpoint, current ->
            openLive(endpoint, current, linkedMapOf("t" to "caps")) { connection ->
                val bytes = connection.inputStream.use { it.readUpTo(262_145) }
                if (bytes.size > 262_144) throw ProviderFailure("The Torznab capabilities response is too large.",
                    problem = ProviderProblem.INCOMPATIBLE)
                readTorznabFeed(bytes.toString(Charsets.UTF_8), capabilities = true, label = LocalDiscoverySource.LIVE.label)
            }
            openLive(endpoint, current, linkedMapOf("t" to "search", "q" to "Orbit connectivity check", "limit" to "1")) {
                it.inputStream.use(store::readFeed)
            }
        }
        if (reply == null) throw ProviderFailure("Save a Torznab endpoint before testing.", problem = ProviderProblem.CONFIGURATION)
    }

    private fun <T> openLive(endpoint: TorznabEndpoint, current: RequestScope, options: MutableMap<String, String>,
                             read: (HttpURLConnection) -> T): T {
        if (endpoint.key.isNotEmpty()) options["apikey"] = endpoint.key
        val encoded = options.entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value, Charsets.UTF_8.name())}" }
        val uri = URI("${endpoint.url.toASCIIString()}?$encoded")
        return current.open(uri, 8_000, readTimeout = 12_000) { connection ->
            connection.setRequestProperty("Accept", rssAccept)
            verifyProviderHttp(LocalDiscoverySource.LIVE.label, connection.responseCode, retryDelay(connection))
            read(connection)
        }
    }

    private fun <T> request(source: LocalDiscoverySource, skipIfLimited: Boolean = false,
                            expected: TorznabEndpoint? = null,
                            work: (TorznabEndpoint, RequestScope) -> T): T? {
        scope.check()
        val endpoint = synchronized(requestLock) {
            val configured = credentials.localDiscovery(source)
            if (expected != null && !expected.matchesDiscoveryEndpoint(configured)) {
                throw ProviderFailure("The saved source changed. Reopen its settings.", problem = ProviderProblem.CONFIGURATION)
            }
            if (configured == null) return null
            if (source == LocalDiscoverySource.LIVE && expected == null && needsLiveTest()) {
                throw ProviderFailure("Test the saved Direct Torznab source before searching.",
                    problem = ProviderProblem.CONFIGURATION)
            }
            val now = System.currentTimeMillis()
            val next = settings.getLong(key(source, "next"), 0)
            if (next > now || source in active) {
                if (skipIfLimited) return null
                val seconds = ceil((next - now).coerceAtLeast(0) / 1_000.0).toLong()
                throw ProviderFailure("${source.label} is limited. Wait ${seconds.coerceAtLeast(1)} seconds before retrying.",
                    problem = ProviderProblem.RATE_LIMIT)
            }
            active.add(source)
            settings.edit().putLong(key(source, "next"), now + source.intervalMs).apply()
            configured
        }
        val current = scope.child()
        var detach: (() -> Unit)? = null
        try {
            detach = scope.onCancellation(current::cancel)
            val result = current.limitSearch(25_000) { work(endpoint, current).also { current.check() } }
            settings.edit().putLong(key(source, "last"), System.currentTimeMillis())
                .remove(key(source, "error")).remove(key(source, "problem")).apply {
                    if (source == LocalDiscoverySource.LIVE && expected != null) remove(key(source, "needs-test"))
                }.apply()
            return result
        } catch (error: IOException) {
            scope.check()
            val failure = error as? ProviderFailure ?: try {
                current.check()
                providerNetworkError(source.label, error)
            } catch (deadline: ProviderFailure) {
                deadline
            }
            val retry = failure.retryAfterMs ?: if (source == LocalDiscoverySource.FEED &&
                failure.problem != ProviderProblem.RATE_LIMIT) 15 * 60_000L else source.intervalMs
            val now = System.currentTimeMillis()
            settings.edit().putLong(key(source, "next"), now + retry.coerceIn(source.intervalMs, Long.MAX_VALUE - now))
                .putString(key(source, "error"), failure.message).putString(key(source, "problem"), failure.problem.name).apply()
            throw failure
        } finally {
            detach?.invoke()
            synchronized(requestLock) { active.remove(source) }
        }
    }

    private fun key(source: LocalDiscoverySource, field: String) = "${source.slot}-$field"

    private fun List<TorznabReference>.withoutSecret(secret: String) =
        if (secret.isEmpty()) this else filterNot { it.title.contains(secret) }

    private fun header(connection: HttpURLConnection, name: String) = connection.getHeaderField(name)
        ?.takeIf { it.length <= 512 && it.none(Char::isISOControl) }

    private fun retryDelay(connection: HttpURLConnection): Long? {
        val value = header(connection, "Retry-After") ?: return null
        value.trim().toLongOrNull()?.takeIf { it >= 0 }?.let { return it.coerceAtMost(Long.MAX_VALUE / 1000) * 1000 }
        return runCatching { ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() }
            .getOrNull()?.minus(System.currentTimeMillis())?.coerceAtLeast(0)
    }

    private companion object {
        const val feedEtag = "local-discovery-feed-etag"
        const val feedModified = "local-discovery-feed-modified"
        const val rssAccept = "application/rss+xml, application/xml, text/xml"
        const val oneDay = 24 * 60 * 60 * 1_000L
        val requestLock = Any()
        val active = mutableSetOf<LocalDiscoverySource>()
    }
}
