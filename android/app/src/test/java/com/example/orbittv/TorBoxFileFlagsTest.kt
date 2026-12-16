package com.example.orbittv

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TorBoxFileFlagsTest {
    private val account = TorBoxAccount(1, "fixture")
    private fun videos(files: String, infected: Boolean = false) = DirectProviders.torBoxVideos(
        listOf(JSONObject("""{"id":42,"download_finished":true,"is_infected":$infected,"files":[$files]}""")),
        TorBoxGroup.TORRENTS, account)

    @Test fun mixedPackKeepsOnlyCleanVideo() {
        val result = videos("""{"id":1,"name":"First.mkv","infected":true},
            {"id":2,"name":"Second.mkv","zipped":true},{"id":3,"name":"Third.mkv"}""")
        assertEquals(listOf("Third.mkv"), result.available().map { it.name })
        assertEquals(2, result.flagged.size)
    }

    @Test fun everyVideoFlaggedIsDistinctFromNoVideo() {
        val result = videos("""{"id":0,"name":"First.mp4","infected":true},
            {"file_id":2,"short_name":"Second.mkv","zipped":true},{"id":3,"name":"Readme.txt"}""")
        assertTrue(result.files.isEmpty())
        val failure = assertThrows(ProviderFailure::class.java) { result.available() }
        assertEquals(ProviderProblem.FLAGGED, failure.problem)
        assertEquals(flaggedMessage, failure.message)
        assertTrue(videos("""{"id":1,"name":"Notes.txt","infected":true}""").available().isEmpty())
    }

    @Test fun cleanFilesWithAbsentOrFalseFlagsStayPlayable() {
        val result = videos("""{"id":0,"name":"First.mp4"},{"id":1,"name":"Second.mkv","infected":false,"zipped":false}""")
        assertEquals(listOf(0L, 1L), result.available().map { it.ref.file })
        assertTrue(result.flagged.isEmpty())
    }

    @Test fun downloadInfectionStillBlocksCleanChildren() {
        assertTrue(videos("""{"id":1,"name":"Film.mp4"}""", infected = true).files.isEmpty())
    }

    @Test fun unrelatedFilesDoNotMaskOrTriggerAFlaggedEpisode() {
        val result = videos("""{"id":1,"name":"Orbit.Show.S01E01.mkv","zipped":true},
            {"id":2,"name":"Orbit.Show.S01E02.mkv"}""")
        val target = TitleIdentity("Orbit Show", null, 1, 1, null)
        assertEquals(ProviderProblem.FLAGGED, assertThrows(ProviderFailure::class.java) {
            result.available(target)
        }.problem)
        assertEquals(1, result.available(target.copy(episode = 2)).size)
        assertTrue(videos("""{"id":1,"name":"Other.Show.S01E01.mkv","zipped":true}""").available(target).isEmpty())
    }
}
