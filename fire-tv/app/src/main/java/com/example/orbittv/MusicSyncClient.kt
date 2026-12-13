package com.example.orbittv

import android.net.Uri
import org.json.JSONObject
import java.io.File
import java.io.FilterInputStream
import java.io.InputStream
import java.io.IOException
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

internal data class MusicComputer(val host: String, val port: Int, val pin: String, val token: String)
internal class MusicCatalogueChanged : IOException("The desktop library is still changing. Orbit will check again.")

private const val trackListRoute = "/api/v1/music/tracks"
private const val youtubeJobsRoute = "/api/v1/music/youtube-jobs"

internal data class MusicPairing(val computer: MusicComputer, val code: String) {
    companion object {
        fun parse(value: String): MusicPairing {
            val link = Uri.parse(value.trim())
            fun invalid(): Nothing = throw ProviderFailure("Paste the complete pairing details from Orbit on your computer.")
            if (value.length > 1024 || link.scheme != "orbit-music" || link.authority != "pair") invalid()
            val host = link.getQueryParameter("host")?.takeIf(::privateMusicHost) ?: invalid()
            val port = link.getQueryParameter("port")?.toIntOrNull()?.takeIf { it in 1024..65535 } ?: invalid()
            val pin = link.getQueryParameter("pin")?.takeIf(::musicHash) ?: invalid()
            val code = link.getQueryParameter("code")?.takeIf { it.matches(Regex("[0-9]{8}")) } ?: invalid()
            return MusicPairing(MusicComputer(host, port, pin, ""), code)
        }
    }
}

internal fun privateMusicHost(value: String): Boolean {
    val numbers = value.split('.').map { field ->
        field.toIntOrNull()?.takeIf { it in 0..255 && it.toString() == field } ?: return false
    }
    if (numbers.size != 4) return false
    return numbers[0] == 10 || (numbers[0] == 172 && numbers[1] in 16..31) ||
        (numbers[0] == 192 && numbers[1] == 168)
}

internal val musicTrackId = Regex("[a-f0-9-]{36}")
private val fingerprint = Regex("[a-f0-9]{64}")
private val musicVersion = Regex("[a-f0-9]{24}-[0-9]{1,12}")
private val bearer = Regex("[A-Za-z0-9_-]{43}")
internal fun musicHash(value: String) = fingerprint.matches(value)

internal data class ComputerTrack(
    val id: String, val title: String, val artist: String, val album: String,
    val name: String, val bytes: Long, val version: String,
) {
    companion object {
        fun read(row: JSONObject): ComputerTrack? {
            val id = row.optString("id").takeIf(musicTrackId::matches) ?: return null
            val size = row.optLong("size").takeIf { it in 1..1_073_741_824L } ?: return null
            val version = row.optString("version").takeIf(::musicHash) ?: return null
            val name = cleanName(row.optString("name"))
            val title = cleanName(row.optString("title")).ifBlank { name }.takeIf(String::isNotBlank) ?: return null
            return ComputerTrack(id, title, cleanName(row.optString("artist")), cleanName(row.optString("album")),
                name, size, version)
        }
    }
}

internal data class MusicTrackStream(val input: InputStream, val contentType: String)

