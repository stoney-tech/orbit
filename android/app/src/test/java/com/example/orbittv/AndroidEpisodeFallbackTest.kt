package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CancellationException
import javax.net.ssl.SSLHandshakeException
import java.security.cert.CertificateException

class AndroidEpisodeFallbackTest {
    private val target = VideoIdentity("House", 2004, 2, 7, "tt0412142", 1408L)
    private fun source(id: Int, file: String = "House.2004.S02E07.1080p.mp4", account: Long = 10) =
        EpisodeFile(TorBoxRef(account, TorBoxGroup.TORRENTS, id.toLong(), 1).toString(),
            file, target, true, 500L)
    private val a = source(1)
    private val b = source(2, "House.M.D.2004.S02E07.1080p.x265.mp4")
    private val c = source(3)
    private fun cycle(vararg all: EpisodeFile) = AndroidEpisodeFallback(target, all.toList(), PlaybackQuality.FHD, true, true)

    @Test fun successAndNonFatalSignalsCannotOpenAnotherSource() {
        val request = cycle(a,b,c)
        val initial = request.claim()!!
        assertTrue(initial.first)
        assertSame(a, initial.file)
        // An outstanding claim is held through playing, buffering, seek and pause.
        repeat(5) { assertNull(request.claim()) }
        assertEquals(1,request.attempts)
        request.cancel()
        assertFalse(request.owns(initial))
        assertFalse(request.fail(initial, OpenFailure.PLAYER))
        assertNull(request.claim())
    }

    @Test fun firstChoiceThenRankedDistinctVerifiedFilesOnly() {
        val request = cycle(c,a,a.copy(name = "duplicate"), source(4).copy(verified=false),
            source(5).copy(identity=target.copy(episode=6)), source(6).copy(identity=target.copy(season=1)),
            source(7).copy(identity=target.copy(year=2011)),source(8).copy(identity=target.copy(imdb="tt0000000")),
            source(9).copy(identity=target.copy(tmdb=9)), source(10, "House.2004.S02E07.2160p.mp4"),
            source(11, "House.2004.S02E07.Extended.1080p.mp4"), source(12,account=12),b)
        val first=request.claim()!!
        assertSame(c, first.file)
        assertTrue(request.fail(first,OpenFailure.CERTIFICATE))
        val second=request.claim()!!
        assertSame(a,second.file)
        assertFalse(request.fail(first,OpenFailure.PLAYER))
        assertTrue(request.fail(second,OpenFailure.TIMEOUT))
        val last=request.claim()!!
        assertSame(b,last.file)
        assertEquals(3, request.attempts)
        assertNull(request.claim())
        assertTrue(request.fail(last,OpenFailure.PLAYER))
        assertNull(request.claim())
        assertNull(request.claim())
        assertEquals("Certificate verification failed · Source timed out · Playback failed",request.reasons)
    }

    private fun EpisodeFile.matchesPin(target: VideoIdentity, actual: TorBoxFile, confirmed: Boolean): Boolean {
        val candidate = copy(verified = !confirmed).candidateFor(target)
        return requireNotNull(episodeFileCheck(candidate.entry, candidate))(actual)
    }

    @Test fun exactPackFileAndCoordinateChecksOnEveryHandoff() {
        val name = "House.M.D.2004.S02E07.1080p.x265.mp4"
        val valid = TorBoxFile(b.ref!!,name,"House M.D. 2004 Season 2",500L)
        assertTrue(b.matchesPin(target,valid,false))
        assertFalse(b.matchesPin(target,valid.copy(bytes=501),false))
        assertFalse(b.matchesPin(target,valid.copy(ref=a.ref!!),false))
        assertFalse(b.matchesPin(target,valid.copy(name=name.replace("07","08")),true))
        assertFalse(b.matchesPin(target,valid.copy(folder="House 2012 Season 2"),true))
        val possible = valid.copy(name=name.replace(".2004",""),folder="")
        val undated = b.copy(name=possible.name, verified=false)
        assertFalse(undated.matchesPin(target,possible,false))
        assertTrue(undated.matchesPin(target,possible,true))
        val pack = valid.copy(name="E07.1080p.mp4",folder="House 2004 Season 2")
        assertTrue(b.copy(name=pack.name).matchesPin(target,pack,false))
        assertFalse(b.copy(name=pack.name).matchesPin(target,pack.copy(folder="House 2004 Season 1"),false))
    }

