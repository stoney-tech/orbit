package com.example.orbittv

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.Reader
import java.net.URI
import java.time.LocalDate
import java.util.zip.GZIPInputStream

internal data class NetflixRank(
    val week: LocalDate,
    val series: Boolean,
    val rank: Int,
    val title: String,
    val season: String?,
) {
    val metadataRevision get() = "netflix-us-v2:$week:$title:$season"
}

// The Netflix chart can credit the author where the metadata catalogue uses the film title.
// Limit this rule to editorial chart entries and compare the entire remaining title.
private val netflixAuthorCredit = Regex("""^Dr\.?\s+Seuss(?:['’]s?)?\s+""", RegexOption.IGNORE_CASE)

internal val NetflixRank.catalogueAliasQuery: String?
    get() = title.replaceFirst(netflixAuthorCredit, "").takeIf { it != title && it.isNotBlank() }

internal fun NetflixRank.exactMatches(candidates: List<CatalogueItem>): List<CatalogueItem> {
    val name = lookupTitle(title)
    return candidates.filter { it.series == series && lookupTitle(it.title) == name }.distinctBy(CatalogueItem::route)
}

internal fun NetflixRank.exactAliasMatches(candidates: List<CatalogueItem>): List<CatalogueItem> {
    val name = catalogueAliasQuery?.let(::lookupTitle)?.takeIf(String::isNotBlank) ?: return emptyList()
    fun matches(value: String?) = value != null && lookupTitle(value.replaceFirst(netflixAuthorCredit, "")) == name
    return candidates.filter { it.series == series && (matches(it.title) || matches(it.originalTitle)) }
        .distinctBy(CatalogueItem::route)
}

internal class StreamHomeCache(context: Context) {
    private val store = context.getSharedPreferences("orbit_stream_dashboard", Context.MODE_PRIVATE)
    private val decoded = android.util.LruCache<String, Pair<String, List<CatalogueItem>>>(32)

    fun titles(section: String, revision: String? = null): List<CatalogueItem> = runCatching {
        if (revision != null && store.getString("$section:revision", null) != revision) return emptyList()
        val saved = store.getString(section, "[]").orEmpty()
        decoded.get(section)?.let { (json, items) -> if (json == saved) return items }
        val rows = JSONArray(saved)
        (0 until rows.length()).map { index ->
            val row = rows.getJSONObject(index)
            val genres = row.optJSONArray("genres") ?: JSONArray()
            CatalogueItem(row.getLong("id"), row.getBoolean("series"), row.getString("title"),
                row.optString("description"), row.optInt("year").takeIf { it > 0 },
                row.optString("backdrop").takeIf(String::isNotBlank), row.optString("poster").takeIf(String::isNotBlank),
                (0 until genres.length()).map { genres.getInt(it) }.toSet()).apply {
                originalTitle = row.optString("originalTitle").takeIf(String::isNotBlank)
            }
        }.also { decoded.put(section, saved to it) }
    }.getOrDefault(emptyList())

    fun save(section: String, titles: List<CatalogueItem>, revision: String? = null) {
        val rows = JSONArray(titles.map { title ->
            JSONObject().put("id", title.id).put("series", title.series).put("title", title.title)
                .put("originalTitle", title.originalTitle)
                .put("description", title.description).put("year", title.year)
                .put("backdrop", title.backdrop).put("poster", title.poster).put("genres", JSONArray(title.genreIds))
        })
        store.edit().putString(section, rows.toString()).putString("$section:revision", revision).apply()
    }
}

/** Netflix publishes an editorial chart independently of any Orbit playback providers. */
internal class NetflixChart(context: Context, private val scope: RequestScope) {
    private val cache = context.getSharedPreferences("orbit_netflix_chart", Context.MODE_PRIVATE)

    fun cached(): List<NetflixRank> = runCatching {
        val rows = JSONArray(cache.getString("ranks", "[]"))
        (0 until rows.length()).mapNotNull { index ->
            val row = rows.getJSONObject(index)
            val week = LocalDate.parse(row.getString("week"))
            if (week.isBefore(LocalDate.now().minusWeeks(5))) return@mapNotNull null
            NetflixRank(week, row.getBoolean("series"), row.getInt("rank"), row.getString("title"),
                row.optString("season").takeIf(String::isNotBlank))
        }
    }.getOrDefault(emptyList())

