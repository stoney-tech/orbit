package com.example.orbittv

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal enum class Provider(val label: String) {
    TORBOX("TorBox"), IMDB("IMDb"), TMDB("TMDB"), ORION("Orion")
}

internal class TorBoxAccount(val id: Long, val key: String)
internal class OrionAccount(val appKey: String, val userKey: String)
internal class ImdbAccount(
    val apiKey: String,
    val accessKeyId: String,
    val secretAccessKey: String,
    val sessionToken: String,
    val dataSetId: String,
    val revisionId: String,
    val assetId: String,
)

internal class ProviderCredentials(context: Context) {
    private val directory = context.noBackupFilesDir

    fun configured(provider: Provider) = if (provider == Provider.IMDB) runCatching { imdb() != null }.getOrDefault(false)
        else file(provider).baseFile.exists()
    fun torBox(): TorBoxAccount? = load(Provider.TORBOX)?.let {
        TorBoxAccount(it.getLong("account"), it.getString("key"))
    }

    fun orion(): OrionAccount? = load(Provider.ORION)?.let {
        OrionAccount(it.getString("app"), it.getString("user"))
    }

    fun openSubtitles(): JSONObject? = load("opensubtitles", "OpenSubtitles")

    fun saveOpenSubtitles(value: JSONObject) = save("opensubtitles", value)

    fun forgetOpenSubtitles() = synchronized(lock) { file("opensubtitles").delete() }

    fun tmdb(): String? = load(Provider.TMDB)?.getString("token")

    fun imdb(): ImdbAccount? = load(Provider.IMDB)?.takeIf { it.has("asset") }?.let {
        ImdbAccount(it.getString("key"), it.getString("accessKey"), it.getString("secret"),
            it.optString("session"), it.getString("dataSet"), it.getString("revision"), it.getString("asset"))
    }

    fun imdbKey(): String? = load(Provider.IMDB)?.getString("key")

    fun saveImdbImportedKey(key: String) = save(Provider.IMDB, JSONObject().put("key", key))

    fun saveTmdb(token: String) = save(Provider.TMDB, JSONObject().put("token", token))

    fun save(account: ImdbAccount) = save(Provider.IMDB, JSONObject()
        .put("key", account.apiKey).put("accessKey", account.accessKeyId)
        .put("secret", account.secretAccessKey).put("session", account.sessionToken)
        .put("dataSet", account.dataSetId).put("revision", account.revisionId).put("asset", account.assetId))

    fun save(account: TorBoxAccount) =
        save(Provider.TORBOX, JSONObject().put("account", account.id).put("key", account.key))

    fun save(account: OrionAccount) =
        save(Provider.ORION, JSONObject().put("app", account.appKey).put("user", account.userKey))

    fun forget(provider: Provider) = synchronized(lock) { file(provider).delete() }

    fun torznabComputer(): MusicComputer? = load("torznab-computer", "Torznab")?.let {
        MusicComputer(it.getString("host"), it.getInt("port"), it.getString("pin"), it.getString("token"))
    }

    fun saveTorznabComputer(server: MusicComputer) = save("torznab-computer", JSONObject()
        .put("host", server.host).put("port", server.port).put("pin", server.pin).put("token", server.token))

    fun forgetTorznabComputer() = synchronized(lock) { file("torznab-computer").delete() }

    fun hasTorznabComputer() = file("torznab-computer").baseFile.exists()

    fun hasHostedTorznab() = file("torznab-remote").baseFile.exists()

    fun hostedTorznab(): TorznabEndpoint? = load("torznab-remote", "Hosted Torznab")?.let {
        torBoxAvailabilityBase(it.getString("endpoint"))?.let { url -> TorznabEndpoint(url, it.optString("key")) }
    }

    fun saveHostedTorznab(endpoint: TorznabEndpoint) = save("torznab-remote", JSONObject()
        .put("endpoint", endpoint.url.toASCIIString()).put("key", endpoint.key))

