package com.example.orbittv

import java.net.URI
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Signs a POST to IMDb's fixed AWS Data Exchange endpoint. */
internal object ImdbRequest {
    val endpoint: URI = URI.create("https://api-fulfill.dataexchange.us-east-1.amazonaws.com/v1")
    private val timestampFormat = DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss'Z'", Locale.ROOT)
        .withZone(ZoneOffset.UTC)
    private val identifier = Regex("[A-Za-z0-9_-]{8,128}")
    private val apiKey = Regex("[A-Za-z0-9_.~+/=-]{8,512}")
    private val awsSecret = Regex("[A-Za-z0-9+/=]{8,128}")
    private val sessionToken = Regex("[A-Za-z0-9_.~+/=-]{1,16384}")

    fun validate(account: ImdbAccount) {
        if (!apiKey.matches(account.apiKey) || !identifier.matches(account.accessKeyId) ||
            !awsSecret.matches(account.secretAccessKey) ||
            (account.sessionToken.isNotEmpty() && !sessionToken.matches(account.sessionToken))) {
            throw ProviderFailure("Check the IMDb API key and AWS access credentials.")
        }
        if (!listOf(account.dataSetId, account.revisionId, account.assetId).all(identifier::matches)) {
            throw ProviderFailure("Enter the dataset, revision and asset IDs from your AWS Data Exchange subscription.")
        }
    }

    fun headers(account: ImdbAccount, body: ByteArray, now: Instant): Map<String, String> {
        val timestamp = timestampFormat.format(now)
        val date = timestamp.take(8)
        val credentialScope = "$date/us-east-1/dataexchange/aws4_request"
        val headers = sortedMapOf(
            "content-type" to "application/json",
            "host" to endpoint.host,
            "x-amz-date" to timestamp,
            "x-amzn-dataexchange-asset-id" to account.assetId,
            "x-amzn-dataexchange-data-set-id" to account.dataSetId,
            "x-amzn-dataexchange-revision-id" to account.revisionId,
            "x-api-key" to account.apiKey,
        )
        if (account.sessionToken.isNotEmpty()) headers["x-amz-security-token"] = account.sessionToken
        val signedHeaders = headers.keys.joinToString(";")
        val canonicalHeaders = headers.entries.joinToString("") { "${it.key}:${it.value}\n" }
        val canonicalRequest = listOf("POST", endpoint.path, "", canonicalHeaders, signedHeaders, hash(body))
            .joinToString("\n")
        val stringToSign = listOf("AWS4-HMAC-SHA256", timestamp, credentialScope, hash(canonicalRequest.toByteArray()))
            .joinToString("\n")
        val dateKey = hmac("AWS4${account.secretAccessKey}".toByteArray(), date)
        val regionKey = hmac(dateKey, "us-east-1")
        val serviceKey = hmac(regionKey, "dataexchange")
        val signature = hex(hmac(hmac(serviceKey, "aws4_request"), stringToSign))
        headers.remove("host") // HttpsURLConnection supplies the fixed endpoint host.
        headers["Authorization"] = "AWS4-HMAC-SHA256 Credential=${account.accessKeyId}/$credentialScope, " +
            "SignedHeaders=$signedHeaders, Signature=$signature"
        return headers
    }

    private fun hash(value: ByteArray) = hex(MessageDigest.getInstance("SHA-256").digest(value))
    private fun hex(value: ByteArray) = value.joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 0xff) }
    private fun hmac(key: ByteArray, value: String) = Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(key, "HmacSHA256"))
        doFinal(value.toByteArray())
    }
}