    fun refresh(): List<NetflixRank> {
        val previous = cached()
        val now = System.currentTimeMillis()
        if (previous.isNotEmpty() && now < cache.getLong("checked", 0) + REFRESH_INTERVAL) return previous
        return scope.open(URI(FEED), 12_000) { connection ->
            connection.setRequestProperty("Accept-Encoding", "gzip")
            cache.getString("modified", null)?.let { connection.setRequestProperty("If-Modified-Since", it) }
            when (connection.responseCode) {
                304 -> { cache.edit().putLong("checked", now).apply(); previous }
                200 -> {
                    if (connection.contentLengthLong > MAX_BYTES) throw IOException("Netflix chart exceeds the size limit.")
                    val source = connection.inputStream
                    val stream = if (connection.contentEncoding.equals("gzip", true)) GZIPInputStream(source) else source
                    val rows = stream.chartLimit().reader().use { input -> parseNetflixChart(input, scope::check) }
                    if (rows.isEmpty()) throw IOException("Netflix did not return a ranked chart.")
                    val data = JSONArray(rows.map { row -> JSONObject()
                        .put("week", row.week.toString()).put("series", row.series).put("rank", row.rank)
                        .put("title", row.title).put("season", row.season.orEmpty()) })
                    scope.check()
                    cache.edit().putString("ranks", data.toString()).putLong("checked", now)
                        .putString("modified", connection.getHeaderField("Last-Modified")).apply()
                    rows
                }
                else -> throw IOException("Netflix chart is temporarily unavailable.")
            }
        }
    }

    private fun InputStream.chartLimit() = object : FilterInputStream(this) {
        private var size = 0L
        private fun count(read: Int) {
            if (read > 0) size += read
            if (size > MAX_BYTES) throw IOException("Netflix chart exceeds the size limit.")
        }
        override fun read(): Int = `in`.read().also { if (it >= 0) count(1) }
        override fun read(buffer: ByteArray, offset: Int, length: Int): Int = `in`.read(buffer, offset, length).also(::count)
    }

    private companion object {
        const val FEED = "https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv"
        const val MAX_BYTES = 48L * 1024 * 1024
        const val REFRESH_INTERVAL = 24 * 60 * 60_000L
    }
}

internal fun parseNetflixChart(input: Reader, check: () -> Unit = {}): List<NetflixRank> = input.buffered().useLines { lines ->
    val rows = mutableMapOf<Pair<Boolean, Int>, NetflixRank>()
    var latest: LocalDate? = null
    lines.forEachIndexed { index, line ->
        if (index % 1024 == 0) check()
        val countryColumn = line.indexOf('\t') + 1
        if (countryColumn == 0 || !line.startsWith("US\t", countryColumn)) return@forEachIndexed
        val fields = line.split('\t', limit = 8)
        if (fields.size < 7) return@forEachIndexed
        val week = runCatching { LocalDate.parse(fields[2]) }.getOrNull() ?: return@forEachIndexed
        if (latest?.let { oldest -> week < oldest } == true) return@forEachIndexed
        val series = when (fields[3]) {
            "Films" -> false
            "TV" -> true
            else -> return@forEachIndexed
        }
        val rank = fields[4].toIntOrNull()?.takeIf { it in 1..10 } ?: return@forEachIndexed
        val title = fields[5].trim().takeIf { it.isNotBlank() && it.length <= 180 } ?: return@forEachIndexed
        if (latest != week) { rows.clear(); latest = week }
        val season = fields[6].trim().takeIf { it.isNotBlank() && it != "N/A" && it.length <= 180 }
        rows.putIfAbsent(series to rank, NetflixRank(week, series, rank, title, season))
    }
    rows.values.sortedWith(compareBy(NetflixRank::series, NetflixRank::rank))
}

internal fun recommendationGenres(
    available: List<CatalogueGenre>,
    viewing: List<Pair<Boolean, Set<Int>>>,
    candidates: List<CatalogueItem>,
): List<CatalogueGenre> {
    val scores = mutableMapOf<Pair<Boolean, Int>, Int>()
    viewing.forEachIndexed { index, (series, genreIds) ->
        genreIds.forEach { id -> scores.merge(series to id, (viewing.size - index) * 10, Int::plus) }
    }
    if (scores.isEmpty()) candidates.forEachIndexed { index, title ->
        title.genreIds.forEach { id -> scores.merge(title.series to id, (candidates.size - index), Int::plus) }
    }
    return available.filter { (it.series to it.id) in scores }
        .sortedWith(compareByDescending<CatalogueGenre> { scores[it.series to it.id] }.thenBy(CatalogueGenre::name))
        .distinctBy(CatalogueGenre::name).take(5)
}