internal class MusicSyncClient(private val computer: MusicComputer, private val scope: RequestScope) {
    private val socketFactory = SSLContext.getInstance("TLS").apply {
        init(null, arrayOf<X509TrustManager>(object : X509TrustManager {
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) =
                throw CertificateException("Server certificates only.")

            override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
                val certificate = chain.firstOrNull() ?: throw CertificateException("Missing computer certificate.")
                certificate.checkValidity()
                if (!matchesPin(certificate)) throw CertificateException("Computer identity does not match.")
            }
        }), SecureRandom())
    }.socketFactory

    fun pair(code: String, name: String): String {
        val body = JSONObject().put("code", code).put("name", name).toString().toByteArray()
        val token = json("/api/v1/pair/complete", body = body).optString("token")
        return token.takeIf(bearer::matches) ?: throw ProviderFailure("The computer did not return a pairing token.")
    }

    fun changes(after: String, waiting: Boolean): String {
        require(after.isEmpty() || musicVersion.matches(after))
        val value = json("/api/v1/music/changes?after=$after", timeout = if (waiting) 26_000 else 6_000)
        return revision(value)
    }

    fun list(after: String, version: String) =
        json("$trackListRoute?after=$after&revision=$version").also {
            if (revision(it) != version) throw MusicCatalogueChanged()
        }

    fun youtubeJobs(order: TvYoutubeOrder? = null): JSONObject {
        check(BuildConfig.FIRE_TV)
        return json(youtubeJobsRoute, body = order?.payload()?.toString()?.toByteArray(Charsets.UTF_8))
    }

    fun retryYoutubeJob(id: String): JSONObject {
        check(BuildConfig.FIRE_TV)
        require(tvYoutubeJobId.matches(id))
        val request = JSONObject().put("action", "retry").put("id", id).toString().toByteArray(Charsets.UTF_8)
        return json(youtubeJobsRoute, body = request)
    }

    fun download(track: ComputerTrack, temporary: File) {
        open(trackRoute(track), 25_000) { connection ->
            audioType(connection, track)
            connection.inputStream.use { input ->
                temporary.outputStream().use { output ->
                    val bytes = ByteArray(64 * 1024)
                    var remaining = track.bytes
                    while (remaining > 0) {
                        scope.check()
                        val count = input.read(bytes, 0, minOf(bytes.size.toLong(), remaining).toInt())
                        if (count < 0) throw IOException("Incomplete music file")
                        output.write(bytes, 0, count)
                        remaining -= count
                    }
                    output.fd.sync()
                }
            }
        }
    }

    fun openTrack(
        track: ComputerTrack,
        connect: (URI) -> HttpsURLConnection = { it.toURL().openConnection() as HttpsURLConnection },
    ): MusicTrackStream {
        val route = trackRoute(track)
        scope.check()
        val connection = connect(endpoint(route))
        try {
            connection.instanceFollowRedirects = false
            connection.readTimeout = 10_000
            connection.useCaches = false
            connection.setRequestProperty("Accept-Encoding", "identity")
            configure(connection, connection.readTimeout)
            checkResponse(connection, route, pairing = false)
            val contentType = audioType(connection, track)
            val input = connection.inputStream
            return MusicTrackStream(object : FilterInputStream(input) {
                override fun close() {
                    try {
                        super.close()
                    } finally {
                        connection.disconnect()
                    }
                }
            }, contentType)
        } catch (failure: Exception) {
            connection.disconnect()
            throw failure
        }
    }

    private fun trackRoute(track: ComputerTrack): String {
        require(musicTrackId.matches(track.id) && musicHash(track.version))
        return "$trackListRoute/${track.id}/download?version=${track.version}"
    }

    private fun audioType(connection: HttpsURLConnection, track: ComputerTrack): String {
        val type = connection.contentType.orEmpty()
        if (connection.contentLengthLong != track.bytes ||
            connection.getHeaderField("ETag") != "\"${track.version}\"" ||
            !type.startsWith("audio/")) {
            throw ProviderFailure("The computer returned a different music file.", true)
        }
        return type
    }

    private fun revision(value: JSONObject): String = value.optString("revision").takeIf(musicVersion::matches)
        ?: throw ProviderFailure("Music Sync returned an unsupported response.")

    private fun json(route: String, timeout: Int = 10_000, body: ByteArray? = null): JSONObject =
        open(route, timeout, body) { connection ->
            val maximum = 384 * 1024
            val bytes = connection.inputStream.use { it.readUpTo(maximum + 1) }
            if (bytes.size > maximum) throw ProviderFailure("The computer returned too many tracks in one page.")
            JSONObject(bytes.toString(Charsets.UTF_8))
        }

    private fun matchesPin(certificate: X509Certificate): Boolean {
        val digest = MessageDigest.getInstance("SHA-256").digest(certificate.encoded)
        return MessageDigest.isEqual(digest, computer.pin.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
    }

    private fun endpoint(route: String): URI {
        require(privateMusicHost(computer.host) && computer.port in 1024..65535 && musicHash(computer.pin))
        return URI("https://${computer.host}:${computer.port}$route")
    }

    private fun configure(connection: HttpsURLConnection, timeout: Int) {
        connection.connectTimeout = minOf(6000, timeout)
        connection.sslSocketFactory = socketFactory
        connection.hostnameVerifier = javax.net.ssl.HostnameVerifier { host, session ->
            host == computer.host &&
                (session.peerCertificates.firstOrNull() as? X509Certificate)?.let(::matchesPin) == true
        }
        if (computer.token.isNotEmpty()) connection.setRequestProperty("Authorization", "Bearer ${computer.token}")
    }

    private fun checkResponse(connection: HttpsURLConnection, route: String, pairing: Boolean) {
        when (connection.responseCode) {
            200 -> Unit
            401 -> throw ProviderFailure(when {
                pairing -> "The pairing code expired or was incorrect."
                route == youtubeJobsRoute -> "Pair this Fire TV with the computer again."
                else -> "Pair this tablet with the computer again."
            })
            403 -> if (route == youtubeJobsRoute) throw ProviderFailure("Allow YouTube downloads for this Fire TV in Music Sync on the computer.")
                else throw ProviderFailure("The computer could not complete the Music Sync request.", true)
            404, 405 -> if (route == youtubeJobsRoute) throw ProviderFailure("This computer does not have Fire TV download support.")
                else throw ProviderFailure("The computer could not complete the Music Sync request.", true)
            409 -> {
                if (route.startsWith("$trackListRoute?")) throw MusicCatalogueChanged()
                if (route == youtubeJobsRoute) throw ProviderFailure("The job has changed. Refresh computer jobs.")
                throw ProviderFailure("The desktop music file changed. Orbit will try it on the next check.", true)
            }
            429 -> throw ProviderFailure("Music Sync is busy. Try again shortly.", true)
            else -> throw ProviderFailure("The computer could not complete the Music Sync request.", true)
        }
    }

    private fun <T> open(route: String, timeout: Int, body: ByteArray? = null,
                         read: (HttpsURLConnection) -> T): T =
        scope.open(endpoint(route), timeout) { raw ->
            val connection = raw as HttpsURLConnection
            configure(connection, timeout)
            if (body != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body) }
            }
            checkResponse(connection, route, pairing = route == "/api/v1/pair/complete")
            read(connection)
        }
}
