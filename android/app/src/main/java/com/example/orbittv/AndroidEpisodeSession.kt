package com.example.orbittv

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns

internal fun continuingEpisodeWatch(previous: WatchPlayback?, started: WatchPlayback?): WatchPlayback? {
    if (started == null) return null
    return previous?.takeIf { it.device == started.device && it.identity.matches(started.identity) } ?: started
}

/** Owns the ranked result for a single episode. No discovery, account additions or
 * deferred magnets are reachable from the automatic resolution path. */
internal class AndroidEpisodeSession(private val context: Context, val request: Movie) {
    val target = requireNotNull(request.identity)
    private val library = OrbitLibrary(context)
    private val settings = library.preferences
    private val policy = ProviderSearchPreferences(settings)
    private fun cycleFor(files: List<EpisodeFile>) =
        AndroidEpisodeFallback(target, files, PlaybackQuality.load(settings),
            policy.enabled(ProviderSearchMethod.LOCAL),
            policy.enabled(ProviderSearchMethod.TORBOX) || policy.enabled(ProviderSearchMethod.TORBOX_API))
    private val initial = cycleFor(request.episodeFiles)
    // "Resume" may prefer an opaque pointer into this authorized set. A manual
    // choice always leads its own cycle, regardless of older history.
    val cycle = request.rememberedEpisodeFile?.let(initial::remembered)?.let { file ->
        cycleFor(listOf(file) + request.episodeFiles.filterNot { it.key == file.key })
    } ?: initial
    var attempt: AndroidEpisodeFallback.Attempt? = null
        private set
    var handoff = request.handoff
    // A saved Play with no checkpoint is an explicit start at the beginning.
    // It must not pick up a different document's earlier progress after a prefix failure.
    private var history = request.resumeSource?.takeIf { original ->
        handoff != null || library.entries().any { it.uri == original }
    }
    private var recorded = false

    fun next() = cycle.claim().also { attempt = it }

    fun resolve(scope: RequestScope, claim: AndroidEpisodeFallback.Attempt): String {
        scope.check()
        val file = claim.file
        val selected = claim.first && file.key == request.episodeFiles.first().key
        if (!selected) {
            val enabled = if (file.ref == null) policy.enabled(ProviderSearchMethod.LOCAL)
                else policy.enabled(ProviderSearchMethod.TORBOX) || policy.enabled(ProviderSearchMethod.TORBOX_API)
            if (!enabled || !PlaybackQuality.load(settings).permits(sourceHeight(resolutionTag(file.name))))
                throw ProviderFailure("This source is disabled.", problem = ProviderProblem.FILE)
        }
        val candidate = file.candidateFor(target)
        if (file.locator.startsWith("content://")) {
            val uri = Uri.parse(file.locator)
            val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }
            if (!file.documentMatches(target, name, selected))
                throw ProviderFailure("The document no longer matches this episode.", problem = ProviderProblem.FILE)
        }
        scope.check()
        // The normal resolver prefers a saved download. It rechecks permissions,
        // metering and the original member (also on every link renewal).
        return resolveVideo(context, candidate.entry, scope, candidate)
    }

    fun opened(claim: AndroidEpisodeFallback.Attempt, uri: String): Movie {
        check(cycle.owns(claim))
        val file = claim.file
        val key = history ?: file.locator.also { history = it }
        val entry = file.entry(target)
        // Use one logical row, even when a later source carries the same episode.
        if (!recorded) {
            val original = request.episodeFiles.firstOrNull { it.locator == key }?.entry(target)
                ?: library.entries().firstOrNull { it.uri == key } ?: entry
            if (library.entries().none { it.uri == original.uri && it.videoIdentity == target }) library.add(listOf(original))
            library.played(original)
            recorded = true
        }
        val manual = request.episodeFiles.filter { it.verified && it.key != file.key }.map { it.option() }
        // Legacy same-file saves may predate stored duration. Read that position in the
        // usual fragment path. An alternate still needs a known compatible timeline.
        val transfer = handoff?.takeUnless { it.duration <= 0 && it.position > 0 && claim.first && file.locator == key }
        return request.copy(videoUrl = uri, sourceKey = file.locator, releaseName = file.name,
            resumeSource = key, handoff = transfer,
            rememberedEpisodeFile = null,
            sourceOptions = (manual + request.sourceOptions.filter { it.cachedReference }).distinctBy { it.locator }.take(20))
    }

    fun retain(player: PlaybackVideoFragment) {
        val previous = handoff
        // A replacement may fail before it has delivered its initial seek. Never
        // let its initial zero, or a duration from a rejected cut, replace the anchor.
        val position = if (player.hasTrustedTime) player.playbackPosition else previous?.position ?: 0L
        val duration = if (player.hasTrustedTime || previous == null) player.playbackDuration else previous.duration
        val audio = player.tracks.firstOrNull { it.kind == "audio" && it.selected }
        val caption = player.tracks.firstOrNull { it.kind == "sub" && it.selected }
        handoff = VideoHandoff(position, duration, !player.playbackWanted,
            if (player.playbackPrepared) player.speed else previous?.speed ?: 1.0,
            audio?.language ?: previous?.audioLanguage,
            if (player.tracks.isEmpty()) previous?.captionLanguage else caption?.language,
            if (player.tracks.isEmpty()) previous?.externalCaption else caption?.externalFile,
            if (player.tracks.isEmpty()) previous?.captionsOff == true else caption == null)
    }
}
