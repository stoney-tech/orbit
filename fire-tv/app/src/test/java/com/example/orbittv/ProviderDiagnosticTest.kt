package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test
import java.net.URLEncoder

class ProviderDiagnosticTest {
    private val secret = "SyntheticSecret123456"
    private fun encoded(value: String) = URLEncoder.encode(value, "UTF-8")
    private fun checkHidden(text: String) {
        val failure = ProviderFailure(text, true, ProviderProblem.AUTHENTICATION, 1234)
        assertEquals(ProviderProblem.AUTHENTICATION, failure.problem)
        assertTrue(failure.temporary)
        assertEquals(1234L, failure.retryAfterMs)
        assertTrue(failure.message == "Credentials rejected")
    }

    @Test fun rawCredential() = checkHidden(secret)
    @Test fun encodedKey() = checkHidden("request failed %53%79%6e%74%68%65%74%69%63")
    @Test fun queryKeys() {
        for (key in listOf("apikey", "api_key", "token", "passkey"))
            checkHidden("GET /search?$key=$secret")
    }
    @Test fun nestedTarget() = checkHidden(encoded(encoded("https://fixture.invalid/?apikey=$secret")))
    @Test fun malformedUrl() = checkHidden("failed https:/[broken/$secret")
    @Test fun header() = checkHidden("Authorization: Bearer $secret")
    @Test fun magnet() = checkHidden("magnet:?xt=abc&tr=" + encoded("https://tracker.invalid/$secret"))
    @Test fun rateLimitStillUseful() {
        val error = runCatching { verifyProviderHttp("TorBox", 429, 2000) }.exceptionOrNull() as ProviderFailure
        assertEquals(ProviderProblem.RATE_LIMIT, error.problem)
        assertEquals("TorBox rate limit reached.", error.message)
        assertEquals(2000L, error.retryAfterMs)
    }
}
