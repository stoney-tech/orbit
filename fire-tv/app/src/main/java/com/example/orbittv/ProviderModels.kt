package com.example.orbittv

import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

internal enum class ProviderProblem {
    CONFIGURATION, AUTHENTICATION, ACCESS, DNS, TIMEOUT, TLS, CERTIFICATE, UNREACHABLE, INCOMPATIBLE, SERVER,
    RATE_LIMIT, FILE, FLAGGED, RUNTIME, MEDIA_DENIED, MEDIA_UNAVAILABLE
}

internal fun ProviderProblem.searchStatus() = when (this) {
    ProviderProblem.CONFIGURATION -> "Configuration required"
    ProviderProblem.AUTHENTICATION -> "Credentials rejected"
    ProviderProblem.ACCESS -> "Access denied"
    ProviderProblem.INCOMPATIBLE -> "Unsupported"
    ProviderProblem.FILE, ProviderProblem.MEDIA_UNAVAILABLE -> "File unavailable"
    ProviderProblem.MEDIA_DENIED -> "Media access denied"
    ProviderProblem.CERTIFICATE -> "Certificate verification failed"
    ProviderProblem.TLS -> "TLS connection failed"
    ProviderProblem.TIMEOUT -> "Request timed out"
    ProviderProblem.FLAGGED -> "File flagged by TorBox"
    ProviderProblem.RATE_LIMIT -> "Rate limited"
    ProviderProblem.RUNTIME -> "Runtime unavailable"
    else -> "Connection unavailable"
}

internal class ProviderFailure(
    message: String, val temporary: Boolean = false, val problem: ProviderProblem = ProviderProblem.SERVER,
    val retryAfterMs: Long? = null,
) : IOException(message)

