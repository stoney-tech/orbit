package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class MediaPositionTest {
    @Test fun movingAnItemPreservesDuplicateIdentityAndBounds() {
        val tracks = listOf("a", "b", "a", "c")
        assertEquals(listOf("a", "a", "b", "c"), movedItem(tracks, 2, 1))
        assertEquals(tracks, movedItem(tracks, 2, 5))
        assertEquals(listOf("b", "a", "c", "a"), movedItem(tracks, 0, 3))
    }

    @Test fun rewindClampsAtTheStart() {
        assertEquals(0L, skipPosition(3_000, 60_000, -10_000))
    }

    @Test fun forwardClampsAtTheEnd() {
        assertEquals(60_000L, skipPosition(57_000, 60_000, 10_000))
    }

    @Test fun backwardAndForwardPreserveTheRequestedOffset() {
        assertEquals(20_000L, skipPosition(30_000, 60_000, -10_000))
        assertEquals(40_000L, skipPosition(30_000, 60_000, 10_000))
    }

    @Test fun missingDurationAndLargeOffsetsRemainValid() {
        assertEquals(0L, skipPosition(3_000, -1, 10_000))
        assertEquals(Long.MAX_VALUE, skipPosition(Long.MAX_VALUE - 2, Long.MAX_VALUE, 10_000))
    }

    @Test fun stableKeysSeparateDocuments() {
        val source = "content://orbit/library/forest"
        assertEquals(64, mediaKey(source).length)
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", mediaKey("abc"))
        assertEquals(mediaKey(source), mediaKey(source))
        assertNotEquals(mediaKey(source), mediaKey("content://orbit/library/mountain"))
    }
}
