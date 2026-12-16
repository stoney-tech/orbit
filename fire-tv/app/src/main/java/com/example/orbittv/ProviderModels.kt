package com.example.orbittv

import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

internal enum class ProviderProblem {
    CONFIGURATION, AUTHENTICATION, ACCESS, DNS, TIMEOUT, TLS, UNREACHABLE, INCOMPATIBLE, SERVER, RATE_LIMIT, FILE, FLAGGED, RUNTIME
}

internal fun ProviderProblem.searchStatus() = when (this) {
    ProviderProblem.CONFIGURATION -> "Configuration required"
    ProviderProblem.AUTHENTICATION -> "Credentials rejected"
    ProviderProblem.ACCESS -> "Access denied"
    ProviderProblem.INCOMPATIBLE -> "Unsupported"
    ProviderProblem.FILE -> "File unavailable"
    ProviderProblem.FLAGGED -> "File flagged by TorBox"
    ProviderProblem.RATE_LIMIT -> "Rate limited"
    ProviderProblem.RUNTIME -> "Runtime unavailable"
    else -> "Connection unavailable"
}

internal class ProviderFailure(
    message: String, val temporary: Boolean = false, val problem: ProviderProblem = ProviderProblem.SERVER,
    val retryAfterMs: Long? = null,
) : IOException(message)

internal fun providerNetworkError(label: String, failure: IOException): ProviderFailure = when (failure) {
    is java.net.UnknownHostException -> ProviderFailure("$label hostname could not be resolved.", true, ProviderProblem.DNS)
    is java.net.SocketTimeoutException -> ProviderFailure("$label did not respond in time.", true, ProviderProblem.TIMEOUT)
    is javax.net.ssl.SSLException ->
        ProviderFailure("Android could not verify the TLS connection to $label.", problem = ProviderProblem.TLS)
    else -> ProviderFailure("Android could not reach $label.", true, ProviderProblem.UNREACHABLE)
}

internal fun verifyProviderHttp(label: String, code: Int, retryAfterMs: Long? = null) {
    if (code in 200..299) return
    throw when (code) {
        401 -> ProviderFailure("$label rejected the API credentials.", problem = ProviderProblem.AUTHENTICATION)
        403 -> ProviderFailure("$label denied access to this operation.", problem = ProviderProblem.ACCESS)
        429 -> ProviderFailure("$label rate limit reached.", true, ProviderProblem.RATE_LIMIT, retryAfterMs)
        404 -> ProviderFailure("$label could not find the requested resource.", problem = ProviderProblem.FILE)
        in 300..399 -> ProviderFailure("$label redirected the request. Use its final HTTPS endpoint.", problem = ProviderProblem.INCOMPATIBLE)
        in 500..599 -> ProviderFailure("$label is temporarily unavailable.", true, retryAfterMs = retryAfterMs)
        else -> ProviderFailure("$label could not complete the request.")
    }
}

internal enum class OptionalDiscovery(val label: String) {
    AVAILABILITY("Availability service"),
    LOCAL_TORZNAB("Combined discovery sources"),
    IMPORTED_CATALOGUE("Imported catalogue"),
    SUBSCRIBED_RSS("Subscribed RSS feed"),
    DIRECT_TORZNAB("Direct Torznab query"),
    REMOTE_TORZNAB("Hosted Torznab"),
    PAIRED_TORZNAB("Paired Torznab computer"),
}

internal fun torBoxAvailabilityBase(value: String): URI? {
    val uri = runCatching { URI(value.trim()) }.getOrNull() ?: return null
    return uri.takeIf {
        it.scheme == "https" && !it.host.isNullOrBlank() && it.rawUserInfo == null &&
            it.rawQuery == null && it.rawFragment == null
    }
}

internal enum class TorBoxGroup(val path: String, val idField: String, val label: String) {
    TORRENTS("torrents", "torrent_id", "Torrents"),
    USENET("usenet", "usenet_id", "Usenet"),
    WEB("webdl", "web_id", "Web downloads"),
}

internal data class TorBoxRef(val account: Long, val group: TorBoxGroup, val download: Long, val file: Long) {
    override fun toString() = "orbit-torbox://library/$account/${group.path}/$download/$file"

    companion object {
        fun parse(value: String): TorBoxRef? {
            if (!value.startsWith("orbit-torbox://library/")) return null
            val parts = value.removePrefix("orbit-torbox://library/").split('/')
            if (parts.size != 4) return null
            return TorBoxRef(
                parts[0].toLongOrNull()?.takeIf { it > 0 } ?: return null,
                TorBoxGroup.entries.firstOrNull { it.path == parts[1] } ?: return null,
                parts[2].toLongOrNull()?.takeIf { it > 0 } ?: return null,
                parts[3].toLongOrNull()?.takeIf { it >= 0 } ?: return null,
            )
        }
    }
}

