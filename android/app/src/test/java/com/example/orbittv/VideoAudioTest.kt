package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoAudioTest {
    private val stereo = VideoAudioTrack(1, "aac", language = "eng", selected = true)
    private val digitalPlus = VideoAudioTrack(2, "eac3", language = "en", sampleRate = 48_000)
    private val joc = digitalPlus.copy(profile = "Dolby Digital Plus + Dolby Atmos")
    private val trueHd = digitalPlus.copy(id = 3, codec = "truehd", profile = "Dolby TrueHD + Dolby Atmos")
    private val preferences = VideoAudioPreferences(preferAtmos = true)

    @Test fun classifiesVerifiedCodecProfiles() {
        assertEquals(VideoAudioFormat.DIGITAL_PLUS_ATMOS, joc.format)
        assertEquals(VideoAudioFormat.TRUEHD_ATMOS, trueHd.format)
        assertEquals(VideoAudioFormat.DIGITAL_PLUS, digitalPlus.copy(profile = "Atmos").format)
        assertEquals(VideoAudioFormat.TRUEHD, trueHd.copy(profile = "").format)
        assertEquals(VideoAudioFormat.OTHER, stereo.copy(profile = joc.profile).format)
    }

    @Test fun prefersSupportedAtmosWithinLanguageAndAccessibility() {
        assertEquals(VideoAudioSelection(joc, "eac3"),
            decideVideoAudio(listOf(stereo, joc), preferences, false, true) { true })
        for (track in listOf(joc.copy(language = "fra"), joc.copy(described = true), joc.copy(commentary = true), digitalPlus)) {
            assertEquals(VideoAudioSelection(stereo, ""),
                decideVideoAudio(listOf(stereo, track), preferences, false, true) { true })
        }
        val described = joc.copy(described = true)
        assertEquals(VideoAudioSelection(described, "eac3"), decideVideoAudio(listOf(stereo, described),
            preferences.copy(preferAudioDescription = true), false, true) { true })
        assertEquals(VideoAudioSelection(stereo, ""),
            decideVideoAudio(listOf(stereo, joc), preferences, true, true) { true })
    }

    @Test fun routeFallbackKeepsTrackAndCompatibleDecode() {
        val selected = joc.copy(selected = true)
        assertEquals(VideoAudioSelection(selected, "eac3"),
            decideVideoAudio(listOf(selected), preferences, false, true) { true })
        assertEquals(VideoAudioSelection(selected, ""),
            decideVideoAudio(listOf(selected), preferences, false, true) { false })
        assertEquals(VideoAudioSelection(selected, ""),
            decideVideoAudio(listOf(selected), preferences, false, false) { true })
        assertEquals(VideoAudioSelection(selected, ""), decideVideoAudio(listOf(selected),
            preferences.copy(output = VideoAudioMode.DECODED), false, true) { true })
        val ordinary = digitalPlus.copy(selected = true)
        assertEquals(VideoAudioSelection(ordinary, "eac3"), decideVideoAudio(listOf(ordinary),
            preferences.copy(output = VideoAudioMode.PASSTHROUGH), false, true) { true })
    }

    @Test fun observesEncodedAndDecodedFormatsSeparately() {
        assertFalse(observedAudioOutput("s16", 2, "audiotrack").second)
        assertEquals("Stereo", observedAudioOutput("s16", 2, "audiotrack").first)
        assertTrue(observedAudioOutput("spdif-eac3", 2, "audiotrack").second)
        assertEquals("Encoded passthrough", observedAudioOutput("spdif-truehd", 8, "audiotrack").first)
        assertFalse(observedAudioOutput("spdif-eac3", 2, "null").second)
    }
}
