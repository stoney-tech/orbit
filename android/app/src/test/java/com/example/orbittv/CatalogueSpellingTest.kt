package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class CatalogueSpellingTest {
    private data class Title(
        val id: String,
        val name: String,
        val year: Int?,
        val series: Boolean,
        val aliases: List<String>,
        val season: Int? = null,
        val episode: Int? = null,
    )

    @Test fun seriesWithoutCoordinatesCannotVerifyAnEpisode() {
        val show = title("tv:5", "Silo")
        val exact = show.copy(season = 2, episode = 4)
        assertFalse(rank("Silo S02E04", show).single().exact)
        assertFalse(rank("Silo S02E04", exact.copy(episode = null)).single().exact)
        assertTrue(rank("Silo S02E04", exact).single().exact)
        assertTrue(rank("Silo S02E04", exact.copy(season = 1)).isEmpty())
    }

    private fun title(id: String, name: String, year: Int? = 2023, series: Boolean = true, aliases: List<String> = emptyList()) =
        Title(id, name, year, series, aliases)

    private fun rank(input: String, vararg titles: Title) = CatalogueSpelling.rank(
        CatalogueSpelling.parse(input), titles.map {
            CatalogueSpelling.Candidate(it.id, it.name, it.year, it.series, it, it.aliases, it.season, it.episode)
        },
    )

    private fun suggested(input: String, vararg titles: Title) = CatalogueSpelling.suggestions(rank(input, *titles))

    @Test
    fun typoOperationsReturnTheSameRecord() {
        val silo = title("tv:1", "Silo")
        for (input in listOf("Sillo", "Siol", "Islo", "Sioo")) {
            val match = rank(input, silo).single()
            assertEquals(input, 1, match.distance)
            assertFalse(input, match.exact)
            assertSame(input, silo, suggested(input, silo).single())
        }
        val afterlight = title("tv:2", "Afterlight", 2026)
        assertSame(afterlight, suggested("Afterlght", afterlight).single())
    }

    @Test
    fun exactNormalizationComesFirstAndSuppressesTheCorrectionPanel() {
        val near = title("tv:1", "Silo")
        val exact = title("movie:2", "Sillo", 2019, false)
        val ranks = rank(" SiLLO ", near, exact)
        assertEquals(listOf(exact, near), ranks.map { it.value })
        assertEquals(listOf(true, false), ranks.map { it.exact })
        assertTrue(CatalogueSpelling.suggestions(ranks).isEmpty())
        val accent = title("movie:3", "Amélie : Le Film", 2001, false)
        assertTrue(rank("  AMeLie-le    film  ", accent).single().exact)
        assertTrue(rank("Spider Man", title("movie:4", "Spider-Man", 2002, false)).single().exact)
    }

    @Test
    fun meaningfulMarksRemainDistinctAndCanonicalMarkFormsAreExact() {
        val hindi = title("movie:1", "दिल")
        val differentHindi = title("movie:2", "दल")
        val hindiMatch = rank("दिल", differentHindi, hindi).single()
        assertSame(hindi, hindiMatch.value)
        assertTrue(hindiMatch.exact)

        val japanese = title("movie:3", "かぐや姫")
        val differentJapanese = title("movie:4", "かくや姫")
        val japaneseMatches = rank("かく\u3099や姫", differentJapanese, japanese)
        assertEquals(listOf(japanese, differentJapanese), japaneseMatches.map { it.value })
        assertEquals(listOf(true, false), japaneseMatches.map { it.exact })
        assertEquals("かぐや姫", CatalogueSpelling.retryTerm(CatalogueSpelling.parse("かく\u3099や姫!")))
    }

    @Test
    fun joinedWordsDoNotTieAnExactTitle() {
        val joined = title("movie:1", "Apart")
        val exact = title("movie:2", "A Part")
        val matches = rank("a    part", joined, exact)
        assertEquals(listOf(exact, joined), matches.map { it.value })
        assertEquals(listOf(true, false), matches.map { it.exact })
        assertSame(joined, suggested("a part", joined).single())
    }

    @Test
    fun combiningMarksDoNotTurnShortTitlesIntoFuzzyCandidates() {
        val exact = title("movie:1", "وَرْد")
        val different = title("movie:2", "وَعْد")
        assertSame(exact, rank("وَرْد", different, exact).single().value)
        assertNull(CatalogueSpelling.retryTerm(CatalogueSpelling.parse("وَرْد!")))
    }

    @Test
    fun explicitAndAmbiguousYearsKeepDistinctReleases() {
        val first = title("movie:1", "Well Spring", 2022, false)
        val second = title("movie:2", "Well Spring", 2026, false)
        val unknown = title("movie:3", "Well Spring", null, false)
        assertEquals(listOf(first, second, unknown), suggested("Well Springg", first, second, unknown))
        assertEquals(listOf(first), suggested("Well Springg (2022)", first, second, unknown))
        assertEquals(listOf(second), suggested("Well Springg 2026", first, second, unknown))
        val runner = title("movie:4", "Blade Runner 2049", 2017, false)
        assertTrue(rank("Blade Runner 2049", runner).single().exact)
        assertSame(runner, suggested("Blade Runer 2049", runner).single())
        assertTrue(rank("Blade Runner 2048", runner).isEmpty())
    }

    @Test
    fun originalTextAndExplicitCoordinatesAreRetained() {
        val original = "  Sillo   (2023) S02E04  "
        val query = CatalogueSpelling.parse(original)
        assertEquals(original, query.original)
        assertEquals("Sillo", query.providerTerm)
        assertEquals(2023, query.year)
        assertEquals(2, query.season)
        assertEquals(4, query.episode)
        for (order in listOf("Sillo 2x4 (2023)", "Sillo Season 2 Episode 4 2023")) {
            val reordered = CatalogueSpelling.parse(order)
            assertEquals(2, reordered.season)
            assertEquals(4, reordered.episode)
            assertEquals(2023, reordered.year)
        }
        val film = title("movie:1", "Silo", 2023, false)
        val wrongYear = title("tv:2", "Silo", 2022)
        val series = title("tv:3", "Silo")
        val wrongEpisode = title("tv:4", "Silo").copy(season = 2, episode = 5)
        val exactEpisode = title("tv:5", "Silo").copy(season = 2, episode = 4)
        assertEquals(listOf(series, exactEpisode), suggested(original, film, wrongYear, series, wrongEpisode, exactEpisode))
    }

    @Test
    fun verifiedAliasesKeepTheAnimeTitleTypeAndEpisode() {
        val series = title("tv:1", "Demon Slayer: Kimetsu no Yaiba", 2019, aliases = listOf("Kimetsu no Yaiba", "鬼滅の刃"))
        val film = title("movie:2", "Demon Slayer", 2020, false, listOf("Kimetsu no Yaiba"))
        assertSame(series, rank("Kimetsu no Yaiba S03E11", film, series).single().value)
        assertSame(series, suggested("Kimestu no Yaiba S03E11", film, series).single())
        assertTrue(rank("鬼滅の刃", series).single().exact)
        val query = CatalogueSpelling.parse("Kimestu no Yaiba S03E11")
        assertEquals(3, query.season)
        assertEquals(11, query.episode)
    }

    @Test
    fun unrelatedOrAmbiguousShortQueriesAndChangedTitleNumbersAreRejected() {
        val silo = title("tv:1", "Silo")
        for (input in listOf("Si", "Slo", "Milo", "Mountain", "tt1234567")) assertTrue(suggested(input, silo).isEmpty())
        val chain = title("movie:2", "28 Years Later", 2025, false)
        assertTrue(suggested("29 Years Later", chain).isEmpty())
        assertTrue(suggested("It Chapter III", title("movie:3", "It Chapter II", 2019, false)).isEmpty())
        assertTrue(suggested("Dune Part One", title("movie:4", "Dune Part Two", 2024, false)).isEmpty())
        assertTrue(suggested("Final Fantasy XIV", title("series:5", "Final Fantasy XVI")).isEmpty())
    }

    @Test
    fun retriesAreOptionalAndBoundedToOneEvidenceBasedVariant() {
        fun retry(input: String) = CatalogueSpelling.retryTerm(CatalogueSpelling.parse(input))
        assertEquals("silo", retry("Sillo (2023) S02E04"))
        assertEquals("the good place", retry("The Goood Place"))
        assertEquals("spider man", retry("Spider-Man"))
        assertEquals("well spring", retry("Well Spring 2022"))
        assertEquals("well spring", retry("Well Springg 2022"))
        assertNull(retry("Siol"))
        assertNull(retry("Slo"))
        assertNull(retry("tt1234567"))
        assertNull(retry("Sillo Sceen"))
        assertNull(retry("A B C"))
        assertEquals(listOf("1", "2", "3"), suggested(
            "Silllo", *(1..5).map { title("$it", "Sillo", 2020 + it) }.toTypedArray(),
        ).map { it.id })
    }
}
