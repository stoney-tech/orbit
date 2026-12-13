package com.example.orbittv

import java.net.URI
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

internal fun parseTorznabComputer(value: String): MusicComputer? {
    val uri = runCatching { URI(value.trim()) }.getOrNull() ?: return null
    val host = uri.host?.takeIf(::privateMusicHost) ?: return null
    val parts = uri.path.orEmpty().split('/')
    if (uri.scheme != "orbit-torznab" || uri.port !in 1024..65535 || uri.rawUserInfo != null ||
        uri.rawQuery != null || uri.rawFragment != null || parts.size != 3) return null
    val pin = parts[1].takeIf(::musicHash) ?: return null
    val token = parts[2].takeIf { it.matches(Regex("[A-Za-z0-9_-]{43}")) } ?: return null
    return MusicComputer(host, uri.port, pin, token)
}

internal fun MusicComputer.authenticateTorznab(connection: HttpsURLConnection) {
    require(connection.url.host == host && connection.url.port == port && privateMusicHost(host) && musicHash(pin))
    fun matches(certificate: X509Certificate): Boolean =
        MessageDigest.getInstance("SHA-256").digest(certificate.encoded)
            .joinToString("") { "%02x".format(it) } == pin
    connection.sslSocketFactory = SSLContext.getInstance("TLS").apply {
        init(null, arrayOf<X509TrustManager>(object : X509TrustManager {
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) =
                throw CertificateException("Server certificates only.")
            override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
                val server = chain.firstOrNull() ?: throw CertificateException("Missing Torznab certificate.")
                server.checkValidity()
                if (!matches(server)) throw CertificateException("Torznab certificate does not match.")
            }
        }), null)
    }.socketFactory
    connection.hostnameVerifier = javax.net.ssl.HostnameVerifier { peer, session ->
        peer == host && (session.peerCertificates.firstOrNull() as? X509Certificate)?.let(::matches) == true
    }
    connection.setRequestProperty("Authorization", "Bearer $token")
}
