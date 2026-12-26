package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CancellationException
import javax.net.ssl.SSLHandshakeException
import java.security.cert.CertificateException

class FireTvSourceCycleTest {
    private val target = VideoIdentity("House", 2004, 2, 7, "tt0412142", 1408L)
    private fun source(id: Int, file: String = "House.2004.S02E07.1080p.mp4", account: Long = 10) =
        EpisodeFile(TorBoxRef(account, TorBoxGroup.TORRENTS, id.toLong(), 1).toString(),
            file, target, true, 500L)
    private val a = source(1)
    private val b = source(2, "House.M.D.2004.S02E07.1080p.x265.mp4")
    private val c = source(3)
    private fun cycle(vararg all: EpisodeFile) = FireTvSourceCycle(target, all.toList(), PlaybackQuality.FHD, true, true)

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
        request.fail(request.claim()!!, OpenFailure.MEDIA_UNAVAILABLE)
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
        val disabled = FireTvSourceCycle(target,listOf(a,b,local),PlaybackQuality.AUTO,false,false)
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

    @Test fun verificationIsDistinctFromUnknownTlsTransportAndExpiry() {
        val secret = "synthetic-DO-NOT-LOG"
        val error = SSLHandshakeException(secret).apply { initCause(CertificateException(secret)) }
        assertEquals(OpenFailure.CERTIFICATE,openFailure(error))
        assertEquals(OpenFailure.TLS,openFailure(SSLHandshakeException(secret)))
        assertEquals(OpenFailure.TIMEOUT,openFailure(java.net.SocketTimeoutException(secret)))
        assertEquals(OpenFailure.MEDIA_DENIED,openFailure(ProviderFailure(secret,problem=ProviderProblem.MEDIA_DENIED)))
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
        val p = FireTvPlaybackProgress()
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
}
