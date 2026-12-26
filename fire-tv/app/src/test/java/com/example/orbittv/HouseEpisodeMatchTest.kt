package com.example.orbittv

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class HouseEpisodeMatchTest {
    private val target = VideoIdentity("House", 2004, 1, 1, "tt0412142")
    private fun match(name: String, folder: String = "", parent: String? = null) =
        fileIdentity(name, folder, parent)?.let(target.match::playMatch)

    @Test fun singleEpisodeTitlesAndResolutionsAreNotRanges() {
        for (ep in 1..22) {
            val wanted = target.match.copy(episode = ep)
            val code = "S01E" + ep.toString().padStart(2, '0')
            for (suffix in listOf("-1080p", " - 720p WEB-DL", " - Everybody Lies", " - Epiphany",
                    "-480p", " - 1080i", "-4K", " - 2160p HEVC", "-EAC3", "-E-AC-3", "-1080p-10bit")) {
                val name = "House.M.D.2004.$code$suffix.mkv"
                val file = requireNotNull(fileIdentity(name)) { name }
                assertEquals(name, PlayMatch.VERIFIED, wanted.playMatch(file))
                assertEquals(file, TitleIdentity.parse(name))
                assertNull(wanted.copy(episode = ep + 1).playMatch(file))
            }
        }
        assertEquals(PlayMatch.VERIFIED, match("1x01 - Everything.mkv", "House.MD.2004.Season.1"))
        assertEquals(PlayMatch.VERIFIED, match("E01-1080p.mkv", "House.MD.2004.Season.1"))
        assertEquals(PlayMatch.POSSIBLE, match("House.S01E01-720p.mkv"))
        assertNull(match("House.MD.1986.S01E01-1080p.mkv"))
        assertNull(match("House.MD.tt12345678.S01E01 - Everybody Lies.mkv"))
        assertNull(match("Full.House.2004.S01E01-1080p.mkv"))
    }

    @Test fun trailingReleaseTagsNeverRescueRangesOrExtras() {
        for (marker in listOf("S01E01", "1x01", "E01", "Season 1 Episode 1")) {
            for (suffix in listOf("-02", "+02", "-1080p-02.WEB-DL", "-02-720p", " - E 02", "-E02", "-E02E03", " - EP 2", "-Episode.02",
                    "-1080p-02", " - 720p - E02", "-1080p - Episode 2", "-1080p-S01E02",
                    " - Everybody Lies - E02", "-Extras", " - 1080p.sample", " - 720p.Trailer")) {
                val name = "$marker$suffix.mkv"
                assertNull(name, match(name, "House.MD.2004.Season.1"))
                if (marker != "E01") assertNull(name, match("House.2004.$name"))
            }
        }
    }

    @Test fun separatePackRowsSelectOnlyTheRequestedUnflaggedFile() {
        val pack = JSONObject("""{"id":7,"name":"House.MD.2004.Season.1","download_finished":true,
            "files":[{"id":8,"name":"House.S01E02-1080p.mkv"},
                     {"id":6,"name":"S01E01-02.mkv"},
                     {"id":4,"name":"House.M.D.S01E01-720p.mkv","infected":true},
                     {"id":3,"name":"House.M.D.S01E01 - Everybody Lies.mkv"}]}""")
        for (hints in listOf(true, false)) {
            val result = DirectProviders.torBoxVideos(listOf(pack), TorBoxGroup.TORRENTS, TorBoxAccount(1, "fixture"), hints)
            val exact = result.available(target.match).single { it.identity?.let(target.match::playMatch) == PlayMatch.VERIFIED }
            assertEquals(TorBoxRef(1, TorBoxGroup.TORRENTS, 7, 3), exact.ref)
            assertEquals(target, exact.toMediaEntry(target).videoIdentity)
            assertEquals(4L, result.flagged.single().ref.file)
        }
    }

    @Test fun orionCanIdentifyTheSameDatedEpisodeUnderItsOriginalTitle() {
        val item = TitleIdentity("House M.D.", 2004, 1, 1, null)
        assertTrue(target.match.matchesOrionItem(item))
        assertTrue(target.match.copy(imdb = null).matchesOrionItem(item))
        for (other in listOf(item.copy(year = 1986), item.copy(episode = 2), item.copy(episode = null),
                item.copy(year = 1986, imdb = target.imdb), item.copy(episode = null, imdb = target.imdb),
                item.copy(season = 2), item.copy(year = null), item.copy(imdb = "tt12345678"),
                item.copy(title = "Full House"), item.copy(title = "House of Cards"))) {
            assertFalse(other.toString(), target.match.matchesOrionItem(other))
        }
        assertFalse(target.match.copy(season = null, episode = null).matchesOrionItem(item.copy(season = null, episode = null)))
    }

    @Test fun orionMetadataCannotOverrideAnExplicitFileConflict() {
        val wanted = target.match
        for (label in listOf("S01E02.mkv", "S02E01-1080p.mkv", "E02.mkv", "E01-E02.mkv",
                "House.S02", "House.2004.S01E01-02", "House.S01E01.S01E02", "House.2004.1x02",
                "House.1986.S01E01", "Full.House.S01E01", "S01E01-E02", "Season 1 Episode 1-2",
                "House.E02.mkv", "House.S01.Episode.02.mkv", "House.1986.S01", "House.tt12345678.S01",
                "S01E01-1080p.sample.mkv", "S01E01-720p.trailer.mkv", "S01E01.tt12345678.mkv")) {
            assertFalse(label, wanted.acceptsOrionEpisode(label, true))
        }
        assertTrue(wanted.acceptsOrionEpisode("S01E01-720p.mkv", true))
        assertTrue(wanted.acceptsOrionEpisode("House.2004.S01", true))
        assertTrue(wanted.acceptsOrionEpisode("House.M.D.S01E01-1080p.mkv", false))
        assertFalse(wanted.acceptsOrionEpisode("S01E01.mkv", false))
        assertFalse(wanted.acceptsOrionEpisode("House.S01", false))
    }

    @Test fun alternateNamesKeepExactCoordinatesForEveryFirstSeasonEpisode() {
        for (ep in 1..22) for (id in listOf(null, target.imdb)) {
            val wanted = target.match.copy(episode = ep, imdb = id)
            val code = "S01E" + ep.toString().padStart(2, '0')
            for (title in listOf("House", "House.M.D.", "House MD", "HOUSE_MD")) {
                val dated = requireNotNull(fileIdentity("$title.2004.$code.1080p.mkv"))
                assertEquals(PlayMatch.VERIFIED, wanted.playMatch(dated))
                assertEquals(PlayMatch.POSSIBLE, wanted.playMatch(dated.copy(year = null)))
                assertNull(wanted.playMatch(dated.copy(episode = ep + 1)))
                assertNull(wanted.playMatch(dated.copy(season = 2)))
            }
        }
    }

    @Test fun noFuzzyOrGlobalRewrite() {
        for (name in listOf("House of Cards", "Full House", "House MD Special", "House M", "House",
                "House MD", "House M.D.")) {
            assertNull(match("$name.2004.mkv"))
            assertNull(match("$name.1986.S01E01.mkv"))
            assertNull(match("$name.S01E01-E02.mkv"))
            assertNull(match("$name.S01E01.720p.trailer.mkv"))
        }
        for (name in listOf("House of Cards", "Full House", "House MD Special", "House M", "House MD Group"))
            assertNull(match("$name.2004.S01E01.mkv"))
        assertNull(target.match.copy(season = null, episode = null)
            .playMatch(TitleIdentity("House MD", 2004, null, null, target.imdb)))
        assertNull(target.match.copy(title = "Another").playMatch(TitleIdentity("Another MD", 2004, 1, 1, target.imdb)))
        assertNotEquals(lookupTitle("House"), lookupTitle("House MD"))
    }

    @Test fun onlyTheIdentifiedSeriesCanUseAlternateNames() {
        val undated = TitleIdentity("House M.D.", null, 1, 1, null)
        val byId = target.match.copy(year = null)
        assertNull(byId.copy(imdb = null).playMatch(undated))
        assertEquals(PlayMatch.VERIFIED, byId.playMatch(undated.copy(imdb = target.imdb)))
        assertEquals(PlayMatch.VERIFIED, target.match.copy(title = "House MD").playMatch(target.match))
        assertNull(target.match.playMatch(undated.copy(imdb = "tt12345678")))
        assertNull(target.match.copy(imdb = null).playMatch(undated.copy(imdb = "tt12345678")))
        assertNull(target.match.copy(imdb = "tt12345678").playMatch(undated.copy(imdb = "tt12345678")))
        assertNull(target.match.copy(year = 1986).playMatch(undated))
        assertNull(byId.playMatch(undated.copy(year = 1986)))
    }

    @Test fun episodeOnlyAndFolderNamesCannotOverrideConflictingEvidence() {
        assertEquals(PlayMatch.VERIFIED, match("House.MD.S01E01.mkv", "House (2004) Season 1"))
        assertEquals(PlayMatch.VERIFIED, match("S01E01.mkv", "House.M.D.2004.Season.1"))
        assertEquals(PlayMatch.VERIFIED, match("E01.mkv", "House.MD.2004", "Season 1"))
        assertNull(match("E01.mkv", "House.MD.2004", "Season 2"))
        for (range in listOf("E01-E02", "E01.E02", "EP01-02", "Episode 1 EP02", "E01.S01E02")) {
            assertNull(range, match("$range.mkv", "House.MD.2004.Season.1"))
        }
        assertEquals(PlayMatch.VERIFIED, match("E01-720p.mkv", "House.MD.2004.Season.1"))
        assertNull(match("House.M.D.S01E01.mkv", "House.1986.Season.1"))
        assertNull(match("House.MD.S01E01.mkv", "House.2004", "House.M.D.tt12345678"))
        assertNull(match("House.MD.1986.S01E01.mkv", "House.2004"))
        assertNull(match("House.MD.S01E01.mkv", "House.tt12345678"))
        assertNull(match("S01E01.S01E02.mkv", "House.MD.2004"))
        assertNull(match("E01.tt12345678.mkv", "House.MD.2004.Season.1"))
        assertNull(match("S01E01.mkv", "House.1986", "House.MD.2004"))
        assertNull(match("House.MD.S01E01.mkv", "House.MD.1986", "House.MD"))
    }

    @Test fun accountPackRetainsExactFileAndProviderFlags() {
        val pack = JSONObject("""{"id":9,"name":"House.2004.Season.1","download_finished":true,
            "files":[{"id":0,"name":"House.M.D.S01E01.mkv"},
                     {"id":1,"name":"House.M.D.S01E02.mkv"},
                     {"id":2,"name":"House.MD.S01E01.mkv","infected":true},
                     {"id":3,"name":"House.of.Cards.S01E01.mkv"}]}""")
        for (hints in listOf(true, false)) {
            val result = DirectProviders.torBoxVideos(listOf(pack), TorBoxGroup.TORRENTS, TorBoxAccount(1, "fixture"), hints)
            val selected = result.available(target.match).filter { it.identity?.let(target.match::playMatch) != null }.single()
            assertEquals(0L, selected.ref.file)
            assertEquals(9L, selected.ref.download)
            assertEquals(target, selected.toMediaEntry(target).videoIdentity)
            assertEquals(listOf(2L), result.flagged.map { it.ref.file })
        }
    }

    @Test fun ambiguousUndatedFilesStillRequireSelection() {
        val files = listOf("House.MD.S01E01.mkv", "House.M.D.S01E01.mp4").map { name ->
            val match = requireNotNull(match(name))
            PlaybackCandidate(MediaEntry(name, name, false, originalName = name), match, false, true)
        }
        assertTrue(scopedFiles(target, files, emptySet()).all { it.match == PlayMatch.POSSIBLE })
        assertEquals(PlayMatch.POSSIBLE, scopedFiles(target, files.take(1), setOf(1998, 2004)).single().match)
    }
}
