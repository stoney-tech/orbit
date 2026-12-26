package com.example.orbittv

import android.os.SystemClock
import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

// Only the user credential crosses the approved transfer. The application
// credential comes from the native dialog and is never sent to Orbit.
internal class ImportedProviderKeys(val standard: Map<Provider, String>, val orionUser: String?)

internal fun importedProviderKeys(keys: JSONObject, acceptsOrion: Boolean): ImportedProviderKeys {
    fun key(name: String) = (keys.opt(name) as? String)?.takeIf(transferCredentialPattern::matches)
    val standard = listOf(Provider.TORBOX, Provider.IMDB, Provider.TMDB).mapNotNull { provider ->
        key(provider.name.lowercase(Locale.ROOT))?.let { provider to it }
    }.toMap()
    return ImportedProviderKeys(standard, if (acceptsOrion) key("orionoid") else null)
}

// Pending user key lives only in the secure transfer dialog. Keep secrets
// out of data-class toString(), saved state, messages and replayable intents.
internal class ProviderImportResult(val messages: List<String>, private var pending: String?) {
    fun takeOrionUser(): String? = pending.also { pending = null }
}

internal fun ImportedProviderKeys.finish(messages: List<String>, hasOrion: Boolean): ProviderImportResult =
    if (orionUser != null && hasOrion) ProviderImportResult(messages + "Orion · existing credentials kept", null)
    else ProviderImportResult(messages, orionUser)

private val transferCredentialPattern = Regex("[A-Za-z0-9_.~+/=-]{8,512}")

internal class OrbitAccountTransfer(private val scope: RequestScope) {
    class Registration internal constructor(
        val code: String,
        internal val proof: String,
        internal val keyPair: KeyPair,
        internal val deadline: Long,
    ) {
        val approvalUrl get() = "https://orbitmedia.app/account-sync/provider-transfer#code=$code"
    }

    fun register(): Registration {
        val proof = hex(ByteArray(32).apply { SecureRandom().nextBytes(this) })
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val response = request(JSONObject()
            .put("action", "register")
            .put("acceptOrionUserKey", BuildConfig.FIRE_TV)
            .put("proofHash", hex(MessageDigest.getInstance("SHA-256").digest(proof.toByteArray())))
            .put("publicKey", Base64.encodeToString(pair.public.encoded, Base64.NO_WRAP)))
        val code = response?.optString("code")?.takeIf(codePattern::matches)
            ?: throw ProviderFailure("Orbit did not return a valid transfer code.")
        return Registration(code, proof, pair, SystemClock.elapsedRealtime() + 5 * 60_000L)
    }

    fun await(registration: Registration): ImportedProviderKeys {
        while (SystemClock.elapsedRealtime() < registration.deadline) {
            val envelope = request(JSONObject().put("action", "claim"), registration.proof)
            if (envelope != null) return decrypt(registration, envelope)
            Thread.sleep(3000)
            scope.check()
        }
        throw ProviderFailure("The Orbit transfer code expired. Start a new transfer.")
    }

    private fun decrypt(registration: Registration, envelope: JSONObject): ImportedProviderKeys {
        try {
            check(envelope.optInt("version") == 1)
            val unwrapping = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
            unwrapping.init(Cipher.DECRYPT_MODE, registration.keyPair.private,
                OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT))
            val rawKey = unwrapping.doFinal(Base64.decode(envelope.getString("wrapped"), Base64.NO_WRAP))
            try {
                val nonce = Base64.decode(envelope.getString("nonce"), Base64.NO_WRAP)
                check(nonce.size == 12 && rawKey.size == 32)
                val aes = Cipher.getInstance("AES/GCM/NoPadding")
                aes.init(Cipher.DECRYPT_MODE, SecretKeySpec(rawKey, "AES"), GCMParameterSpec(128, nonce))
                val bytes = aes.doFinal(Base64.decode(envelope.getString("payload"), Base64.NO_WRAP))
                try {
                    val keys = JSONObject(bytes.toString(Charsets.UTF_8)).getJSONObject("keys")
                    return importedProviderKeys(keys, BuildConfig.FIRE_TV)
                } finally {
                    bytes.fill(0)
                }
            } finally {
                rawKey.fill(0)
            }
        } catch (_: Exception) {
            throw ProviderFailure("Orbit could not unlock this transfer. Start a new transfer.")
        }
    }

    /** The browser session stays in the browser. The tablet authenticates with a one-time proof. */
    private fun request(body: JSONObject, proof: String? = null): JSONObject? {
        try {
            return scope.open(endpoint, 12000) { connection ->
                val bytes = body.toString().toByteArray()
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                if (proof != null) connection.setRequestProperty("Authorization", "Bearer $proof")
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
                when (connection.responseCode) {
                    200 -> {
                        val response = connection.inputStream.use { it.readUpTo(maxBytes + 1) }
                        if (response.size > maxBytes) throw ProviderFailure("Orbit returned an invalid transfer.")
                        JSONObject(response.toString(Charsets.UTF_8))
                    }
                    202 -> null
                    401 -> throw ProviderFailure("Sign in to Orbit again and approve a new transfer.")
                    404, 405 -> throw ProviderFailure("Credential transfer is unavailable on the Orbit server.")
                    410 -> throw ProviderFailure("The Orbit transfer expired or was already received.")
                    429 -> throw ProviderFailure("Too many transfer attempts. Try again later.")
                    else -> throw ProviderFailure("Orbit could not finish the transfer. Try again.")
                }
            }
        } catch (failure: ProviderFailure) {
            throw failure
        } catch (_: IOException) {
            scope.check()
            throw ProviderFailure("Could not reach Orbit. Check your network and try again.")
        } catch (_: org.json.JSONException) {
            throw ProviderFailure("Orbit returned an unreadable transfer.")
        }
    }

    companion object {
        private const val maxBytes = 32 * 1024
        private val endpoint = URI.create("https://orbitmedia.app/api/account/provider-transfer")
        private val codePattern = Regex("[A-HJ-NP-Z2-9]{10}")
        private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 0xff) }
    }
}
