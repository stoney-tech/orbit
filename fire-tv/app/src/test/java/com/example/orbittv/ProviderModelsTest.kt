package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class ProviderModelsTest {
    @Test fun availabilityAddressCannotContainCredentialsOrRequestParameters() {
        assertNotNull(torBoxAvailabilityBase("https://discovery.example.org/v1"))
        assertNull(torBoxAvailabilityBase("http://discovery.example.org/v1"))
        assertNull(torBoxAvailabilityBase("https://user:password@discovery.example.org"))
        assertNull(torBoxAvailabilityBase("https://discovery.example.org?token=fixture"))
    }

    @Test fun availabilityNetworkFailuresAreTruthfulAndRedacted() {
        val lookup = providerNetworkError("Availability service", java.net.UnknownHostException("private-host.example"))
        assertEquals(ProviderProblem.DNS, lookup.problem)
        assertTrue(lookup.message.orEmpty().contains("hostname"))
        assertFalse(lookup.message.orEmpty().contains("private-host"))
        assertEquals(ProviderProblem.TIMEOUT, providerNetworkError("TorBox", java.net.SocketTimeoutException()).problem)
        val certificate = providerNetworkError("TorBox", javax.net.ssl.SSLHandshakeException("peer details"))
        assertEquals(ProviderProblem.TLS, certificate.problem)
        assertFalse(certificate.temporary)
        assertFalse(certificate.message.orEmpty().contains("peer details"))
    }

    @Test fun connectionDiagnosticsDistinguishAccessAndCompatibility() {
        val categories = mapOf(
            401 to ProviderProblem.AUTHENTICATION, 403 to ProviderProblem.ACCESS, 404 to ProviderProblem.FILE,
            302 to ProviderProblem.INCOMPATIBLE, 429 to ProviderProblem.RATE_LIMIT, 503 to ProviderProblem.SERVER,
        )
        for ((code, problem) in categories) {
            val failure = runCatching { verifyProviderHttp("TorBox", code) }.exceptionOrNull() as ProviderFailure
            assertEquals(problem, failure.problem)
        }
        verifyProviderHttp("TorBox", 200)
    }

    @Test fun mislabeledHttpErrorBodiesDoNotReachThePlayer() {
        assertFalse(isTorBoxMediaPrefix("\uFEFF  {\"error\":\"expired\"}".toByteArray()))
        assertFalse(isTorBoxMediaPrefix("<html>Gone</html>".toByteArray()))
        assertFalse(isTorBoxMediaPrefix("#EXTM3U\n#EXTINF:2,segment".toByteArray()))
        assertFalse(isTorBoxMediaPrefix(byteArrayOf()))
        assertTrue(isTorBoxMediaPrefix(byteArrayOf(0, 0, 0, 24) + "ftyp".toByteArray()))
        assertTrue(isTorBoxMediaPrefix(byteArrayOf(0x1a, 0x45, 0xdf.toByte(), 0xa3.toByte())))
    }
    @Test fun accountBoundFileReferenceRoundTrips() {
        val ref = TorBoxRef(21, TorBoxGroup.TORRENTS, 7, 0)
        assertEquals(ref, TorBoxRef.parse(ref.toString()))
        assertNull(TorBoxRef.parse(ref.toString() + "/.."))
        assertNull(TorBoxRef.parse("orbit-torbox://library/21/other/7/0"))
    }

    @Test fun episodeMatchIsSpecific() {
        val target = TitleIdentity.parse("Test Series S02E04")!!
        assertTrue(target.matches(TitleIdentity.parse("Test.Series.S02E04.1080p.x264")!!))
        assertFalse(target.matches(TitleIdentity.parse("Test.Series.S02E05")!!))
        assertFalse(target.matches(TitleIdentity.parse("Test Series S01E04")!!))
        assertNull(TitleIdentity.parse("Test.Series.S02E04-E05"))
        assertNull(TitleIdentity.parse("Test.Series.S02E04E05"))
    }

    @Test fun titlesWithNumbersAndReleaseYearsKeepTheirIdentity() {
        assertEquals("Blade Runner 2049", TitleIdentity.parse("Blade.Runner.2049.2017.1080p")?.title)
        assertEquals("Blade Runner 2049", TitleIdentity.parse("Blade Runner 2049")?.title)
        assertEquals(2006, TitleIdentity.parse("Cars 2006")?.year)
        val target = TitleIdentity.parse("Orbit 2026")!!
        assertFalse(target.matches(TitleIdentity.parse("Orbit 2023")!!))
        assertFalse(target.matches(TitleIdentity.parse("Orbit Station 2026")!!))
    }

    @Test fun extrasAfterReleaseTagsDoNotMatchTheFeature() {
        assertNull(fileIdentity("Orbit.2026.1080p.sample.mp4"))
        assertNull(fileIdentity("Orbit.Series.S02E03.720p.trailer.mkv"))
        assertEquals("The Sample", fileIdentity("The.Sample.2026.1080p.mp4")?.title)
    }

    @Test fun cdnOriginAndCredentialPlacementAreChecked() {
        val key = "mock-credential"
        assertNotNull(validateCdn("https://video.tb-cdn.io/file?signature=abc", key))
        assertTrue(validateCdn("https://video.tb-cdn.io/dld/1?token=$key", key)?.carriesKey == true)
        assertNull(validateCdn("https://video.tb-cdn.io/dld/1?token=$key&copy=$key", key))
        assertNull(validateCdn("https://video.tb-cdn.io/anything?token=$key", key))
        assertNull(validateCdn("https://api.torbox.app/dld/1?token=$key", key))
        assertNull(validateCdn("https://video.tb-cdn.io.evil.test/dld/1?token=$key", key))
        assertNull(validateCdn("https://user@video.tb-cdn.io/dld", key))
        assertNull(validateCdn("https://video.tb-cdn.io:444/dld", key))
        assertNull(validateCdn("http://video.tb-cdn.io/dld", key))
    }

    @Test fun byteRangesMustBeWithinFileBoundaries() {
        assertEquals(ByteWindow(0, 0, 200), ByteWindow.parse("bytes 0-0/200"))
        assertNull(ByteWindow.parse("bytes 0-0/*"))
        assertNull(ByteWindow.parse("bytes 0-200/200"))
        assertNull(ByteWindow.parse("bytes 17-16/200"))
    }

    @Test fun magnetIdentityNormalizesBothHashEncodings() {
        assertEquals("00".repeat(20), magnetHash("magnet:?xt=urn:btih:" + "A".repeat(32)))
        assertEquals("ab".repeat(20), magnetHash("magnet:?dn=test&xt=urn:btih:" + "AB".repeat(20)))
        assertNull(magnetHash("https://example.invalid/?xt=urn:btih:" + "ab".repeat(20)))
    }
}
