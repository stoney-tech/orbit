package com.example.orbittv

import java.text.Normalizer
import java.util.Locale
import kotlin.math.abs

/** Catalogue presentation only. A match always refers to a real item supplied by the caller. */
internal object CatalogueSpelling {
    private const val queryLimit = 160
    private const val candidateLimit = 4096
    private const val aliasLimit = 6
    private const val suggestionLimit = 3
    private val whitespace = Regex("""[\s\p{Z}]+""")
    private val latinAccents = Regex("""(\p{sc=Latin})\p{M}+""")
    private val separator = Regex("""[^\p{L}\p{M}\p{N}]+""")
    private val digits = Regex("""\p{Nd}+""")
    private val yearSuffix = Regex(""" (?:\(((?:18|19|20)[0-9]{2})\)|\[((?:18|19|20)[0-9]{2})]|((?:18|19|20)[0-9]{2}))$""")
    private val episodeSuffix = Regex(
        """ (?:s([0-9]{1,3}) ?e([0-9]{1,4})|([0-9]{1,3})x([0-9]{1,4})|season ([0-9]{1,3}) episode ([0-9]{1,4}))$""",
        RegexOption.IGNORE_CASE,
    )
    private val imdb = Regex("""tt[0-9]+""", RegexOption.IGNORE_CASE)
    private val duplicateLetter = Regex("""(\p{L})\1+""")
    private val word = Regex("""\S+""")
    private val editionWords = setOf("episode", "season", "part", "chapter", "volume", "cour")
    private val romanEdition = Regex("""(?=.)m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})""")
    private val editionNumbers = setOf(
        "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    )

    data class Query(
        val original: String,
        val providerTerm: String,
        val title: String,
        val year: Int?,
        val season: Int?,
        val episode: Int?,
        val titleMayIncludeYear: Boolean,
        val exactIdentifier: Boolean,
    )

    data class Candidate<T>(
        val key: String,
        val title: String,
        val year: Int?,
        val series: Boolean,
        val value: T,
        val aliases: List<String> = emptyList(),
        val season: Int? = null,
        val episode: Int? = null,
    )

    data class Match<T>(val value: T, val exact: Boolean, val distance: Int)

    fun parse(original: String): Query {
        var title = original.replace(whitespace, " ").trim()
        var year: Int? = null
        var season: Int? = null
        var episode: Int? = null
        var titleMayIncludeYear = false
        repeat(2) {
            val coordinates = if (season == null) episodeSuffix.find(title) else null
            val yearMatch = if (year == null) yearSuffix.find(title) else null
            if (coordinates != null) {
                val values = coordinates.groupValues.drop(1).filter(String::isNotEmpty)
                val candidateEpisode = values[1].toInt()
                if (candidateEpisode > 0) {
                    season = values[0].toInt()
                    episode = candidateEpisode
                    title = title.substring(0, coordinates.range.first)
                }
            } else if (yearMatch != null) {
                year = yearMatch.groupValues.drop(1).single(String::isNotEmpty).toInt()
                titleMayIncludeYear = yearMatch.groupValues[3].isNotEmpty()
                title = title.substring(0, yearMatch.range.first)
            }
        }
        // "Blade Runner 2049" could be a literal title. Ask for it literally first.
        val providerTerm = if (titleMayIncludeYear) "$title $year" else title
        return Query(original, providerTerm, title, year, season, episode, titleMayIncludeYear,
            imdb.matches(title))
    }

    private fun words(value: String): String {
        val lowercase = value.lowercase(Locale.ROOT)
        if (lowercase.all { it <= '\u007f' }) return lowercase.replace(separator, " ").trim()
        val decomposed = Normalizer.normalize(lowercase, Normalizer.Form.NFKD)
        // Other scripts use combining marks as part of the spelling.
        val folded = decomposed.replace(latinAccents) { it.groupValues[1] }
        return Normalizer.normalize(folded, Normalizer.Form.NFC).replace(separator, " ").trim()
    }

    private fun titleLength(value: String) =
        value.codePoints().filter { Character.isLetterOrDigit(it) }.count().toInt()

    /** An optional second query, to be used only after a successful miss without a credible record. */
    fun retryTerm(query: Query): String? {
        if (query.exactIdentifier || query.providerTerm.length !in 4..queryLimit) return null
        val normalized = words(query.title)
        if (titleLength(normalized) < 4) return null
        val repeated = word.findAll(normalized).filter { titleLength(it.value) >= 5 }
            .flatMap { token ->
                duplicateLetter.findAll(token.value).map {
                    val start = token.range.first + it.range.first
                    start until start + it.groupValues[1].length
                }
            }.take(2).toList().singleOrNull()
        if (repeated != null) {
            return normalized.removeRange(repeated)
        }
        return normalized.takeIf { query.titleMayIncludeYear || query.providerTerm.lowercase(Locale.ROOT) != it }
    }

    private class Key(value: String) {
        val normalized = words(value)
        private val tokens = normalized.split(' ')
        val letters = normalized.replace(" ", "").codePoints().toArray()
        val length = letters.count { Character.isLetterOrDigit(it) }
        val numbers = digits.findAll(normalized).map { it.value }.toList()
        val editions = tokens.filterIndexed { index, token ->
            val explicitEdition = tokens.getOrNull(index - 1) in editionWords
            (explicitEdition && token in editionNumbers) ||
                ((explicitEdition || index == tokens.lastIndex) && romanEdition.matches(token))
        }
    }
    private fun distance(query: Key, candidate: Key): Int? {
        if (query.numbers != candidate.numbers || query.editions != candidate.editions) return null
        if (query.normalized == candidate.normalized) return 0
        val left = query.letters
        val right = candidate.letters
        val longest = maxOf(query.length, candidate.length)
        if (minOf(query.length, candidate.length) < 4) return null
        if (left.contentEquals(right)) return 1
        val limit = if (longest >= 10) 2 else 1
        if (abs(left.size - right.size) > limit) return null
        if (longest <= 5 && left[0] != right[0] && !(left[0] == right[1] && left[1] == right[0])) return null
        return editDistance(left, right, limit).takeIf { it <= limit }
    }

    private fun editDistance(left: IntArray, right: IntArray, limit: Int): Int {
        // Optimal string alignment with a narrow band. Compare only viable one- or two-edit paths.
        val outside = limit + 1
        var twoBack = IntArray(right.size + 1) { outside }
        var previous = IntArray(right.size + 1) { minOf(it, outside) }
        var current = IntArray(right.size + 1) { outside }
        for (row in 1..left.size) {
            val first = maxOf(1, row - limit)
            val last = minOf(right.size, row + limit)
            current[first - 1] = if (first == 1) minOf(row, outside) else outside
            if (last < right.size) current[last + 1] = outside
            for (column in first..last) {
                val swap = row > 1 && column > 1 &&
                    left[row - 1] == right[column - 2] && left[row - 2] == right[column - 1]
                current[column] = minOf(
                    current[column - 1] + 1, previous[column] + 1,
                    previous[column - 1] + if (left[row - 1] == right[column - 1]) 0 else 1,
                    if (swap) twoBack[column - 2] + 1 else outside,
                )
            }
            val reuse = twoBack
            twoBack = previous
            previous = current
            current = reuse
        }
        return previous[right.size]
    }

    /**
     * Rank exact spellings and credible near matches. Ordinary partial/provider matches are absent
     * from this list. Keep them in the existing results and preserve the provider's order within ties.
     */
    fun <T> rank(query: Query, candidates: Iterable<Candidate<T>>): List<Match<T>> {
        if (query.exactIdentifier || query.providerTerm.length !in 2..queryLimit) return emptyList()
        val titleKey = Key(query.title)
        if (titleKey.letters.isEmpty()) return emptyList()
        val literalKey = if (query.titleMayIncludeYear) Key(query.providerTerm) else null
        val seen = mutableSetOf<String>()
        return candidates.asSequence().take(candidateLimit).mapNotNull { candidate ->
            val wrongEpisode = query.season != null && (!candidate.series ||
                (candidate.season != null && candidate.season != query.season) ||
                (candidate.episode != null && candidate.episode != query.episode))
            val wrongYear = literalKey == null && query.year != null && candidate.year != query.year
            if (wrongEpisode || wrongYear || candidate.key.isBlank() || !seen.add(candidate.key)) {
                return@mapNotNull null
            }
            val minimum = sequenceOf(candidate.title).plus(candidate.aliases.asSequence().take(aliasLimit))
                .filter { it.isNotBlank() && it.length <= queryLimit * 2 }
                .mapNotNull { title ->
                    val key = Key(title)
                    val dated = if (query.year == null || candidate.year == query.year) distance(titleKey, key) else null
                    val literal = literalKey?.let { distance(it, key) }
                    listOfNotNull(dated, literal).minOrNull()
                }.minOrNull()
            minimum?.let { Match(candidate.value, it == 0 && (query.season == null ||
                (candidate.season == query.season && candidate.episode == query.episode)), it) }
        }.sortedBy(Match<T>::distance).toList()
    }

    fun <T> suggestions(ranked: List<Match<T>>): List<T> =
        if (ranked.any(Match<T>::exact)) emptyList()
        else ranked.take(suggestionLimit).map(Match<T>::value)

    fun <T> suggestions(query: Query, candidates: Iterable<Candidate<T>>): List<T> =
        suggestions(rank(query, candidates))
}
