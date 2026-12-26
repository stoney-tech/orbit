package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class EpisodeMemberPathTest {
    private val target = TitleIdentity("Generated Show", 2004, 1, 1, null)
    private val pack = "Generated Show (2004)"
    private val exact = "$pack S01E01.mkv"
    private val account = TorBoxAccount(1, "fixture-secret")

    private fun child(short: String, name: Any = "", path: String = "", id: Int = 0) =
        JSONObject().put("id", id).put("short_name", short).put("name", name).put("absolute_path", path)

    private fun check(expected: PlayMatch?, row: JSONObject, folder: String = pack) {
        val item = JSONObject().put("id", 1).put("name", folder).put("download_finished", true)
            .put("files", JSONArray().put(row))
        for (hints in listOf(true, false)) {
            val files = DirectProviders.torBoxVideos(listOf(item), TorBoxGroup.TORRENTS, account, hints).files
            assertEquals("hints=$hints", expected, files.singleOrNull()?.identity?.let(target::playMatch))
        }
    }

    @Test fun decoratedDirectoryMustRepeatBothReleaseAndLeafExactly() {
        val stem = "Generated Show S01E01 Pilot 1080p WEB-DL"
        fun row(label: String, leaf: String = stem) =
            child("$leaf.mkv", "$label/$leaf.mkv", "/storage/videos/$label/$leaf.mkv")
        val prefix = "www.index.example  -  "
        check(PlayMatch.POSSIBLE, row(prefix + stem), stem)
        val dated = "$pack S01E01 Pilot 1080p WEB-DL"
        check(PlayMatch.VERIFIED, row(prefix + dated, dated), dated)
        for (wrong in listOf("Other Show - $stem", "www.extras.example - $stem", "www.s02e01.example - $stem",
                "www.deleted.scenes - $stem", "www.specials.example - $stem",
                "www.index.example - Other Show S01E01 Pilot 1080p WEB-DL", prefix + stem + " Extended",
                prefix + stem.replace("01E01", "01E10"), prefix + stem.replace("01E01", "02E01"),
                "Specials/$prefix$stem", "Season 2/$prefix$stem", "Other Show (2004)/$prefix$stem"))
            check(null, row(wrong), stem)
        check(null, row(prefix + stem), "$stem Different Cut")
        check(null, row(prefix + stem, "$stem Sample"), stem)
    }

    @Test fun nestedPackAndDiscRetainSeriesAndSeason() {
        check(PlayMatch.VERIFIED, child("E01.mkv"), "$pack/Season 01")
        check(PlayMatch.VERIFIED, child("E01.mkv"), "$pack\\Season 01")
        check(PlayMatch.VERIFIED, child("E01.mkv", path = "$pack/Season 01/Disc 1/E01.mkv"), "Collection")
        check(null, child(exact), "Season 02/$pack")
        check(null, child(exact, path = "Other Show Season 01/$exact"))
        check(null, child(exact, path = "Specials/$exact"))
    }

    @Test fun numberedDirectoryRequiresAnExactPlayableLeafOnThisChild() {
        val path = "$pack/S01E01 - Dawn/Dawn.mkv"
        check(PlayMatch.VERIFIED, child("video.mkv", path = path), "Collection")
        check(PlayMatch.VERIFIED, child("Dawn.mkv", "video.mkv", path), "Collection")
        check(null, child("video.mkv", "Dawn", "$pack/S01E01 - Dawn/video.mkv"))
        check(null, child("video.mkv", path = "$pack/S01E02 - Dawn/Dawn.mkv"))
        check(null, child("Dawn.mkv", path = "$pack/S01E01 - Dusk/Dawn.mkv"))
        for (leaf in listOf("01.mkv", "Dawn.mkv", "Pilot.mkv", "S01E01-E02.mkv"))
            check(null, child(leaf), "$pack Season 01")
    }

    @Test fun secondaryLabelsCannotPromoteOrContradictTheFile() {
        for (label in listOf("Generated Show S01E02", "Generated Show (1998) S01E01", "Trailer",
            "Other Show S01E01", "S01E01E02", "S01E01-E02", "S01E01.srt", "Specials"))
            check(null, child(exact, label))
        check(null, child(exact, JSONObject().put("nested", "invalid")))
        check(null, child("video.mkv", "Generated Show (2004) S01E01"))
        check(PlayMatch.VERIFIED, child("Dawn", exact))
        check(PlayMatch.VERIFIED, child("S01E01.mkv"))
    }

    @Test fun separateRowsCannotSupplyEachOthersEpisodeTitleOrNumber() {
        val files = JSONArray().put(child("video.mkv", path = "$pack/S01E01 - Dawn/video.mkv"))
            .put(child("Dawn.mkv", id = 1))
        val item = JSONObject().put("id", 1).put("name", pack).put("download_finished", true).put("files", files)
        val found = DirectProviders.torBoxVideos(listOf(item), TorBoxGroup.TORRENTS, account)
        assertEquals(2, found.files.size)
        assertTrue(found.files.none { it.identity?.let(target::playMatch) != null })
    }
}