internal data class TorBoxFile(
    val ref: TorBoxRef,
    val name: String,
    val folder: String,
    val bytes: Long?,
    val parent: String? = null,
) {
    val identity get() = fileIdentity(name, folder, parent)
    val title get() = identity?.display ?: cleanName(name)
}

internal val episodeNumber = Regex("""\bS(\d{1,2})[ ._-]*E(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodeTimes = Regex("""\b(\d{1,2})x(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodeWords = Regex("""\b(?:season|saison)[ -]+(\d{1,2})[ -]+(?:episode|ep)[ -]+(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodeRange = Regex("""\b(?:S\d{1,2}[ ._-]*E|\d{1,2}x)\d{1,3}(?:[ ._-]*E\d|[ ]*-[ ]*(?:E|(?!19\d{2}\b|20\d{2}\b)\d))""", RegexOption.IGNORE_CASE)
private val folderSeason = Regex("""(?:^| )(?:(?:season|saison)[ -]+|s)(\d{1,2})(?=\b|$)""", RegexOption.IGNORE_CASE)
private val episodeOnly = Regex("""^(?:e|ep[ -]?|episode[ -]+)(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val auxiliaryFile = Regex("""\b(?:sample|trailer|featurette|extras?|bonus|behind the scenes|deleted scenes)\b""", RegexOption.IGNORE_CASE)
private val sequelSuffix = Regex("""\b(?:part|chapter|episode|volume) (?:\d+|[ivxlcdm]+)\b""", RegexOption.IGNORE_CASE)
private val yearNumber = Regex("""\b(?:19|20)\d{2}\b""")
private val releaseTag = Regex("""\b(?:480p|576p|720p|1080[pi]|1440p|2160p|4k|web[- ]?dl|webrip|blu[- ]?ray|bdrip|remux|x26[45]|h26[45]|hevc|hdr10)\b""", RegexOption.IGNORE_CASE)
// Only interpret extra tags after the requested title. "Web" can be part of "Madame Web".
private const val dtsHdMa = """\bdts hd ma (?:[12] 0|[2567] 1)\b"""
private val dtsHdMaTag = Regex(dtsHdMa)
private const val audioLabel = """(?:$dtsHdMa|atmos|(?:[1-9]|1[0-6])ch)"""
private const val movieTag = """(?:\d{3,4}p|1080i|4k|web(?: ?(?:dl|rip))?|blu(?: ?ray)?|b[dr]rip|dvd(?: ?rip)?|dl|(?:aac|ddp?|eac3|ac3|dts|truehd|atmos|flac|opus) ?(?:2 ?[01]|[57] ?1)|$audioLabel|dts|remux|hdtv|x26[45]|h ?26[45]|hevc|av1|hdr10)"""
private val movieTags = Regex("""$movieTag(?:\s+$movieTag)*""")

private val firstMovieTag = Regex("""^$movieTag """)
// VI can be a language tag, except at the start of the suffix or after Pt.
private val technicalTokens = Regex("""\b(?:$movieTag|[257] 1(?: [24])?|(?:8|10|12) bit|(?<= )(?<!\bpt )vi)\b""")
private val sequelNumber = Regex("""\b(?:part|chapter|volume|episode|(?:part|pt ?|chapter|vol(?:ume)?)?(?:[0-9]{1,3}|[ivxlcdm]+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand))\b""")
private fun numberedSuffix(suffix: String) = sequelNumber.containsMatchIn(technicalTokens.replace(suffix, " "))

// playMatch checks the parsed title. Also check words hidden by a year or release tag.
private fun hasDtsLeftovers(spaced: String, title: String): Boolean {
    val normalized = lookupTitle(spaced.replace(imdbPattern, ""))
    if (!dtsHdMaTag.containsMatchIn(normalized)) return false
    val tail = normalized.removePrefix(lookupTitle(title))
    val words = technicalTokens.replace(tail, " ")
    return !sequelNumber.containsMatchIn(words) && yearNumber.replace(words, " ").isNotBlank()
}

internal fun movieSequel(filename: String, title: String): Boolean {
    val name = lookupTitle(spacedFileName(cleanName(filename)))
    val prefix = lookupTitle(title) + " "
    return name.startsWith(prefix) && numberedSuffix(name.drop(prefix.length))
}

// A number in the episode title is never independent series-year evidence.
internal fun episodeYears(value: String, beforeTitle: Boolean = false): Set<Int> {
    val name = spacedFileName(cleanName(value))
    val marker = episodeNumber.find(name) ?: return emptySet()
    val suffix = name.substring(marker.range.last + 1)
    val evidence = if (beforeTitle) suffix.substringBefore(" - ") else suffix
    return yearNumber.findAll(evidence).map { it.value.toInt() }.toSet()
}

internal val imdbPattern = Regex("""tt\d{5,12}""", RegexOption.IGNORE_CASE)

internal fun normalizeTitle(value: String) = value.lowercase(Locale.ROOT)
    .replace(Regex("""[^\p{L}\p{N}]+"""), " ").trim()

internal data class TitleIdentity(
    val title: String,
    val year: Int?,
    val season: Int?,
    val episode: Int?,
    val imdb: String?,
    val conflictingEpisodeYear: Boolean = false,
    val possibleSequel: Boolean = false,
) {
    val display: String get() = when {
        season != null && episode != null -> "$title · S${season.toString().padStart(2, '0')}E${episode.toString().padStart(2, '0')}"
        year != null -> "$title ($year)"
        else -> title
    }
    val workKey: String? get() = imdb?.let { "$it:${if (season == null) "movie" else "show"}" }

    fun matches(candidate: TitleIdentity): Boolean {
        if (candidate.possibleSequel) return false
        if (candidate.conflictingEpisodeYear && (imdb == null || imdb != candidate.imdb)) return false
        if (season != candidate.season || episode != candidate.episode) return false
        if (year != null && candidate.year != year && !(imdb != null && imdb == candidate.imdb)) return false
        if (imdb != null) return imdb == candidate.imdb || (candidate.imdb == null &&
            !imdbPattern.matches(title) && normalizeTitle(title) == normalizeTitle(candidate.title))
        return normalizeTitle(title) == normalizeTitle(candidate.title)
    }

    companion object {
        fun parse(value: String): TitleIdentity? {
            val spaced = spacedFileName(value)
            if (episodeRange.containsMatchIn(spaced)) return null
            val markers = sequenceOf(episodeNumber, episodeTimes, episodeWords).flatMap { it.findAll(spaced) }.take(2).toList()
            if (markers.size > 1) return null
            val episode = markers.firstOrNull()
            val release = releaseTag.find(spaced)
            val head = spaced.take(minOf(episode?.range?.first ?: spaced.length, release?.range?.first ?: spaced.length))
            // A year by itself can be the title. Keep it when there is no preceding name.
            val currentYear = java.time.Year.now().value
            val year = yearNumber.findAll(head).lastOrNull()?.takeIf {
                it.range.first > 0 && it.value.toInt() <= currentYear + 5
            }
            if (year != null && episode == null && sequelSuffix.containsMatchIn(spaced.substring(year.range.last + 1))) return null
            // Release metadata can supply a year only before the episode title begins.
            val metadata = if (episode != null && episodeNumber.matches(episode.value))
                spaced.take(episode.range.first) else spaced
            val trailingYear = release?.takeIf { it.range.last < metadata.length }
                ?.let { yearNumber.find(metadata, it.range.last + 1)?.value?.toInt() }
            if (year != null && trailingYear != null && year.value.toInt() != trailingYear) return null
            val parsedYear = year?.value?.toInt() ?: trailingYear
            val conflict = parsedYear != null && episode != null &&
                episodeYears(spaced, beforeTitle = true)
                    .any { it != parsedYear }
            val imdb = imdbPattern.find(spaced)?.value?.lowercase(Locale.ROOT)
            val name = (if (year != null) head.take(year.range.first) else head)
                .replace(imdbPattern, "").trim(' ', '(', ')', '[', ']', '-', '·')
            if (name.isBlank() && imdb == null) return null
            if (episode == null && hasDtsLeftovers(spaced, name)) return null
            return TitleIdentity(name.ifBlank { imdb.orEmpty() }, parsedYear,
                episode?.groupValues?.get(1)?.toInt(), episode?.groupValues?.get(2)?.toInt(), imdb, conflict,
                episode == null && movieSequel(spaced, name))
        }
    }
}


private fun spacedFileName(value: String): String =
    (if (mediaFile(value)) value.substringBeforeLast('.') else value).replace(Regex("[._]+"), " ").trim()

internal fun fileIdentity(name: String, folder: String = "", parent: String? = null): TitleIdentity? {
    val base = spacedFileName(cleanName(name))
    val releaseStart = releaseTag.find(base)?.range?.first ?: base.length
    val head = base.take(releaseStart).trim()
    if (auxiliaryFile.matches(head.substringAfterLast(" - ")) ||
        auxiliaryFile.containsMatchIn(base.substring(releaseStart)) ||
        head.endsWith(" sample", ignoreCase = true) || episodeRange.containsMatchIn(base)) return null
    val file = TitleIdentity.parse(base)
    val folders = listOfNotNull(parent, folder.takeIf(String::isNotBlank)).map(::spacedFileName)
    if (folders.isEmpty()) return file
    val folderTitles = folders.mapNotNull { name ->
        val title = name.take(folderSeason.find(name)?.range?.first ?: name.length).trim()
        TitleIdentity.parse(title)?.takeIf { it.season == null && it.episode == null }
    }
    // A folder can fill a missing year. Keep explicit file evidence for the target check.
    if (file != null && file.season != null) {
        val matching = folderTitles.firstOrNull { lookupTitle(it.title) == lookupTitle(file.title) }
        if (matching == null) return file
        val year = file.year ?: matching.year
        return file.copy(year = year, imdb = file.imdb ?: matching.imdb,
            conflictingEpisodeYear = file.conflictingEpisodeYear || (file.year == null && year != null &&
                episodeYears(base, beforeTitle = true).any { it != year }))
    }
    val code = sequenceOf(episodeNumber, episodeTimes, episodeWords).firstNotNullOfOrNull { it.find(base) }
    if (code != null && code.range.first == 0) {
        val series = folderTitles.firstOrNull() ?: return null
        return series.copy(conflictingEpisodeYear = series.year != null &&
            episodeYears(base, beforeTitle = true).any { it != series.year },
            season = code.groupValues[1].toInt(), episode = code.groupValues[2].toInt())
    }
    val episode = episodeOnly.find(base)?.groupValues?.get(1)?.toInt()
    if (episode != null) {
        val season = folders.firstNotNullOfOrNull { folderSeason.find(it)?.groupValues?.get(1)?.toInt() } ?: return null
        return folderTitles.firstOrNull()?.copy(season = season, episode = episode)
    }
    return file?.let { candidate ->
        val matching = folderTitles.firstOrNull { lookupTitle(it.title) == lookupTitle(candidate.title) }
        candidate.copy(year = candidate.year ?: matching?.year, imdb = candidate.imdb ?: matching?.imdb)
    }
}

private val lookupMarks = Regex("""\p{M}+""")
internal fun lookupTitle(value: String) =
    normalizeTitle(java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKD)
        .replace(lookupMarks, "").replace("'", "").replace("’", ""))

internal enum class PlayMatch { VERIFIED, POSSIBLE }

internal fun TitleIdentity.playMatch(other: TitleIdentity): PlayMatch? {
    if ((season == null) != (episode == null) || season != other.season || episode != other.episode) return null
    if (year != null && other.year != null && year != other.year) return null
    val name = lookupTitle(title)
    val candidate = lookupTitle(other.title)
    if (name.isEmpty()) return null
    val suffix = candidate.removePrefix("$name ")
    val tagged = season == null && candidate.startsWith("$name ")
    val sequel = tagged && firstMovieTag.containsMatchIn(suffix) && numberedSuffix(suffix)
    if (name != candidate && candidate != "$name group" && !sequel && !(tagged && movieTags.matches(suffix))) return null
    if (imdb != null && other.imdb != null && !imdb.equals(other.imdb, true)) return null
    if (sequel || other.possibleSequel) return PlayMatch.POSSIBLE
    if (imdb != null && other.imdb != null) return PlayMatch.VERIFIED
    if (other.conflictingEpisodeYear) return PlayMatch.POSSIBLE
    // Missing-year files need the full candidate set before deciding whether to play.
    return if (year != null && other.year != null) PlayMatch.VERIFIED else PlayMatch.POSSIBLE
}

internal fun TorBoxFile.toMediaEntry(target: VideoIdentity? = null): MediaEntry {
    val matched = target?.takeIf { value -> identity?.let(value.match::playMatch) == PlayMatch.VERIFIED }
    val parsed = identity?.let { VideoIdentity(it.title, it.year, it.season, it.episode, it.imdb) }
    return MediaEntry(ref.toString(), matched?.match?.display ?: title, false, originalName = name,
        seriesKey = matched?.watchKey ?: parsed?.watchKey, videoIdentity = matched ?: parsed)
}

internal val VideoIdentity.watchKey get() = (imdb ?: tmdb?.let { "tmdb:$it" })
    ?.let { "$it:${if (season == null) "movie" else "show"}" }

internal fun cleanName(name: String): String = name.substringAfterLast('/').substringAfterLast('\\')
    .filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }
    .trim().take(240)

internal fun mediaFile(name: String) = name.substringAfterLast('.').lowercase(Locale.ROOT) in
    setOf("mp4", "mkv", "webm", "m4v", "mov", "avi", "mpg", "mpeg", "ts", "m2ts", "3gp")

internal fun magnetHash(value: String): String? {
    val urn = Regex("""(?:^magnet:\?|&)xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})(?:&|$)""", RegexOption.IGNORE_CASE)
    if (!value.startsWith("magnet:?", ignoreCase = true)) return null
    val hash = urn.find(value)?.groupValues?.get(1) ?: return null
    if (hash.length == 40) return hash.lowercase(Locale.ROOT)
    val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
    val hex = StringBuilder()
    var bits = 0
    var buffer = 0
    for (letter in hash.uppercase(Locale.ROOT)) {
        buffer = (buffer shl 5) or alphabet.indexOf(letter)
        bits += 5
        if (bits >= 8) {
            bits -= 8
            hex.append(((buffer shr bits) and 255).toString(16).padStart(2, '0'))
        }
    }
    return hex.toString()
}

internal data class CdnAddress(val uri: URI, val carriesKey: Boolean) {
    override fun toString() = "TorBox download address"
}

internal fun validateCdn(value: String, key: String): CdnAddress? {
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    val host = uri.host?.lowercase(Locale.ROOT) ?: return null
    val cdnSuffix = Regex("""(?:^|\.)tb-cdn\.(?:io|cx|st|earth|pw|to)$""").containsMatchIn(host)
    val serviceHost = host == "torbox.app" || host.endsWith(".torbox.app")
    if (uri.scheme != "https" || !(cdnSuffix || serviceHost) ||
        host == "api.torbox.app" || uri.rawUserInfo != null || uri.port != -1 || uri.fragment != null) return null
    val decoded = runCatching { URLDecoder.decode(value, Charsets.UTF_8.name()) }.getOrNull() ?: return null
    val hasKey = key.isNotEmpty() && (value.contains(key) || decoded.contains(key))
    if (hasKey) {
        val parts = uri.rawQuery.orEmpty().split('&')
        val token = parts.singleOrNull { it.startsWith("token=") } ?: return null
        val decodedToken = runCatching { URLDecoder.decode(token.substringAfter('='), Charsets.UTF_8.name()) }.getOrNull()
        val rest = value.substringBefore('?') + parts.filter { it != token }.joinToString("&")
        if (!cdnSuffix || !uri.path.startsWith("/dld/") || decodedToken != key ||
            runCatching { URLDecoder.decode(rest, Charsets.UTF_8.name()).contains(key) }.getOrDefault(true)) return null
    }
    return CdnAddress(uri, hasKey)
}

internal data class ByteWindow(val first: Long, val last: Long, val total: Long) {
    companion object {
        fun parse(value: String?): ByteWindow? {
            val match = Regex("""bytes (\d+)-(\d+)/(\d+)""").matchEntire(value.orEmpty()) ?: return null
            val first = match.groupValues[1].toLongOrNull() ?: return null
            val last = match.groupValues[2].toLongOrNull() ?: return null
            val total = match.groupValues[3].toLongOrNull() ?: return null
            return ByteWindow(first, last, total).takeIf { first <= last && last < total }
        }
    }
}

internal data class CatalogueItem(
    val id: Long,
    val series: Boolean,
    val title: String,
    val description: String,
    val year: Int?,
    val backdrop: String?,
    val poster: String? = null,
    val genreIds: Set<Int> = emptySet(),
) {
    // Metadata alias for catalogue comparison. The displayed and playback titles stay canonical.
    var originalTitle: String? = null
    val route get() = if (series) "tv/$id" else "movie/$id"
    val identity get() = TitleIdentity(title, year, null, null, null)
}

internal data class CatalogueDetails(
    val imdb: String?,
    val seasons: List<Int>,
    val synopsis: String = "",
    val backdrop: String? = null,
    val logo: String? = null,
    val runtime: Int? = null,
    val genres: List<String> = emptyList(),
    val rating: String? = null,
    val cast: List<String> = emptyList(),
    val creators: List<String> = emptyList(),
    val seasonNames: Map<Int, String> = emptyMap(),
)
internal data class CatalogueGenre(val id: Int, val name: String, val series: Boolean)
internal data class CatalogueEpisode(
    val number: Int,
    val title: String,
    val released: Boolean,
    val still: String? = null,
    val runtime: Int? = null,
    val overview: String = "",
)