    @Test fun noPromotionOfWrongOrAmbiguousDocumentsOrManualLinks() {
        val local = b.copy(locator="content://fixture/b")
        val request=cycle(a,local.copy(locator="content://fixture/w",name="House.2004.S02E08.1080p.mp4"),
            local.copy(locator="content://fixture/z",name="House.S02E07.1080p.mp4"),
            local.copy(locator="https://example.invalid/signed?secret=fixture"),local)
        request.fail(request.claim()!!, OpenFailure.FILE)
        assertSame(local, request.claim()!!.file)
        assertEquals(2, request.attempts)
        assertFalse(request.reasons.contains("fixture"))
    }

    @Test fun rateLimitOrLostAccountCanOnlyContinueLocallyAndNativeFailureIsGlobal() {
        val local = b.copy(locator="content://fixture/b")
        for (failure in listOf(OpenFailure.LIMIT, OpenFailure.AUTH)) {
            val request = cycle(a,b,local)
            request.fail(request.claim()!!,failure)
            assertSame(local,request.claim()!!.file)
        }
        val request = cycle(a,b,local)
        request.fail(request.claim()!!,OpenFailure.GLOBAL)
        assertNull(request.claim())
        val disabled = AndroidEpisodeFallback(target,listOf(a,b,local),PlaybackQuality.AUTO,false,false)
        disabled.fail(disabled.claim()!!,OpenFailure.FILE)
        assertNull(disabled.claim())
    }

    @Test fun cancelledAttemptAndOldPlayerCannotRestartAfterRetry() {
        val cancelled = cycle(a,b)
        val failed = cancelled.claim()!!
        cancelled.fail(failed,OpenFailure.FILE)
        val stale=cancelled.claim()!!
        cancelled.cancel()
        val fresh=cycle(a,b)
        assertFalse(cancelled.owns(stale))
        assertFalse(fresh.fail(stale,OpenFailure.TIMEOUT))
        assertNull(cancelled.claim())
        assertSame(a,fresh.claim()!!.file)
        assertThrows(CancellationException::class.java) { openFailure(CancellationException()) }
    }

    @Test fun verificationIsDistinctFromUnknownTlsTransportAndBackoff() {
        val secret = "synthetic-DO-NOT-LOG"
        val error = SSLHandshakeException(secret).apply { initCause(CertificateException(secret)) }
        assertEquals(OpenFailure.CERTIFICATE,openFailure(error))
        assertEquals(OpenFailure.TLS,openFailure(SSLHandshakeException(secret)))
        assertEquals(OpenFailure.TIMEOUT,openFailure(java.net.SocketTimeoutException(secret)))
        assertEquals(OpenFailure.AUTH,openFailure(ProviderFailure(secret,problem=ProviderProblem.ACCESS)))
        assertEquals(OpenFailure.LIMIT,openFailure(ProviderFailure(secret,problem=ProviderProblem.RATE_LIMIT)))
        assertEquals(OpenFailure.LIMIT,openFailure(ProviderFailure(secret,true,ProviderProblem.SERVER,1000)))
        assertFalse(openFailure(error).label.contains(secret))
    }

    @Test fun replacementSharesTheLastWriteOnlyForTheSameActiveEpisodeAndDevice() {
        val identity = requireNotNull(WatchIdentity.of(target))
        val first = WatchPlayback(identity, "one", 1)
        first.last = Triple(47_750L, 96_000L, "progress")
        first.sequence = 7
        val same = continuingEpisodeWatch(first, WatchPlayback(identity, "one", 2))
        assertSame(first, same)
        assertEquals(first.last, same?.last)
        assertEquals(7L, same?.sequence)
        val next = WatchPlayback(requireNotNull(WatchIdentity.of(target.copy(episode = 8))), "one", 1)
        assertSame(next, continuingEpisodeWatch(first, next))
        val other = WatchPlayback(identity, "two", 1)
        assertSame(other, continuingEpisodeWatch(first, other))
        assertNull(continuingEpisodeWatch(first, null))
    }

    @Test fun seekAndCompatibleCheckpointPreserveIntentAndIgnoreStartupZero() {
        val p = AndroidEpisodeProgress()
        p.reset(47_750L,100L)
        p.observe(0,96_000L,200L,true,1.0)
        assertEquals(47_750L,p.checkpoint)
        assertFalse(p.hasVerifiedProgress)
        val handoff = VideoHandoff(p.checkpoint,96_000L,true,1.25,"en","fr")
        assertTrue(compatibleEpisodeHandoff(handoff,96_050L))
        assertFalse(compatibleEpisodeHandoff(handoff,102_000L))
        assertFalse(compatibleEpisodeHandoff(handoff,0L))
        assertTrue(p.confirmSeek(handoff.position,47_730L,96_000L,300L))
        assertFalse(p.canComplete(96_000L,350L))
        assertTrue(p.confirmSeek(0L,0L,96_000L,400L))
        assertTrue(p.hasVerifiedProgress)
        assertEquals(0L,p.checkpoint)
    }

