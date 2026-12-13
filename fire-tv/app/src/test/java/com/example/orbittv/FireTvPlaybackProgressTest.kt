package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FireTvPlaybackProgressTest {
    @Test fun terminalJumpPreservesTheConfirmedCheckpoint() {
        val progress = FireTvPlaybackProgress()
        val duration = 5_657_088L
        progress.reset(138_005, 1_000)
        progress.observe(138_305, duration, 1_300, advancing = true, speed = 1.0)
        progress.discontinuity(30_000)
        assertFalse(progress.canComplete(duration, 30_040))
        progress.observe(duration, duration, 30_060, advancing = true, speed = 1.0)
        progress.observe(duration - 100, duration, 30_080, advancing = true, speed = 1.0)

        assertEquals(138_305L, progress.checkpoint)
        assertTrue(progress.hasVerifiedProgress)
        assertFalse(progress.canComplete(duration, 30_090))
    }

    @Test fun recentAdvancementPermitsNaturalEofAfterTheNativePauseFlag() {
        val progress = FireTvPlaybackProgress()
        progress.reset(98_000, 1_000)
        progress.observe(99_000, 100_000, 2_000, advancing = true, speed = 1.0)
        progress.observe(99_980, 100_000, 2_980, advancing = true, speed = 1.0)
        progress.observe(100_000, 100_000, 3_000, advancing = false, speed = 1.0)

        assertEquals(99_980L, progress.checkpoint)
        assertTrue(progress.canComplete(100_000, 3_010))
    }

    @Test fun shortClipFinishesWithoutAcceptingTheSyntheticEndPosition() {
        val progress = FireTvPlaybackProgress()
        progress.reset(0, 1_000)
        progress.observe(150, 400, 1_150, advancing = true, speed = 1.0)
        assertFalse(progress.canComplete(400, 1_160))
        progress.observe(350, 400, 1_350, advancing = true, speed = 1.0)
        progress.observe(400, 400, 1_400, advancing = true, speed = 1.0)

        assertEquals(350L, progress.checkpoint)
        assertTrue(progress.canComplete(400, 1_410))
    }

    @Test fun savedPositionNearTheEndIsAvailableButDoesNotProvePlayback() {
        val progress = FireTvPlaybackProgress()
        progress.reset(99_000, 1_000)
        progress.observe(100_000, 100_000, 1_050, advancing = true, speed = 1.0)

        assertEquals(99_000L, progress.checkpoint)
        assertFalse(progress.hasVerifiedProgress)
        assertFalse(progress.canComplete(100_000, 1_060))
    }

    @Test fun confirmedSeekCanSaveAndCanOnlyCompleteAfterAdvancing() {
        val progress = FireTvPlaybackProgress()
        progress.reset(10_000, 1_000)
        assertTrue(progress.confirmSeek(99_000, 99_010, 100_000, 2_000))
        assertEquals(99_010L, progress.checkpoint)
        assertTrue(progress.hasVerifiedProgress)
        assertFalse(progress.canComplete(100_000, 2_010))

        progress.observe(99_400, 100_000, 2_390, advancing = true, speed = 1.0)
        assertTrue(progress.canComplete(100_000, 2_410))

        assertTrue(progress.confirmSeek(8_000, 8_005, 100_000, 3_000))
        assertEquals(8_005L, progress.checkpoint)
        assertFalse(progress.canComplete(100_000, 3_010))
    }

    @Test fun wrongOrTerminalSeekReplyDoesNotReplaceTheCheckpoint() {
        val progress = FireTvPlaybackProgress()
        progress.reset(98_000, 1_000)
        progress.observe(98_400, 100_000, 1_400, advancing = true, speed = 1.0)
        assertTrue(progress.canComplete(100_000, 1_410))
        assertFalse(progress.confirmSeek(100_000, 99_995, 100_000, 1_500))
        assertFalse(progress.confirmSeek(50_000, 100_000, 100_000, 1_600))
        assertFalse(progress.confirmSeek(50_000, 99_750, 100_000, 1_700))

        assertEquals(98_400L, progress.checkpoint)
        assertFalse(progress.canComplete(100_000, 1_710))
    }

    @Test fun callbacksFromBeforeDiscontinuityCannotRestoreEligibility() {
        val progress = FireTvPlaybackProgress()
        progress.reset(98_000, 1_000)
        progress.observe(99_000, 100_000, 2_000, advancing = true, speed = 1.0)
        progress.discontinuity(4_000)
        progress.observe(99_500, 100_000, 2_500, advancing = true, speed = 1.0)
        assertFalse(progress.confirmSeek(5_000, 5_001, 100_000, 3_000))
        assertEquals(99_000L, progress.checkpoint)
        assertFalse(progress.canComplete(100_000, 4_010))

        progress.observe(99_120, 100_000, 4_120, advancing = true, speed = 1.0)
        assertTrue(progress.canComplete(100_000, 4_130))
    }

    @Test fun sparseEventsRespectPlaybackSpeedAndCannotAccumulatePausedTime() {
        val progress = FireTvPlaybackProgress()
        progress.reset(8_000, 1_000)
        progress.observe(9_600, 100_000, 1_800, advancing = true, speed = 2.0)
        assertEquals(9_600L, progress.checkpoint)

        progress.observe(9_600, 100_000, 60_000, advancing = false, speed = 2.0)
        progress.observe(98_000, 100_000, 60_100, advancing = true, speed = 2.0)
        assertEquals(9_600L, progress.checkpoint)
        assertFalse(progress.canComplete(100_000, 60_110))
    }

    @Test fun durationChangesAndStaleAdvancementCannotMarkWatched() {
        val progress = FireTvPlaybackProgress()
        progress.reset(98_000, 1_000)
        progress.observe(99_000, 100_000, 2_000, advancing = true, speed = 1.0)
        assertFalse(progress.canComplete(99_200, 2_100))
        assertFalse(progress.canComplete(0, 2_100))
        assertFalse(progress.canComplete(100_000, 6_001))
    }
}
