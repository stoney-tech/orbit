package com.example.orbittv

import android.util.Xml
import java.io.StringReader
import java.net.URI
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserException

internal class TorznabEndpoint(val url: URI, val key: String)
internal data class TorznabReference(val title: String, val hash: String, val bytes: Long?)

internal fun readTorznabFeed(body: String, capabilities: Boolean = false, label: String = "Hosted Torznab"): List<TorznabReference> {
    fun incompatible(): Nothing = throw ProviderFailure("$label returned an incompatible response.",
        problem = ProviderProblem.INCOMPATIBLE)
    fun reject(error: String?): Nothing {
        val kind = when (error) {
            "100" -> ProviderProblem.AUTHENTICATION
            "101", "102" -> ProviderProblem.ACCESS
            else -> ProviderProblem.INCOMPATIBLE
        }
        val message = when (kind) {
            ProviderProblem.AUTHENTICATION -> "$label rejected its API key."
            ProviderProblem.ACCESS -> "$label denied access."
            else -> "$label could not complete the request."
        }
        throw ProviderFailure(message, problem = kind)
    }
    if ("<!DOCTYPE" in body || "<!ENTITY" in body) incompatible()
    return try {
        val parser = Xml.newPullParser()
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
        parser.setInput(StringReader(body))
        if (parser.nextTag() != XmlPullParser.START_TAG) incompatible()
        if (parser.name == "error") reject(parser.getAttributeValue(null, "code"))
        if (capabilities) {
            if (parser.name != "caps") incompatible()
            return emptyList()
        }
        if (parser.name != "rss") incompatible()
        val results = mutableListOf<TorznabReference>()
        val hashPattern = Regex("[a-f0-9]{40}")
        var inChannel = false
        var itemDepth = 0
        var title = ""
        var hash: String? = null
        var bytes: Long? = null
        while (results.size < 60) {
            when (parser.next()) {
                XmlPullParser.END_DOCUMENT -> break
                XmlPullParser.START_TAG -> when {
                    parser.depth == 2 && parser.name == "channel" -> inChannel = true
                    parser.name == "error" && parser.depth <= 3 -> reject(parser.getAttributeValue(null, "code"))
                    inChannel && parser.depth == 3 && parser.name == "item" -> {
                        itemDepth = parser.depth
                        title = ""
                        hash = null
                        bytes = null
                    }
                    itemDepth > 0 && parser.depth == itemDepth + 1 -> when (parser.name.substringAfter(':')) {
                        "title" -> title = parser.nextText()
                        "link" -> magnetHash(parser.nextText().trim())?.let { hash = it }
                        "enclosure" -> {
                            magnetHash(parser.getAttributeValue(null, "url").orEmpty())?.let { hash = it }
                            bytes = parser.getAttributeValue(null, "length")?.toLongOrNull()?.takeIf { it > 0 } ?: bytes
                        }
                        "attr" -> {
                            val value = parser.getAttributeValue(null, "value").orEmpty()
                            when (parser.getAttributeValue(null, "name")?.lowercase(java.util.Locale.ROOT)) {
                                "infohash" -> value.lowercase(java.util.Locale.ROOT).takeIf(hashPattern::matches)?.let { hash = it }
                                "magneturl" -> magnetHash(value)?.let { hash = it }
                                "size" -> value.toLongOrNull()?.takeIf { it > 0 }?.let { bytes = it }
                            }
                        }
                    }
                }
                XmlPullParser.END_TAG -> if (itemDepth > 0 && parser.depth == itemDepth && parser.name == "item") {
                    hash?.takeIf(hashPattern::matches)?.let { results += TorznabReference(title, it, bytes) }
                    itemDepth = 0
                }
            }
        }
        if (!inChannel) incompatible()
        results
    } catch (_: XmlPullParserException) {
        incompatible()
    }
}