    @Test fun offTargetManualSeekRebasesOnNativeTimeWhileResumeRemainsExact() {
        val p = AndroidEpisodeProgress()
        p.reset(10_000L, 0L)
        assertFalse(p.confirmSeek(60_000L, 61_200L, 96_000L, 100L))
        assertEquals(10_000L, p.checkpoint)
        assertTrue(p.confirmSeek(60_000L, 61_200L, 96_000L, 200L, requireExact = false))
        assertEquals(61_200L, p.checkpoint)
        assertFalse(p.canComplete(96_000L, 200L))
        p.observe(61_450L, 96_000L, 450L, advancing = true, speed = 1.0)
        assertEquals(61_450L, p.checkpoint)
        assertTrue(p.confirmSeek(15_000L, 14_250L, 96_000L, 500L, requireExact = false))
        assertFalse(p.confirmSeek(15_000L, 0L, 96_000L, 600L, requireExact = false))
        assertFalse(p.confirmSeek(15_000L, 96_000L, 96_000L, 700L, requireExact = false))
        assertEquals(14_250L, p.checkpoint)
    }

    @Test fun missingRestartTimeWaitsForMeasuredNativeSettlement() {
        val progress = AndroidEpisodeProgress()
        progress.reset(10_000L, 0L)
        for (missing in listOf(null, 0L)) {
            assertEquals(AndroidEpisodeProgress.Settlement.PENDING,
                progress.settleSeek(40_000L, missing, 96_000L, 100L, requireExact = false, atDeadline = false))
            assertEquals(10_000L, progress.checkpoint)
        }
        assertEquals(AndroidEpisodeProgress.Settlement.CONFIRMED,
            progress.settleSeek(40_000L, 40_600L, 96_000L, 200L, requireExact = false, atDeadline = false))
        assertEquals(40_600L, progress.checkpoint)
        progress.observe(41_600L, 96_000L, 1_200L, advancing = true, speed = 1.0)
        assertEquals(41_600L, progress.checkpoint)
    }

    @Test fun unresolvedSeekTimesOutWithoutChangingTheLastTrustedPosition() {
        val progress = AndroidEpisodeProgress()
        progress.reset(10_000L, 0L)
        progress.observe(10_250L, 96_000L, 250L, advancing = true, speed = 1.0)
        assertEquals(AndroidEpisodeProgress.Settlement.PENDING,
            progress.settleSeek(40_000L, 0L, 96_000L, 300L, requireExact = false, atDeadline = false))
        assertEquals(AndroidEpisodeProgress.Settlement.TIMED_OUT,
            progress.settleSeek(40_000L, null, 96_000L, 3_250L, requireExact = false, atDeadline = true))
        assertEquals(10_250L, progress.checkpoint)
        assertTrue(progress.hasVerifiedProgress)
        assertFalse(progress.canComplete(96_000L, 3_250L))
        assertEquals(AndroidEpisodeProgress.Settlement.PENDING,
            progress.settleSeek(40_000L, 40_501L, 96_000L, 3_300L, requireExact = true, atDeadline = false))
        assertEquals(10_250L, progress.checkpoint)
    }

    @Test fun savedFirstChoiceCannotReuseAnotherMemberAtTheSameId() {
        val request = cycle(a, b)
        val first = requireNotNull(request.claim())
        val stale = OrbitDownload(a.locator, "Episode", "complete", total = 500L, filename = "House.2004.S02E08.mp4")
        val candidate = first.file.candidateFor(target)
        assertTrue(first.first)
        assertTrue(candidate.verifySaved)
        assertFalse(candidate.matchesSaved(stale))
        assertTrue(request.fail(first, OpenFailure.FILE))
        assertTrue(requireNotNull(request.claim()).file.candidateFor(target).verifySaved)
    }

