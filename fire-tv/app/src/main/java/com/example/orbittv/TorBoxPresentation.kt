package com.example.orbittv

import java.util.Locale

/** Display metadata only. Never use a poster match as the file's playback identity. */
internal data class TorBoxArtKey(val title: String, val year: Int?, val series: Boolean) {
    fun cachedPoster(items: List<CatalogueItem>): CatalogueItem? = items.asSequence()
        .filter { it.series == series && !it.poster.isNullOrBlank() && (year == null || year == it.year) }
        .filter { lookupTitle(it.title) == title || it.originalTitle?.let(::lookupTitle) == title }
        .distinctBy { it.route }.singleOrNull()
}

internal data class TorBoxPresentation(
    val file: TorBoxFile,
    val title: String,
    val year: Int?,
    val episode: String?,
    val quality: List<String>,
    val metadata: List<String>,
    val artwork: VideoIdentity?,
) {
    val display = when {
        episode != null -> "$episode  ·  $title"
        year != null -> "$title ($year)"
        else -> title
    }
    val initials = title.split(' ').filter { it.firstOrNull()?.isLetterOrDigit() == true }
        .take(2).joinToString("") { it.take(1) }.uppercase(Locale.ROOT)
    val key = artwork?.let {
        TorBoxArtKey(lookupTitle(it.title), it.year, it.season != null || it.episode != null || it.seasons.isNotEmpty())
    }

    companion object {
        private val resolution = Regex("""\b(2160p|4k|1080[pi]|720p|576p|480p)\b""", RegexOption.IGNORE_CASE)
        private val hdr = Regex("""\bHDR(?:10\+?)?\b""", RegexOption.IGNORE_CASE)
        private val dolby = Regex("""\b(DV|DoVi|Dolby[ .-]?Vision)\b""", RegexOption.IGNORE_CASE)
        private val codec = Regex("""\b(?:[xh][. -]?26[45]|HEVC|AV1|AVC)\b""", RegexOption.IGNORE_CASE)
        private val packSeason = Regex("""\b(?:S|Season[ .-]*)(\d{1,2})\b""", RegexOption.IGNORE_CASE)
        private val noise = Regex("""(?i)\b(?:HQ\s+HDRip|HDRip|HDR|DV|DoVi|AMZN|BluRay|WEB[- ]?DL|HEVC|AV1|[HX] ?26[45])\b.*""")
        private val generic = Regex("""(?:video|movie|file|unknown|untitled)(?:[ -]?\d+)?""", RegexOption.IGNORE_CASE)
        private val separators = Regex("""[._\s]+""")

        private fun clean(value: String) = cleanName(value).replace(separators, " ")
            .replace(noise, "").trim(' ', '-', '[', ']', '(', ')').takeIf { lookupTitle(it).isNotBlank() && !generic.matches(it) }

        private fun size(bytes: Long): String {
            val units = listOf("B", "KB", "MB", "GB", "TB")
            var amount = bytes.toDouble()
            var unit = 0
            while (amount >= 1000 && unit < units.lastIndex) { amount /= 1000; unit++ }
            return String.format(Locale.ROOT, "%.2f", amount).trimEnd('0').trimEnd('.') + " " + units[unit]
        }

        fun from(file: TorBoxFile): TorBoxPresentation {
            val name = cleanName(file.name)
            val stem = if (mediaFile(name)) name.substringBeforeLast('.') else name
            val folder = cleanName(file.folder).replace(separators, " ")
            val season = packSeason.find(folder)
            val pack = TitleIdentity.parse(folder.take(season?.range?.first ?: folder.length))
            val parsed = file.identity
            val code = episodeNumber.find(stem.replace('_', ' '))
            val s = parsed?.season ?: code?.groupValues?.get(1)?.toIntOrNull()
            val e = parsed?.episode ?: code?.groupValues?.get(2)?.toIntOrNull()
            val episode = if (s != null && e != null) "S${s.toString().padStart(2, '0')}E${e.toString().padStart(2, '0')}" else null
            val title = parsed?.title?.let(::clean) ?: pack?.title?.let(::clean)
                ?: clean(stem)?.takeUnless { resolution.matches(it) || code?.value == it }
            val year = parsed?.year ?: pack?.takeIf { title != null && lookupTitle(title) == lookupTitle(it.title) }?.year
            val tags = "$stem $folder".replace('_', ' ')
            val quality = buildList {
                resolution.find(tags)?.value?.lowercase(Locale.ROOT)?.let { add(if (it == "4k") "4K" else it) }
                if (dolby.containsMatchIn(tags)) add("DV")
                if (hdr.containsMatchIn(tags)) add("HDR")
                codec.find(tags)?.value?.uppercase(Locale.ROOT)?.let {
                    add(when (it.last()) { '5' -> "H.265"; '4' -> "H.264"; else -> it })
                }
            }
            val meta = listOfNotNull(name.substringAfterLast('.', "").takeIf { mediaFile(name) }?.uppercase(Locale.ROOT),
                file.bytes?.takeIf { it > 0 }?.let(::size), file.ref.group.label)
            val art = title?.let { VideoIdentity(it, year, s, e, parsed?.imdb) }
            return TorBoxPresentation(file, title ?: "Untitled video", year, episode, quality, meta, art)
        }

        fun groups(files: List<TorBoxFile>): List<TorBoxPack> =
            files.groupBy { it.ref.download }.values.map { entries ->
                val rows = entries.map(::from)
                val first = rows.first()
                val folder = cleanName(first.file.folder).replace(separators, " ")
                val season = packSeason.find(folder)
                val pack = TitleIdentity.parse(folder.take(season?.range?.first ?: folder.length))
                val heading = pack?.title?.let(::clean) ?: first.title
                // A season directory can also contain bare chapter numbers or episode titles.
                // Share only the poster. Each row still holds its original label, episode and file.
                val seasonNumber = season?.groupValues?.get(1)?.toIntOrNull()
                if (entries.size > 1 && seasonNumber != null && pack != null) {
                    val art = VideoIdentity(heading, pack.year ?: rows.mapNotNull { it.year }.distinct().singleOrNull(),
                        season = seasonNumber, imdb = pack.imdb)
                    TorBoxPack(heading, rows.map { it.copy(artwork = art) })
                } else TorBoxPack(heading, rows)
            }
    }
}

internal data class TorBoxPack(val title: String, val rows: List<TorBoxPresentation>)
