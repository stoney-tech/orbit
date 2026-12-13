package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class YoutubeMediaTest {
    @Test fun canonicalizesYouTubeUrlsAndSearch() {
        assertEquals(youtubeWatch("abcdefghijk"), youtubeTarget("https://music.youtube.com/watch?v=abcdefghijk&list=PL_other"))
        assertEquals(youtubeWatch("abcdefghijk"), youtubeTarget("https://youtu.be/abcdefghijk?t=2"))
        assertEquals("https://www.youtube.com/playlist?list=PLabcdefghi", youtubeTarget("https://youtube.com/playlist?list=PLabcdefghi"))
        assertEquals("ytsearch10:public domain piano", youtubeTarget("public domain piano"))
        assertNull(youtubeTarget("https://youtube.com.invalid/watch?v=abcdefghijk"))
        assertNull(youtubeTarget("http://youtube.com/watch?v=abcdefghijk"))
        assertNull(youtubeTarget("https://user@youtube.com/watch?v=abcdefghijk"))
        assertNull(youtubeTarget("https://youtube.com/watch?v=abcdefghij%2Fk"))
    }

    @Test fun rejectsCookiesForUnrelatedDomainsAndDoesNotEscalateRestrictions() {
        val youtube = "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSYNTHETIC\tvalue"
        val unrelated = youtube.replace(".youtube.com", ".example.org")
        assertEquals("# Netscape HTTP Cookie File\n$youtube\n", youtubeCookieFile("$youtube\n$unrelated"))
        assertNull(youtubeCookieFile(unrelated))
        assertTrue(youtubeNeedsLogin("Private video. Sign in to view."))
        for (reason in listOf("not a bot", "confirm your age", "DRM", "unavailable in your country")) {
            assertFalse(youtubeNeedsLogin("Private video. $reason."))
        }
    }
}