    @Test fun savedAlternatesRequireTheSameDownloadFileAndSize() {
        val candidate = b.candidateFor(target)
        val item = OrbitDownload(b.locator, "Episode", "complete", total = 500L, filename = b.name)
        assertTrue(candidate.matchesSaved(item))
        assertFalse(candidate.matchesSaved(item.copy(source = c.locator)))
        assertFalse(candidate.matchesSaved(item.copy(filename = "House.2004.S02E08.mkv")))
        assertFalse(candidate.matchesSaved(item.copy(total = 499L)))
        assertFalse(candidate.matchesSaved(item.copy(status = "queued")))
        assertFalse(candidate.matchesSaved(null))
        assertEquals(25000L, retryAfterMillis("25", 0))
        assertNull(retryAfterMillis("not a date", 0))
    }

    @Test fun startupZeroNeverReplacesEvenAShortCheckpoint() {
        val progress = AndroidEpisodeProgress()
        progress.reset(350L, 100L)
        assertFalse(progress.confirmSeek(350L, 0L, 96_000L, 150L))
        assertFalse(progress.hasVerifiedProgress)
        assertEquals(350L, progress.checkpoint)
        assertTrue(progress.confirmSeek(0L, 0L, 96_000L, 250L))
        assertTrue(progress.hasVerifiedProgress)
    }

    @Test fun resumePointerCannotIntroduceUnapprovedSourcesOrOverrideEdition() {
        val alternate = b.copy(locator = "content://fixture/b")
        val possible = source(4).copy(verified = false)
        val other = source(5, "House.2004.S02E07.Extended.1080p.mkv")
        val blocked = source(6, account = 19)
        val request = cycle(a, possible, other, blocked, alternate)
        assertSame(alternate, request.remembered(mediaKey(alternate.locator)))
        for (file in listOf(possible, other, blocked, c))
            assertNull(request.remembered(mediaKey(file.locator)))
        assertSame(a, request.claim()!!.file)
        assertFalse(alternate.documentMatches(target, null, false))
        assertFalse(alternate.documentMatches(target, "House.2004.S02E08.mkv", false))
        assertFalse(alternate.documentMatches(target, "House.2004.S02E07.Extended.1080p.mkv", true))
        assertTrue(alternate.documentMatches(target, alternate.name, false))
    }

    @Test fun onlyAnExplicitFirstConfirmationCanUseAPossibleFile() {
        val uncertain = a.copy(name = "House.S02E07.1080p.mkv", identity = target.copy(year = null, imdb = null, tmdb = null), verified = false)
        val second = uncertain.copy(locator = c.locator)
        val request = cycle(uncertain, second, b)
        val first = requireNotNull(request.claim())
        assertSame(uncertain, first.file)
        assertEquals(PlayMatch.POSSIBLE, first.file.candidateFor(target).match)
        assertTrue(request.fail(first, OpenFailure.FILE))
        assertSame(b, request.claim()!!.file)
    }
    @Test fun terminalJumpPreservesTheConfirmedCheckpoint() {
        val progress = AndroidEpisodeProgress()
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
        val progress = AndroidEpisodeProgress()
        progress.reset(98_000, 1_000)
        progress.observe(99_000, 100_000, 2_000, advancing = true, speed = 1.0)
        progress.observe(99_980, 100_000, 2_980, advancing = true, speed = 1.0)
        progress.observe(100_000, 100_000, 3_000, advancing = false, speed = 1.0)

        assertEquals(99_980L, progress.checkpoint)
        assertTrue(progress.canComplete(100_000, 3_010))
    }

    @Test fun sparseEventsRespectPlaybackSpeedAndCannotAccumulatePausedTime() {
        val progress = AndroidEpisodeProgress()
        progress.reset(8_000, 1_000)
        progress.observe(9_600, 100_000, 1_800, advancing = true, speed = 2.0)
        assertEquals(9_600L, progress.checkpoint)

        progress.observe(9_600, 100_000, 60_000, advancing = false, speed = 2.0)
        progress.observe(98_000, 100_000, 60_100, advancing = true, speed = 2.0)
        assertEquals(9_600L, progress.checkpoint)
        assertFalse(progress.canComplete(100_000, 60_110))
    }

    @Test fun durationChangesAndStaleAdvancementCannotMarkWatched() {
        val progress = AndroidEpisodeProgress()
        progress.reset(98_000, 1_000)
        progress.observe(99_000, 100_000, 2_000, advancing = true, speed = 1.0)
        assertFalse(progress.canComplete(99_200, 2_100))
        assertFalse(progress.canComplete(0, 2_100))
        assertFalse(progress.canComplete(100_000, 6_001))
    }
}
