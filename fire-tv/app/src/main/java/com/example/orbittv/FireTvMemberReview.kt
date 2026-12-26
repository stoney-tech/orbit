package com.example.orbittv

import org.json.JSONObject

/** One private review of already owned videos. The normal search plan and its settings stay intact. */
internal object FireTvMemberReview {
    fun methods(ready: List<ProviderSearchMethod>) = ready.filter {
        it == ProviderSearchMethod.TORBOX || it == ProviderSearchMethod.TORBOX_API || it == ProviderSearchMethod.LOCAL
    }

    fun allowReference(blockAdditions: Boolean, alreadyOwned: Boolean) = !blockAdditions || alreadyOwned

    // Never choose one account item from a partial page or between two plausible downloads.
    fun ambiguous(page: TorBoxSearchPage) = page.incomplete || page.hasMore ||
        page.hits.filter { it.mayMatch }.map { it.download }.distinct().size > 1

    private val marker = Regex("""\b(?:s(\d{1,2})\s*e|(\d{1,2})x)(\d{1,3})\b""", RegexOption.IGNORE_CASE)
    private val season = Regex("""\b(?:season\s*|s)(\d{1,2})\b""", RegexOption.IGNORE_CASE)
    private val number = Regex("""\b(?:episode|ep|e)\s*\d{1,3}\b""", RegexOption.IGNORE_CASE)
    private val extra = Regex("""\b(?:specials?|samples?|extras?|trailers?|featurettes?|bonus|deleted scenes|behind the scenes)\b""", RegexOption.IGNORE_CASE)
    private val ordinal = Regex("""^\d{1,3}(\b|$)""")

    // Describe a label's shape only. These indicators NEVER introduce a match or a source.
    private fun shape(value: String?, target: TitleIdentity): String {
        if (value.isNullOrBlank()) return "NONE"
        val text = value.take(2048).replace(Regex("[._-]"), " ").trim()
        if (extra.containsMatchIn(text)) return "AUX"
        val codes = marker.findAll(text).map { m ->
            (m.groupValues[1].ifEmpty { m.groupValues[2] }.toInt() to m.groupValues[3].toInt())
        }.distinct().toList()
        if (codes.size > 1) return "MULTI"
        codes.singleOrNull()?.let {
            return if (it.first != target.season) "OTHER_S" else if (it.second != target.episode) "OTHER_E" else "TARGET"
        }
        if (number.containsMatchIn(text)) return "EP"
        season.find(text)?.let { return if (it.groupValues[1].toInt() == target.season) "SEASON" else "OTHER_S" }
        if (ordinal.containsMatchIn(text)) return "ORD"
        return "LABEL"
    }

    private fun fields(row: JSONObject, name: String, expected: Int?): String {
        val keys = listOf(name, "${name}_number").filterNot { row.isNull(it) }
        if (keys.isEmpty()) return "NONE"
        val values = keys.map { row.opt(it)?.toString()?.toIntOrNull() ?: return "UNKNOWN" }
        return if (values.all { it == expected }) "AGREE" else "DIFFER"
    }

    // Use a single authoritative item. A missing or duplicate child key cannot donate any fields.
    fun summaries(target: TitleIdentity, item: JSONObject, files: List<TorBoxFile>): List<String> {
        val children = item.optJSONArray("files") ?: return emptyList()
        val rows = (0 until children.length()).mapNotNull { children.optJSONObject(it) }
            .groupBy { it.fileId() }
        val pack = shape(item.opt("name") as? String, target)
        val selected = files.sortedBy { it.ref.file }.take(64)
        return selected.mapIndexed { index, file ->
            val prefix = "member=F${(index + 1).toString().padStart(2, '0')}"
            val row = rows[file.ref.file]?.singleOrNull()
                ?: return@mapIndexed "$prefix verdict=UNAVAILABLE"
            fun label(field: String) = row.opt(field) as? String
            fun leaf(field: String) = shape(label(field)?.replace('\\', '/')?.substringAfterLast('/'), target)
            val original = listOf("short_name", "name", "absolute_path").mapNotNull { label(it) }
                .map { it.replace('\\', '/').substringBeforeLast('/', "") }.joinToString(" ")
            val identity = file.identity
            val verdict = when {
                identity == null -> "UNRESOLVED"
                identity.season == null -> "UNMAPPED"
                identity.season != target.season -> "OTHER_SEASON"
                identity.episode != target.episode -> "OTHER_EPISODE"
                target.playMatch(identity) == PlayMatch.VERIFIED -> "EXACT"
                target.playMatch(identity) == PlayMatch.POSSIBLE -> "CONFIRM"
                else -> "CONFLICT"
            }
            "$prefix short=${leaf("short_name")} name=${leaf("name")} absolute=${leaf("absolute_path")} " +
                "path=${shape(original, target)} pack=$pack stem=${shape(file.name, target)} " +
                "parents=${shape(file.parent, target)} folder=${shape(file.folder, target)} " +
                "seasonField=${fields(row, "season", target.season)} episodeField=${fields(row, "episode", target.episode)} verdict=$verdict"
        }
    }
}