internal fun providerNetworkError(label: String, failure: IOException): ProviderFailure {
    // SSLException alone does not establish a certificate error. Keep the original cause out of diagnostics.
    val causes = generateSequence<Throwable>(failure) { it.cause }.take(8).toList()
    return when {
        causes.any { it is javax.net.ssl.SSLPeerUnverifiedException || it is java.security.cert.CertificateException ||
            it is java.security.cert.CertPathValidatorException } ->
            ProviderFailure("Certificate verification failed for $label.", problem = ProviderProblem.CERTIFICATE)
        causes.any { it is java.net.SocketTimeoutException } ->
            ProviderFailure("$label did not respond in time.", true, ProviderProblem.TIMEOUT)
        causes.any { it is java.net.UnknownHostException } ->
            ProviderFailure("$label hostname could not be resolved.", true, ProviderProblem.DNS)
        causes.any { it is javax.net.ssl.SSLException } ->
            ProviderFailure("The TLS connection to $label failed.", problem = ProviderProblem.TLS)
        else -> ProviderFailure("Android could not reach $label.", true, ProviderProblem.UNREACHABLE)
    }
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

internal data class TorBoxFile @JvmOverloads constructor(
    val ref: TorBoxRef,
    val name: String,
    val folder: String,
    val bytes: Long?,
    val parent: String? = null,
    private val otherLabels: List<String> = emptyList(),
) {
    val identity by lazy(LazyThreadSafetyMode.PUBLICATION) {
        // A secondary label without a playable extension can disprove a match, never create one.
        val media = otherLabels.filter(::mediaFile)
        val member = memberIdentity(name, folder, parent, media)
        if (member?.episode == null || media.size == otherLabels.size) member
        else member.takeIf { memberIdentity(name, folder, parent, otherLabels) == it }
    }
    val title get() = identity?.display ?: cleanName(name)
}

internal val episodeNumber = Regex("""\bS(\d{1,2})[ ._-]*E(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodeTimes = Regex("""\b(\d{1,2})x(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodeWords = Regex("""\b(?:season|saison)[ -]+(\d{1,2})[ -]+(?:episode|ep)[ -]+(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val episodePrefix = Regex("""\b(?:S\d{1,2}[ ._-]*E|\d{1,2}x|(?:season|saison)[ -]+\d{1,2}[ -]+(?:episode|ep)[ -]+)\d{1,3}""", RegexOption.IGNORE_CASE)
private val folderSeason = Regex("""(?:^| )(?:(?:season|saison)[ -]+|s)(\d{1,2})(?=\b|$)""", RegexOption.IGNORE_CASE)
private val episodeOnly = Regex("""^(?:e|ep[ -]?|episode[ -]+)(\d{1,3})\b""", RegexOption.IGNORE_CASE)
private val additionalEpisode = Regex("""\b(?:e|ep|episode)[ -]*(\d{1,3})""", RegexOption.IGNORE_CASE)
private val auxiliaryFile = Regex("""\b(?:sample|trailer|featurette|extras?|bonus|behind the scenes|deleted scenes)\b""", RegexOption.IGNORE_CASE)
private val sequelSuffix = Regex("""\b(?:part|chapter|episode|volume) (?:\d+|[ivxlcdm]+)\b""", RegexOption.IGNORE_CASE)
private val yearNumber = Regex("""\b(?:19|20)\d{2}\b""")
private const val videoResolution = """(?:480p|576p|720p|1080[pi]|1440p|2160p|4k)"""
private val releaseTag = Regex("""\b(?:$videoResolution|web[- ]?dl|webrip|blu[- ]?ray|bdrip|remux|x26[45]|h26[45]|hevc|hdr10)\b""", RegexOption.IGNORE_CASE)
private val numericRange = Regex("""(?:^\s*[-+&]\s*(?!$videoResolution\b)\d|\b$videoResolution\s*[-+&]\s*\d{1,3}\b)""", RegexOption.IGNORE_CASE)
private val episodeExtra = Regex("""^\s*-\s*extras?\b""", RegexOption.IGNORE_CASE)
internal val imdbPattern = Regex("""tt\d{5,12}""", RegexOption.IGNORE_CASE)

// An E at the start of a title and a numeric resolution are not episode numbers.
// Check the entire suffix so a later episode marker cannot hide behind a release tag.
private fun hasEpisodeContinuation(tail: String) = numericRange.containsMatchIn(tail) ||
    additionalEpisode.containsMatchIn(tail) || episodeExtra.containsMatchIn(tail)

private fun hasEpisodeRange(value: String): Boolean {
    val first = episodePrefix.find(value) ?: return false
    return hasEpisodeContinuation(value.substring(first.range.last + 1))
}

private fun episodeMarkers(value: String) = sequenceOf(episodeNumber, episodeTimes, episodeWords)
    .flatMap { it.findAll(value) }.take(2).toList()

internal fun normalizeTitle(value: String) = value.lowercase(Locale.ROOT)
    .replace(Regex("""[^\p{L}\p{N}]+"""), " ").trim()

internal data class TitleIdentity @JvmOverloads constructor(
    val title: String,
    val year: Int?,
    val season: Int?,
    val episode: Int?,
    val imdb: String?,
    val tmdb: Long? = null,
) {
    val display: String get() = when {
        season != null && episode != null -> "$title · S${season.toString().padStart(2, '0')}E${episode.toString().padStart(2, '0')}"
        year != null -> "$title ($year)"
        else -> title
    }
    val workKey: String? get() = imdb?.let { "$it:${if (season == null) "movie" else "show"}" }

    fun matches(candidate: TitleIdentity): Boolean {
        if (season != candidate.season || episode != candidate.episode) return false
        if (tmdb != null && candidate.tmdb != null && tmdb != candidate.tmdb) return false
        if (year != null && candidate.year != year && !(imdb != null && imdb == candidate.imdb)) return false
        if (imdb != null) return imdb == candidate.imdb || (candidate.imdb == null &&
            !imdbPattern.matches(title) && normalizeTitle(title) == normalizeTitle(candidate.title))
        return normalizeTitle(title) == normalizeTitle(candidate.title)
    }

    companion object {
        fun parse(value: String): TitleIdentity? {
            val spaced = spacedFileName(value)
            if (hasEpisodeRange(spaced)) return null
            val markers = episodeMarkers(spaced)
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
            val trailingYear = release?.let { yearNumber.find(spaced, it.range.last + 1)?.value?.toInt() }
            if (year != null && trailingYear != null && year.value.toInt() != trailingYear) return null
            val imdb = imdbPattern.find(spaced)?.value?.lowercase(Locale.ROOT)
            val name = (if (year != null) head.take(year.range.first) else head)
                .replace(imdbPattern, "").trim(' ', '(', ')', '[', ']', '-', '·')
            if (name.isBlank() && imdb == null) return null
            return TitleIdentity(name.ifBlank { imdb.orEmpty() }, year?.value?.toInt() ?: trailingYear,
                episode?.groupValues?.get(1)?.toInt(), episode?.groupValues?.get(2)?.toInt(), imdb)
        }
    }
}


private fun spacedFileName(value: String): String =
    (if (mediaFile(value)) value.substringBeforeLast('.') else value).replace(Regex("[._]+"), " ").trim()

// IMDb tt0412142 lists House M.D. as the original title. Treat these as whole
// episode names only. Never strip suffixes from arbitrary series or movie names.
private val houseEpisodeNames = setOf("house", "house md", "house m d")
private const val houseImdb = "tt0412142"

private fun TitleIdentity.compatibleWithHouse() =
    (year == null || year == 2004) && (imdb == null || imdb.equals(houseImdb, true))

private fun TitleIdentity.isHouseAlias(name: String, candidate: String, other: TitleIdentity) =
    season != null && episode != null && name in houseEpisodeNames && candidate in houseEpisodeNames &&
        (year == 2004 || imdb.equals(houseImdb, true)) && compatibleWithHouse() && other.compatibleWithHouse()

internal fun TitleIdentity.matchesOrionItem(item: TitleIdentity): Boolean {
    if (item.season != null && item.season != season || item.episode != null && item.episode != episode) return false
    if (year != null && item.year != null && year != item.year) return false
    val name = lookupTitle(title)
    val listed = lookupTitle(item.title)
    if (season != null && name != listed && name in houseEpisodeNames && listed in houseEpisodeNames) {
        return isHouseAlias(name, listed, item) && playMatch(item) == PlayMatch.VERIFIED
    }
    return copy(season = null, episode = null).matches(item.copy(season = null, episode = null))
}

// Bare episode codes have no title to parse. Treat their coordinates as constraints, too.
internal fun TitleIdentity.acceptsOrionEpisode(name: String, numberedResponse: Boolean): Boolean {
    val base = spacedFileName(name)
    if (hasEpisodeRange(base) || auxiliaryFile.containsMatchIn(base)) return false
    if (imdb != null && imdbPattern.findAll(base).any { !it.value.equals(imdb, true) }) return false
    if (tmdb != null && tmdbTag.findAll(base).any { it.groupValues[1].toLong() != tmdb }) return false
    if (folderSeason.findAll(base).any { it.groupValues[1].toInt() != season }) return false
    val markers = episodeMarkers(base)
    if (markers.size > 1) return false
    val code = markers.firstOrNull()
    if (code != null) {
        if (code.groupValues[1].toInt() != season || code.groupValues[2].toInt() != episode) return false
        if (code.range.first == 0) return numberedResponse
        return fileIdentity(base)?.let(::playMatch) != null
    }
    val single = additionalEpisode.find(base)
    if (single != null && (single.groupValues[1].toInt() != episode ||
            hasEpisodeContinuation(base.substring(single.range.last + 1)))) return false
    // The response may describe a pack. Reject contradictory pack metadata before
    // requesting a cache check. TorBox must still verify the individual file.
    val pack = base.take(folderSeason.find(base)?.range?.first ?: base.length)
    val listedYear = TitleIdentity.parse(pack)?.year
    if (listedYear != null && year != null && listedYear != year) return false
    return numberedResponse
}

internal fun fileIdentity(name: String, folder: String = "", parent: String? = null): TitleIdentity? =
    memberIdentity(name, folder, parent, emptyList())

private val seasonSpan = Regex("""\b(?:s|season )(\d{1,2})\s*[-–]\s*s?(\d{1,2})\b""", RegexOption.IGNORE_CASE)
private val tmdbTag = Regex("""\btmdb[ :=-]+(\d{1,12})\b""", RegexOption.IGNORE_CASE)
private val collectionSuffix = Regex("""\s+complete (?:series|seasons?)\b.*""", RegexOption.IGNORE_CASE)

private val discDirectory = Regex("""(?:disc|disk)\s+\d{1,3}""", RegexOption.IGNORE_CASE)
private val specialMember = Regex("""\bspecials?(?:\s+\d+)?$""", RegexOption.IGNORE_CASE)

private val releaseDirectoryPrefix = Regex("""www\.[a-z]{2,63}\.[a-z]{2,24} +- +""", RegexOption.IGNORE_CASE)

// A file ID may have a display label, a different leaf and nested directories.
// Combine evidence only within that ID. A conflicting coordinate vetoes the whole member.
private fun memberIdentity(name: String, folder: String, parent: String?, otherLabels: List<String>): TitleIdentity? {
    val base = spacedFileName(cleanName(name))
    val leaves = (listOf(base) + otherLabels.map(::spacedFileName)).distinct()
    // Some providers repeat the complete release name in a decorated directory.
    // Only the redundant component may be ignored. Keep every other path constraint.
    val redundant = folder.takeIf { mediaFile(name) && name.substringBeforeLast('.') == it &&
        releaseTag.containsMatchIn(base) && episodeMarkers(base).size == 1 }
    val directories = parent.orEmpty().split('/').asReversed().filterNot { directory ->
        if (redundant == null || !directory.endsWith(redundant)) return@filterNot false
        val prefix = directory.dropLast(redundant.length)
        releaseDirectoryPrefix.matches(prefix) && !auxiliaryFile.containsMatchIn(spacedFileName(prefix)) &&
            prefix.split('.').none { specialMember.matches(it.substringBefore(' ')) }
    }
    val folders = (directories + folder).filter(String::isNotBlank).map(::spacedFileName).distinct()
    val releaseStart = releaseTag.find(base)?.range?.first ?: base.length
    val head = base.take(releaseStart).trim()
    if (auxiliaryFile.matches(head.substringAfterLast(" - ")) ||
        auxiliaryFile.containsMatchIn(base.substring(releaseStart)) ||
        head.endsWith(" sample", ignoreCase = true) || hasEpisodeRange(base)) return null
    val file = TitleIdentity.parse(base)
    val parts = leaves + folders
    val marked = leaves.filter { episodePrefix.containsMatchIn(it) || episodeOnly.containsMatchIn(it) }
    val mapped = if (marked.isEmpty()) folders.filter { directory ->
        val marker = episodeMarkers(directory).singleOrNull() ?: return@filter false
        val suffix = lookupTitle(directory.substring(marker.range.last + 1))
        // A displayed episode title alone cannot assign a number to a member.
        suffix.any(Char::isLetter) && leaves.any { suffix == lookupTitle(it) }
    } else emptyList()
    if (marked.isEmpty() && mapped.isEmpty()) {
        val matching = folders.mapNotNull(TitleIdentity::parse).firstOrNull { lookupTitle(it.title) == file?.title?.let(::lookupTitle) }
        return file?.copy(year = file.year ?: matching?.year, imdb = file.imdb ?: matching?.imdb)
    }
    if (parts.any { auxiliaryFile.containsMatchIn(it) || specialMember.containsMatchIn(it) ||
            hasEpisodeRange(it) || episodeMarkers(it).size > 1 }) return null
    val markers = parts.flatMap(::episodeMarkers)
    val short = parts.mapNotNull { value -> episodeOnly.find(value)?.also {
        if (hasEpisodeContinuation(value.substring(it.range.last + 1))) return null
    } }
    if (marked.any { episodePrefix.containsMatchIn(it) && episodeMarkers(it).isEmpty() }) return null
    val episode = (markers.map { it.groupValues[2].toInt() } + short.map { it.groupValues[1].toInt() })
        .distinct().singleOrNull() ?: return null
    val seasons = parts.flatMap { value ->
        folderSeason.findAll(value.replace(seasonSpan, " ")).map { it.groupValues[1].toInt() }.toList()
    } + markers.map { it.groupValues[1].toInt() }
    val season = seasons.distinct().singleOrNull() ?: return null
    if (folders.any { title -> seasonSpan.findAll(title).any {
        season !in it.groupValues[1].toInt()..it.groupValues[2].toInt()
    } }) return null
    val tags = parts.flatMap { label -> tmdbTag.findAll(label).map { it.groupValues[1].toLong() }.toList() }.distinct()
    if (tags.size > 1) return null
    val ids = parts.flatMap { value -> imdbPattern.findAll(value).map { it.value.lowercase(Locale.ROOT) }.toList() }.distinct()
    if (ids.size > 1) return null
    val leafTitles = marked.mapNotNull { value ->
        val marker = episodeMarkers(value).firstOrNull() ?: return@mapNotNull null
        if (marker.range.first == 0) return@mapNotNull null
        val parsed = TitleIdentity.parse(value) ?: return null
        parsed.takeUnless { imdbPattern.matches(it.title) }
    }
    val context = folders.mapNotNull { value ->
        if (discDirectory.matches(value)) return@mapNotNull null
        val cut = listOfNotNull(folderSeason.find(value)?.range?.first, episodeMarkers(value).firstOrNull()?.range?.first,
            seasonSpan.find(value)?.range?.first).minOrNull() ?: value.length
        val prefix = value.take(cut).replace(collectionSuffix, "").trim()
        // A numbered series folder constrains even a fully named leaf. Generic storage roots do not.
        val title = TitleIdentity.parse(prefix)?.takeUnless { imdbPattern.matches(it.title) || episodeOnly.containsMatchIn(prefix) }
            ?: return@mapNotNull null
        title to (cut < value.length || title.year != null)
    }
    val series = leafTitles.firstOrNull() ?: context.firstOrNull()?.first ?: return null
    val key = lookupTitle(series.title)
    fun sameTitle(other: TitleIdentity): Boolean {
        val candidate = lookupTitle(other.title)
        return key == candidate || key in houseEpisodeNames && candidate in houseEpisodeNames
    }
    if (leafTitles.any { !sameTitle(it) } || context.any { (title, explicit) -> explicit && !sameTitle(title) }) return null
    val years = leafTitles.mapNotNull { it.year } + context.mapNotNull { it.first.year } +
        folders.mapNotNull { label ->
            folderSeason.find(label)?.let { yearNumber.find(label, it.range.last + 1)?.value?.toInt() }
        }
    if (years.distinct().size > 1) return null
    // A trailing number may be an episode name. It cannot establish a missing
    // year, or safely overrule a different year on the title or its parent.
    val year = years.firstOrNull()
    if (year != null && leaves.any { label ->
            val beforeRelease = label.take(releaseTag.find(label)?.range?.first ?: label.length)
            val marker = episodeMarkers(beforeRelease).singleOrNull() ?: episodeOnly.find(beforeRelease)
            marker != null && yearNumber.findAll(beforeRelease, marker.range.last + 1).any { it.value.toInt() != year }
        }) return null
    return series.copy(season = season, episode = episode, year = year, imdb = ids.singleOrNull(), tmdb = tags.singleOrNull())
}

private val lookupMarks = Regex("""\p{M}+""")
internal fun lookupTitle(value: String) =
    normalizeTitle(java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKD)
        .replace(lookupMarks, "").replace("'", "").replace("’", ""))

internal enum class PlayMatch { VERIFIED, POSSIBLE }

internal fun TitleIdentity.playMatch(other: TitleIdentity): PlayMatch? {
    if ((season == null) != (episode == null) || season != other.season || episode != other.episode) return null
    if (year != null && other.year != null && year != other.year) return null
    if (tmdb != null && other.tmdb != null && tmdb != other.tmdb) return null
    val name = lookupTitle(title)
    val candidate = lookupTitle(other.title)
    if (name.isEmpty()) return null
    if (name != candidate && candidate != "$name group" && !isHouseAlias(name, candidate, other)) return null
    if (imdb != null && other.imdb != null) return PlayMatch.VERIFIED.takeIf { imdb.equals(other.imdb, true) }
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
