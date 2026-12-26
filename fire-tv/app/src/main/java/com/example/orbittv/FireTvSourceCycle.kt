package com.example.orbittv

import java.io.IOException
import java.io.Serializable
import java.util.concurrent.CancellationException

/** The locator is the account + download + file reference, or the persisted document URI.
 * A signed CDN URL and a prepared stream descriptor never become attempt identities. */
data class EpisodeFile(
    val locator: String, val name: String, val identity: VideoIdentity?,
    val verified: Boolean, val bytes: Long? = null,
) : Serializable {
    internal val ref get() = TorBoxRef.parse(locator)
    internal val local get() = locator.startsWith("content://") || locator.startsWith("android.resource://")
    internal val key get() = ref?.toString() ?: locator
    internal fun entry(target: VideoIdentity) = MediaEntry(locator, target.match.display, false,
        seriesKey = target.watchKey, originalName = name, videoIdentity = target)
    internal fun option() = PlaybackSourceOption(locator, name, resolutionTag(name))
    override fun toString() = "EpisodeFile(verified=$verified)"
}

internal fun PlaybackCandidate.episodeFile() = EpisodeFile(entry.uri, entry.originalName,
    entry.playbackIdentity(), match == PlayMatch.VERIFIED, bytes)

private val editionTag = Regex("""\b(extended|uncut|unrated|theatrical|director'?s[ ._-]+cut|alternate[ ._-]+cut|broadcast|recut|remaster(?:ed)?|special[ ._-]+edition)\b""",
    RegexOption.IGNORE_CASE)
private fun edition(name: String) = editionTag.findAll(name.replace('_', ' ')).map { normalizeTitle(it.value) }.toSet()

internal fun EpisodeFile.matchesPin(target: VideoIdentity, file: TorBoxFile, confirmed: Boolean): Boolean {
    if (ref != file.ref || name != file.name || (bytes != null && file.bytes != bytes)) return false
    val match = file.identity?.let(target.match::playMatch) ?: return false
    return match == PlayMatch.VERIFIED || confirmed
}

internal enum class OpenFailure(val label: String, val blocksAccount: Boolean = false, val global: Boolean = false) {
    CERTIFICATE("Certificate verification failed"), TLS("TLS connection failed"), TIMEOUT("Source timed out"),
    FILE("File unavailable"), MEDIA_DENIED("Media access denied after renewal"),
    MEDIA_UNAVAILABLE("Media unavailable after renewal"), TRANSPORT("Media transport failed"),
    PLAYER("Playback failed"), TIMELINE("Incompatible edition or timeline"), INVALID("File did not match"),
    AUTH("Account unavailable", true), LIMIT("Provider rate limited", true), GLOBAL("Player unavailable", global = true)
}

internal fun openFailure(error: Throwable): OpenFailure {
    if (error is CancellationException || error is InterruptedException) throw CancellationException()
    if (error is ProviderFailure && error.problem == ProviderProblem.SERVER && (error.retryAfterMs ?: 0) > 0)
        return OpenFailure.LIMIT
    val problem = when (error) {
        is ProviderFailure -> error.problem
        is java.io.FileNotFoundException, is SecurityException -> ProviderProblem.FILE
        is IOException -> providerNetworkError("Media", error).problem
        else -> return OpenFailure.GLOBAL
    }
    return when (problem) {
        ProviderProblem.CERTIFICATE -> OpenFailure.CERTIFICATE
        ProviderProblem.TLS -> OpenFailure.TLS
        ProviderProblem.TIMEOUT -> OpenFailure.TIMEOUT
        ProviderProblem.MEDIA_DENIED -> OpenFailure.MEDIA_DENIED
        ProviderProblem.MEDIA_UNAVAILABLE -> OpenFailure.MEDIA_UNAVAILABLE
        ProviderProblem.RATE_LIMIT -> OpenFailure.LIMIT
        ProviderProblem.AUTHENTICATION, ProviderProblem.CONFIGURATION, ProviderProblem.ACCESS,
        ProviderProblem.RUNTIME -> OpenFailure.AUTH
        ProviderProblem.FLAGGED, ProviderProblem.FILE, ProviderProblem.INCOMPATIBLE -> OpenFailure.FILE
        else -> OpenFailure.TRANSPORT
    }
}

/** Single owner on the player thread. Resolving and playing both hold the same claim.
 * A failure consumes it. Normal buffering, pauses, seeks and completion have no retry transition. */
internal class FireTvSourceCycle(
    val target: VideoIdentity, val ranked: List<EpisodeFile>, private val quality: PlaybackQuality,
    private val localEnabled: Boolean, private val accountEnabled: Boolean,
) {
    class Attempt(val file: EpisodeFile, val first: Boolean, val ordinal: Int)
    private val queue = ranked.iterator()
    private val used = hashSetOf<String>()
    private val failures = mutableListOf<OpenFailure>()
    private var accountBlocked = false
    private var cancelled = false
    private var active: Attempt? = null
    private val first = ranked.first()
    private val cut = edition(first.name)
    val reasons get() = failures.distinct().joinToString(" · ") { it.label }
    val attempts get() = used.size

    init { require(target.season != null && target.episode != null) }

    private fun eligible(file: EpisodeFile, selected: Boolean): Boolean {
        val match = file.identity?.let(target::playMatch) ?: return false
        if (file.ref != null && accountBlocked) return false
        if (!selected) {
            if (!file.verified || match != PlayMatch.VERIFIED || edition(file.name) != cut) return false
            if (!quality.permits(sourceHeight(resolutionTag(file.name)))) return false
            val ref = file.ref
            if (ref != null) {
                if (!accountEnabled || first.ref?.account?.let { it != ref.account } == true) return false
            } else if (!file.local || !localEnabled) return false
        }
        // A pack member can require its parent directory for identification. The fresh
        // TorBox listing supplies that evidence. Documents must identify the episode themselves.
        if (file.local && !selected && fileIdentity(file.name)?.let(target.match::playMatch) != PlayMatch.VERIFIED) return false
        return true
    }

    fun claim(): Attempt? {
        if (cancelled || active != null) return null
        while (queue.hasNext()) {
            val file = queue.next()
            val selected = file === first
            if (file.key in used || !eligible(file, selected)) continue
            used += file.key
            return Attempt(file, selected, used.size).also { active = it }
        }
        return null
    }

    fun owns(attempt: Attempt) = !cancelled && active === attempt
    fun fail(attempt: Attempt, failure: OpenFailure): Boolean {
        if (!owns(attempt)) return false
        failures += failure
        active = null
        if (failure.blocksAccount) accountBlocked = true
        if (failure.global) cancelled = true
        return true
    }

    fun cancel() { cancelled = true; active = null }
}

internal fun compatibleEpisodeHandoff(transition: VideoHandoff, duration: Long) =
    (transition.duration <= 0 && transition.position == 0L ||
        compatibleTimeline(transition.duration, duration)) && transition.position in 0 until duration