    fun forgetHostedTorznab() = synchronized(lock) { file("torznab-remote").delete() }

    fun hasLocalDiscovery(source: LocalDiscoverySource) = file(source.slot).baseFile.exists()

    fun localDiscovery(source: LocalDiscoverySource): TorznabEndpoint? = load(source.slot, source.label)?.let {
        source.address(it.getString("endpoint"))?.let { url -> TorznabEndpoint(url, it.optString("key")) }
    }

    fun saveLocalDiscovery(source: LocalDiscoverySource, endpoint: TorznabEndpoint) = save(source.slot, JSONObject()
        .put("endpoint", endpoint.url.toASCIIString()).put("key", endpoint.key))

    fun forgetLocalDiscovery(source: LocalDiscoverySource) = synchronized(lock) { file(source.slot).delete() }

    fun youtubeCookies(): String? = load("youtube-cookies", "YouTube")?.getString("contents")
    fun hasYoutubeCookies() = file("youtube-cookies").baseFile.exists()
    fun saveYoutubeCookies(text: String) = save("youtube-cookies", JSONObject().put("contents", text))
    fun forgetYoutubeCookies() = synchronized(lock) { file("youtube-cookies").delete() }

    fun musicComputer(): MusicComputer? = load("music-sync", "Music Sync")?.let {
        MusicComputer(it.getString("host"), it.getInt("port"), it.getString("pin"), it.getString("token"))
    }

    fun saveMusicComputer(computer: MusicComputer) = save("music-sync", JSONObject()
        .put("host", computer.host).put("port", computer.port).put("pin", computer.pin).put("token", computer.token))

    fun forgetMusicComputer() = synchronized(lock) { file("music-sync").delete() }

    fun watchingDevice(): Pair<String, String>? = load("watching-sync", "Synchronization")?.let {
        it.getString("device") to it.getString("token")
    }

    fun saveWatchingDevice(device: String, token: String) =
        save("watching-sync", JSONObject().put("device", device).put("token", token))

    fun forgetWatchingDevice() = synchronized(lock) { file("watching-sync").delete() }

    fun jellyfinSettings(): JSONObject? = load("plugin-jellyfin-v1", "Jellyfin")

    fun saveJellyfinSettings(value: JSONObject) = save("plugin-jellyfin-v1", value)

    private fun file(provider: Provider) = file(provider.name)
    private fun file(slot: String) = AtomicFile(File(directory, "orbit-${slot.lowercase()}.enc"))

    private fun load(provider: Provider): JSONObject? = load(provider.name, provider.label)

    private fun load(slot: String, label: String): JSONObject? = synchronized(lock) {
        val file = file(slot)
        if (!file.baseFile.exists()) return null
        try {
            val bytes = file.readFully()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
            cipher.updateAAD(slot.toByteArray())
            JSONObject(cipher.doFinal(bytes, 12, bytes.size - 12).toString(Charsets.UTF_8))
        } catch (_: Exception) {
            throw ProviderFailure("Reconnect $label in Settings to unlock its credentials.",
                problem = ProviderProblem.AUTHENTICATION)
        }
    }

    private fun save(provider: Provider, value: JSONObject) = save(provider.name, value)

    private fun save(slot: String, value: JSONObject) = synchronized(lock) {
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key(true))
            cipher.updateAAD(slot.toByteArray())
            val bytes = cipher.iv + cipher.doFinal(value.toString().toByteArray())
            val file = file(slot)
            val stream = file.startWrite()
            try {
                stream.write(bytes)
                file.finishWrite(stream)
            } catch (failure: Exception) {
                file.failWrite(stream)
                throw failure
            }
        } catch (_: Exception) {
            throw ProviderFailure("Android could not save the credentials securely.")
        }
    }

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    private companion object {
        val lock = Any()
        const val alias = "Orbit Android provider credentials"
    }
}
