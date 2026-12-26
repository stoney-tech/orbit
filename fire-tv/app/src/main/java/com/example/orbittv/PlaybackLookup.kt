package com.example.orbittv

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.util.concurrent.TimeUnit

internal data class PlaybackCandidate(
    val entry: MediaEntry,
    val match: PlayMatch,
    val onDevice: Boolean,
    val listedByTorBox: Boolean = false,
    val bytes: Long? = null,
)

internal data class OpenedVideo(val entry: MediaEntry, val uri: String,
                                val alternatives: List<PlaybackSourceOption> = emptyList(),
                                val episodeRequest: Movie? = null)

private data class CachedPlaybackReference(val source: DiscoveredSource, val method: ProviderSearchMethod,
                                           val publisherFile: PublisherFile?, val resolutionHint: String?) {
    val height get() = sourceHeight(resolutionHint)
}

internal class ChooseFile(val target: VideoIdentity, val files: List<PlaybackCandidate>) : IOException("Choose a file")

// Resolve identity before ranking by resolution. Never promote a weaker file after a link fails.
internal fun scopedFiles(target: VideoIdentity, files: List<PlaybackCandidate>, catalogueYears: Set<Int>,
                         complete: Boolean = true): List<PlaybackCandidate> {
    val distinct = files.distinctBy { it.entry.uri }
    val confirmed = distinct.filter { it.match == PlayMatch.VERIFIED }
    if (confirmed.isNotEmpty()) return confirmed
    val years = catalogueYears + listOfNotNull(target.year) + distinct.mapNotNull { it.entry.playbackIdentity()?.year }
    // Uniqueness is not evidence of a show's edition. Require an explicit selection.
    if (target.episode != null || years.size > 1) return distinct
    // Size is supporting evidence only after exact title, type and year checks.
    val supported = distinct.filter { (it.bytes ?: 0L) >= 100L * 1024 * 1024 }
    val best = supported.singleOrNull() ?: distinct.singleOrNull()?.takeIf { complete }
    return if (best == null) distinct else listOf(best.copy(match = PlayMatch.VERIFIED))
}

internal enum class SourceLookupOutcome { CHOOSE_FILE, NO_MATCH, CONNECTIONS_REQUIRED, INCOMPLETE, FILE_UNCONFIRMED, FLAGGED }

internal data class PlaybackLookupResult(
    val opened: OpenedVideo?,
    val candidates: List<PlaybackCandidate> = emptyList(),
    val notices: List<String> = emptyList(),
    val sources: List<DiscoveredSource> = emptyList(),
    val emptyMessage: String = "No matching playable file was found.",
    val showConnections: Boolean = false,
    val searchDetails: List<String> = emptyList(),
    val outcome: SourceLookupOutcome = SourceLookupOutcome.NO_MATCH,
    val accountMiss: String? = null,
)

/** A catalogue listing is a title identity. Resolve an actual file before starting the player. */
internal class PlaybackLookup(
    private val context: Context,
    private val scope: RequestScope,
    private val providers: DirectProviders = DirectProviders(context, scope),
    private val catalogue: List<CatalogueItem> = emptyList(),
) {
    private val library = OrbitLibrary(context)
    private val downloads = OrbitDownloads(context)

    private fun knownYears(target: VideoIdentity): Set<Int> {
        val title = lookupTitle(target.title)
        val cached = StreamHomeCache(context)
        return (catalogue + listOf("featured", "movies", "series", "saved-titles").flatMap { cached.titles(it) })
            .filter { it.series == (target.episode != null) && lookupTitle(it.title) == title }
            .mapNotNull { it.year }.toSet()
    }

    fun openCachedMagnet(target: VideoIdentity, magnet: String, status: (String) -> Unit = {}): OpenedVideo {
        val hash = magnetHash(magnet.trim()) ?: throw ProviderFailure("Enter a valid torrent magnet link.")
        scope.playbackTrace = PlaybackDiagnostics.begin(target)
        status("Checking the TorBox cache…")
        if (!providers.isTorrentCached(hash)) {
            throw ProviderFailure("TorBox doesn’t have this magnet cached. Choose another authorized source.")
        }
        val source = DiscoveredSource(hash, target.match.display, "", "", "", null, "",
            cached = true, provider = Provider.TORBOX, identity = target.match)
        val policy = ProviderSearchPreferences(library.preferences).torBoxPolicy()
        val id = providers.addToTorBox(source, cachedOnly = true, policy = policy)
            ?: throw ProviderFailure("TorBox couldn’t open this cached release.")
        status("Waiting for TorBox file availability…")
        val files = awaitTorBoxFiles(TorBoxDownload(TorBoxGroup.TORRENTS, id), policy, deadlineAfter(20_000), newlySubmitted = true)
        val options = scopedFiles(target, torBoxMatches(target, files), knownYears(target))
        if (options.any { it.match == PlayMatch.POSSIBLE }) throw ChooseFile(target, options)
        val candidate = rank(options).firstOrNull()
            ?: throw ProviderFailure("TorBox didn’t list a file that Orbit could verify for this title or episode. Check Browse TorBox files.")
        return if (BuildConfig.FIRE_TV && target.episode != null && target.season != null)
            episodeRequest(target, candidate, rank(options)) else open(target, candidate, status)
    }

    fun openBest(target: VideoIdentity, refreshTorBox: Boolean = false,
                 status: (String) -> Unit = {}): PlaybackLookupResult = scope.limitSearch(150_000) {
        val evidence = DiscoveryEvidence()
        scope.discovery = evidence
        try {
            FireTvReview.lookup(target)
            val result = orderedLookup(target, refreshTorBox, status)
            FireTvReview.outcome(result)
            val accountMiss = if (BuildConfig.FIRE_TV && target.episode != null &&
                result.opened == null && result.outcome == SourceLookupOutcome.NO_MATCH &&
                result.candidates.isEmpty() && result.sources.isEmpty()) evidence.episodeMiss() else null
            result.copy(searchDetails = result.searchDetails + evidence.details(), accountMiss = accountMiss)
        } finally {
            FireTvReview.details(evidence)
            scope.discovery = null
        }
    }

    private fun orderedLookup(target: VideoIdentity, refreshTorBox: Boolean,
                              status: (String) -> Unit): PlaybackLookupResult {
        val plan = ProviderSearchPreferences(library.preferences)
        val torznab = providers.torznabConnection()
        val steps = ProviderSearchMethod.entries.map { providers.searchStep(it, plan, torznab, target.match) }
        val ready = steps.filter { it.availability == SearchAvailability.READY }.map(SearchStep::method)
        val existingOnly = FireTvReview.existingOnly(target)
        val methods = if (existingOnly) FireTvMemberReview.methods(ready) else ready
        val quality = PlaybackQuality.load(library.preferences)
        val externalSteps = steps.filter { it.method.externalDiscovery }
        val trace = PlaybackDiagnostics.begin(target)
        scope.playbackTrace = trace
        if (refreshTorBox) trace.stage("Refresh requested · checking the current account library")
        val notices = mutableListOf<String>()
        val details = steps.filter { it.availability != SearchAvailability.READY }.map(SearchStep::diagnostic).toMutableList()
        details.forEach(trace::stage)
        val tried = mutableSetOf<String>()
        val candidates = linkedMapOf<String, PlaybackCandidate>()
        val uncertain = mutableListOf<PlaybackCandidate>()
        val reviewOnly = mutableListOf<PlaybackCandidate>()
        val cached = linkedMapOf<String, CachedPlaybackReference>()
        val sources = linkedMapOf<String, DiscoveredSource>()
        val discoveryActivity = mutableSetOf<DiscoveryActivity>()
        val queued = mutableSetOf<String>()
        val inspected = mutableSetOf<TorBoxDownload>()
        val ownedTorrents = mutableMapOf<String, TorBoxDownload>()
        val existing by lazy { libraryMatches(target) }
        val torBoxPolicy = plan.torBoxPolicy().let { if (existingOnly) it.copy(retries = 0) else it }
        var fileFailure: String? = null
        var discoveredFileUnavailable = false
        var rejectedFiles = false
        var safetyFailure: ProviderFailure? = null
        fun recordFlag(failure: IOException) {
            if (failure !is ProviderFailure) return
            if (failure.problem == ProviderProblem.FLAGGED ||
                (safetyFailure == null && failure.problem == ProviderProblem.FILE && failure.message == invalidFlagMessage)) {
                safetyFailure = failure
            }
        }
        var limitedSearch = false
        var reportStep: (String) -> Unit = status

        fun remember(matches: List<PlaybackCandidate>) {
            for (candidate in matches) {
                if (candidate.match != PlayMatch.VERIFIED) {
                    uncertain += candidate
                    continue
                }
                val previous = candidates[candidate.entry.uri]
                if (previous == null || candidate.listedByTorBox || previous.entry.originalName.isBlank()) {
                    candidates[candidate.entry.uri] = candidate
                }
            }
        }
        fun collectDiscovered(method: ProviderSearchMethod, references: List<DiscoveredSource>, exactDiscovery: Boolean = false,
                              publisherFiles: Map<String, PublisherFile> = emptyMap()) {
            for (source in references) {
                val previous = sources.putIfAbsent(source.hash, source)
                if (previous?.cached != true && source.cached == true) sources[source.hash] = source
                if (source.cached != true) continue
                val publisher = publisherFiles[source.hash]
                val precise = TitleIdentity.parse(source.title)?.let(target.match::playMatch) != null
                if (exactDiscovery && !precise) continue
                // A season pack's label does not tell us the resolution of its requested episode.
                // An exact release label is an ordering hint. Only the returned file is eligible for Play.
                val hint = when {
                    publisher != null -> resolutionTag(publisher.name)
                    precise && source.listing?.isPack != true -> resolutionTag(source.title) ?: resolutionTag(source.resolution)
                    else -> null
                }
                val candidate = CachedPlaybackReference(source, method, publisher, hint)
                if (cached[source.hash] == null || publisher != null) cached[source.hash] = candidate
            }
        }

        fun resolveReference(reference: CachedPlaybackReference) {
            val source = reference.source
            queued += source.hash
            val label = reference.method.label
            details += "$label · TorBox cache confirmed during this lookup. Testing the exact file."
            source.listing?.let {
                val seeders = it.seeders?.toString() ?: "unknown"
                val updated = it.updatedEpochSeconds?.let(java.time.Instant::ofEpochSecond)?.toString() ?: "unknown"
                details += "Orion listing · $seeders reported seeders · peers unknown · update time $updated"
            }
            try {
                val owned = ownedTorrents[source.hash]
                val download = owned ?: run {
                    reportStep("Sending the cached reference to TorBox…")
                    val id = providers.addToTorBox(source, cachedOnly = true, policy = torBoxPolicy)
                        ?: throw ProviderFailure("TorBox did not confirm the cached release. Check your TorBox library before retrying.")
                    TorBoxDownload(TorBoxGroup.TORRENTS, id)
                }
                reportStep("Waiting for TorBox file availability…")
                val files = if (owned == null) {
                    awaitTorBoxFiles(download, torBoxPolicy, deadlineAfter(20_000), newlySubmitted = true)
                } else {
                    val result = providers.fileStatus(download, torBoxPolicy, deadlineAfter(20_000))
                    (result as? TorBoxFileStatus.Ready)?.files.orEmpty()
                }
                reportStep("Verifying the matching TorBox file…")
                val publisher = reference.publisherFile
                val matched = if (publisher == null) torBoxMatches(target, files) else {
                    val file = files.singleOrNull { it.name == publisher.name && it.bytes == publisher.bytes }
                    trace.stage("Blender metainfo file match · ${if (file == null) "none" else "verified"}")
                    listOfNotNull(file?.let {
                        val entry = it.toMediaEntry(target)
                        PlaybackCandidate(entry, PlayMatch.VERIFIED, downloads.savedUri(entry.id) != null, listedByTorBox = true)
                    })
                }
                remember(matched)
                if (files.isNotEmpty() && matched.isEmpty()) {
                    rejectedFiles = true
                    details += "$label · no matching file for this title or episode"
                } else if (matched.isEmpty()) {
                    discoveredFileUnavailable = true
                    notices += "TorBox did not confirm a matching playable file for this cached release."
                    details += "$label · cache hit did not verify a matching ready file"
                }
            } catch (failure: IOException) {
                scope.check()
                recordFlag(failure)
                if ((failure as? ProviderFailure)?.problem == ProviderProblem.FILE) discoveredFileUnavailable = true
                notices += (failure as? ProviderFailure)?.message ?: "A cached TorBox release could not be opened."
                details += "$label · exact file check incomplete"
            }
        }

        fun rememberAccountFiles(files: List<TorBoxFile>) {
            val matches = torBoxMatches(target, files)
            scope.discovery?.accountFiles(files.size, matches.count { it.match == PlayMatch.VERIFIED },
                matches.count { it.match == PlayMatch.POSSIBLE })
            if (target.episode != null && files.isNotEmpty() && matches.isEmpty()) rejectedFiles = true
            scope.discovery?.accountRejections(target.match, files)
            remember(matches)
        }

        fun searchAccountApi() {
            val deadline = deadlineAfter(torBoxPolicy.scanMs.toLong())
            val pending = linkedSetOf<TorBoxDownload>()
            var remainingChecks = 12
            var unverifiedHits = false
            for (page in 0..2) {
                reportStep("Waiting for the TorBox API response…")
                val response = providers.searchDownloads(target.match, page, torBoxPolicy, deadline)
                response.hits.forEach { hit -> hit.torrentHash?.let { ownedTorrents.putIfAbsent(it, hit.download) } }
                val counts = "TorBox account search page ${page + 1} · ${boundedCount(response.hits.size)} entries · " +
                    "${boundedCount(response.hits.count { it.mayMatch })} possible matches"
                trace.stage(counts)
                details += counts
                scope.discovery?.accountPage(page, response.hits.count { it.mayMatch })
                if (existingOnly && FireTvMemberReview.ambiguous(response)) {
                    notices += "Could not isolate a single existing account item."
                    return
                }
                if (response.incomplete) notices += "TorBox returned some account entries in an unsupported format."
                for ((download, _, mayMatch) in response.hits) {
                    if (!mayMatch || download in inspected) continue
                    if (remainingChecks == 0) {
                        unverifiedHits = true
                        break
                    }
                    inspected += download
                    remainingChecks--
                    reportStep("Checking file availability in your TorBox account…")
                    val result = try {
                        providers.fileStatus(download, torBoxPolicy, deadline, target = target.match)
                    } catch (failure: ProviderFailure) {
                        scope.check()
                        recordFlag(failure)
                        notices += failure.message.orEmpty()
                        continue
                    }
                    when (result) {
                        is TorBoxFileStatus.Ready -> rememberAccountFiles(result.files)
                        TorBoxFileStatus.Pending -> {
                            details += "TorBox file check · Pending"
                            pending += download
                        }
                        TorBoxFileStatus.Unavailable -> details += "TorBox file check · No ready playable file"
                    }
                }
                if (!response.hasMore) break
                if (page == 2) notices += "TorBox account search reached the page limit. Additional results may be unchecked."
            }
            if (unverifiedHits) notices += "TorBox returned more possible matches than Orbit could verify for this search."
            if (existingOnly && pending.isNotEmpty()) {
                notices += "The existing account item is still pending."
                return
            }
            if (pending.isEmpty()) return
            reportStep("Waiting for TorBox file availability…")
            val preparationDeadline = minOf(deadline, deadlineAfter(20_000))
            val before = candidates.size
            awaitTorBoxFiles<Unit>(pending, torBoxPolicy, preparationDeadline, target = target.match, onFailure = {
                recordFlag(it)
                notices += it.message.orEmpty()
            }) {
                rememberAccountFiles(it)
                null // Collect every ready file within this stage's existing deadline.
            }
            if (candidates.size == before) notices += "TorBox did not confirm that a matching account file was ready."
        }

        for ((index, method) in methods.withIndex()) {
            scope.check()
            val began = android.os.SystemClock.elapsedRealtime()
            val heading = "Searching ${method.label} · Method ${index + 1} of ${methods.size}"
            reportStep = { detail -> status("$heading\n$detail") }
            trace.stage("${method.name} search started · ${index + 1}/${methods.size}")
            val previousNotices = notices.size
            val previousCandidates = candidates.size
            try {
                when (method) {
                    ProviderSearchMethod.TORBOX -> {
                        val saved = existing.filter { TorBoxRef.parse(it.entry.uri) != null }
                        remember(saved)
                        if (existingOnly) {
                            details += "Saved TorBox entries only · full library scan skipped"
                        } else {
                            reportStep("Waiting for the TorBox account response…")
                            val (files, warnings) = providers.playbackFiles(target.match, fresh = true, includePossible = true,
                                policy = torBoxPolicy)
                            notices += warnings
                            files.forEach { inspected += TorBoxDownload(it.ref.group, it.ref.download) }
                            reportStep("Verifying matching files…")
                            val matches = torBoxMatches(target, files)
                            details += "TorBox Library · ${boundedCount(matches.count { it.match == PlayMatch.VERIFIED })} verified files · " +
                                "${boundedCount(matches.count { it.match == PlayMatch.POSSIBLE })} need confirmation"
                            remember(matches)
                        }
                    }
                    ProviderSearchMethod.TORBOX_API -> searchAccountApi()
                    ProviderSearchMethod.TORZNAB -> {
                        val searched = mutableSetOf<String>()
                        fun verifyDiscovery(
                            label: String,
                            step: String,
                            activity: DiscoveryActivity,
                            search: () -> List<DiscoveredSource>,
                        ) {
                            reportStep(step)
                            val stepStart = android.os.SystemClock.elapsedRealtime()
                            val found = try {
                                search()
                            } catch (failure: ProviderFailure) {
                                scope.check()
                                notices += failure.message.orEmpty()
                                val detail = "$label · ${failure.problem.searchStatus()}"
                                details += detail
                                trace.stage(detail)
                                return
                            }
                            scope.check()
                            discoveryActivity += activity
                            val result = "$label completed · ${found.size} matching references"
                            details += result
                            trace.stage("$result · ${android.os.SystemClock.elapsedRealtime() - stepStart} ms")
                            val references = found.filter { searched.add(it.hash) }
                            if (references.isEmpty()) return
                            reportStep("Checking the TorBox cache for discovered references…")
                            val verified = providers.withTorBoxCacheStatus(references, torBoxPolicy)
                            details += "$label · ${verified.count { it.cached == true }} confirmed in the TorBox cache"
                            collectDiscovered(method, verified, exactDiscovery = true)
                        }
                        fun refreshFeed(search: () -> List<DiscoveredSource>) {
                            val feed = LocalDiscoverySource.FEED
                            if (!providers.credentials.hasLocalDiscovery(feed)) {
                                details += "RSS feed refresh skipped · Configuration required"
                                return
                            }
                            if (!providers.localDiscovery.refreshDue()) {
                                details += if (providers.localDiscovery.autoRefresh) "RSS feed refresh skipped · Catalogue is current"
                                    else "RSS feed refresh skipped · Automatic refresh disabled"
                                return
                            }
                            reportStep("Refreshing the authorized RSS feed…")
                            val previous = providers.localDiscovery.lastSuccess(feed)
                            val updated = try {
                                providers.localDiscovery.refreshFeed(manual = false)
                            } catch (failure: ProviderFailure) {
                                scope.check()
                                notices += failure.message.orEmpty()
                                details += "RSS feed refresh · ${failure.problem.searchStatus()}"
                                return
                            }
                            if (!updated) {
                                details += if (providers.localDiscovery.lastSuccess(feed) != previous)
                                    "RSS feed refresh completed · Catalogue unchanged"
                                else "RSS feed refresh deferred · Request limit or another refresh in progress"
                                return
                            }
                            verifyDiscovery("Updated RSS catalogue", "Searching the updated RSS catalogue…",
                                DiscoveryActivity.SAVED_CATALOGUE_SEARCHED, search)
                        }
                        val selected = checkNotNull(torznab)
                        if (selected == OptionalDiscovery.SUBSCRIBED_RSS) {
                            val snapshot = { providers.torznabReferences(target.match, selected) }
                            if (providers.localTorznab.hasFeed()) {
                                verifyDiscovery("Subscribed RSS catalogue", "Searching the saved RSS catalogue…",
                                    DiscoveryActivity.SAVED_CATALOGUE_SEARCHED, snapshot)
                            }
                            refreshFeed(snapshot)
                        } else if (selected == OptionalDiscovery.LOCAL_TORZNAB) {
                            val snapshots = {
                                providers.torznabReferences(target.match, OptionalDiscovery.LOCAL_TORZNAB)
                            }
                            if (providers.localTorznab.configured()) {
                                verifyDiscovery("On-device catalogues", "Searching on-device catalogues…",
                                    DiscoveryActivity.SAVED_CATALOGUE_SEARCHED, snapshots)
                            } else {
                                details += "On-device catalogues skipped · No imported or refreshed catalogue"
                            }
                            refreshFeed(snapshots)
                            if (providers.credentials.hasLocalDiscovery(LocalDiscoverySource.LIVE)) {
                                verifyDiscovery("Live Torznab query", "Querying the authorized Torznab source…",
                                    DiscoveryActivity.QUERY_COMPLETED) {
                                    providers.localLiveReferences(target.match)
                                }
                            } else {
                                details += "Live Torznab query skipped · Configuration required"
                            }
                        } else {
                            val imported = selected == OptionalDiscovery.IMPORTED_CATALOGUE
                            val detail = if (imported) "Searching imported catalogue entries…"
                                else "Checking the configured Torznab connection…"
                            val activity = if (imported) DiscoveryActivity.SAVED_CATALOGUE_SEARCHED
                                else DiscoveryActivity.QUERY_COMPLETED
                            verifyDiscovery(selected.label, detail, activity) {
                                providers.torznabReferences(target.match, selected)
                            }
                        }
                    }
                    ProviderSearchMethod.LOCAL -> {
                        reportStep("Checking files available on this device…")
                        val local = existing.filter { it.onDevice || TorBoxRef.parse(it.entry.uri) == null }
                        // Saved HTTPS entries require an explicit choice.
                        remember(local.filter { it.onDevice })
                        reviewOnly += local.filterNot { it.onDevice }
                    }
                    ProviderSearchMethod.ORION -> {
                        reportStep("Waiting for the Orion response…")
                        val results = providers.orionSources(target.match)
                        FireTvReview.orion(results.sources.size)
                        notices += results.warnings
                        details += results.searchDetails
                        if (results.searchIncomplete) limitedSearch = true
                        if (results.searchDetails.isNotEmpty() || results.warnings.isEmpty()) {
                            discoveryActivity += DiscoveryActivity.QUERY_COMPLETED
                            details += "Orion · ${results.sources.size} matching references after identity checks"
                        }
                        collectDiscovered(method, results.sources)
                    }
                    ProviderSearchMethod.AVAILABILITY -> {
                        reportStep("Waiting for the configured service…")
                        val results = providers.optionalSources(target.match, OptionalDiscovery.AVAILABILITY)
                        notices += results.warnings
                        if (results.warnings.isEmpty() || results.sources.isNotEmpty()) {
                            discoveryActivity += DiscoveryActivity.QUERY_COMPLETED
                            details += "Availability service completed · ${results.sources.size} matching references"
                        }
                        collectDiscovered(method, results.sources)
                    }
                    ProviderSearchMethod.BLENDER -> {
                        reportStep("Checking Blender Studio’s public catalogue…")
                        val publisher = providers.blenderReferences(target.match)
                        discoveryActivity += if (publisher.status == "outside_catalogue") DiscoveryActivity.OUTSIDE_CATALOGUE
                            else DiscoveryActivity.QUERY_COMPLETED
                        val result = when (publisher.status) {
                            "outside_catalogue" -> "Blender Open Movies does not cover this film and year."
                            "not_listed" -> "The publisher catalogue did not return this film."
                            "ambiguous" -> "The publisher catalogue returned multiple matching uploads."
                            "no_files" -> "The publisher listed the film without usable torrent references."
                            else -> "Blender Open Movies · ${publisher.references.size} verified publisher references"
                        }
                        details += result
                        trace.stage(result)
                        if (publisher.references.isNotEmpty()) {
                            reportStep("Checking the TorBox cache for Blender’s references…")
                            val verified = providers.withTorBoxCacheStatus(publisher.references.map(PublisherReference::source),
                                torBoxPolicy)
                            val cacheResult = "Blender Open Movies · ${verified.count { it.cached == true }} cached references"
                            details += cacheResult
                            trace.stage(cacheResult)
                            val files = publisher.references.associate { it.source.hash to it.file }
                            collectDiscovered(method, verified, publisherFiles = files)
                        }
                    }
                }
            } catch (failure: ProviderFailure) {
                recordFlag(failure)
                trace.stage("${method.name} failed · ${failure.problem.name}")
                scope.check()
                val reason = if (failure.problem == ProviderProblem.FLAGGED || failure.message == invalidFlagMessage) failure.message else failure.problem.searchStatus()
                details += "${method.label} · $reason"
                notices += failure.message.orEmpty()
            }
            scope.check()
            val duration = android.os.SystemClock.elapsedRealtime() - began
            val incomplete = notices.size > previousNotices
            val found = candidates.size - previousCandidates
            FireTvReview.stage(method, duration, found, incomplete)
            val reason = if (incomplete) "incomplete or failed responses" else "$found additional matching files"
            trace.stage("${method.name} finished in ${duration} ms · $reason")
            details += "${method.label} lookup and verification · $duration ms"
            if (!method.externalDiscovery || incomplete) {
                details += "${method.label} ${when {
                    incomplete -> "incomplete"
                    found > 0 -> "completed · Matching files retained"
                    else -> "completed · No matching playable file"
                }}"
            }
        }
        reportStep = status
        val referenceBudget = mutableMapOf<ProviderSearchMethod, Int>()
        val fileLimit = 8
        val referenceLimit = 2
        val blockAdditions = FireTvReview.additionsBlocked()
        fun remainingReferences() = cached.values.filter {
            it.source.hash !in queued && quality.permits(it.height) &&
                FireTvMemberReview.allowReference(blockAdditions, it.source.hash in ownedTorrents)
        }
        while (tried.size < fileLimit) {
            scope.check()
            val known = rank(candidates.values.filter { it.entry.uri !in tried && quality.permits(height(it)) }).firstOrNull()
            val pending = remainingReferences().filter { (referenceBudget[it.method] ?: 0) < referenceLimit }
                .maxByOrNull { it.height ?: 0 }
            if (pending != null && (known == null || (pending.height ?: 0) > (height(known) ?: 0))) {
                referenceBudget.merge(pending.method, 1, Int::plus)
                resolveReference(pending)
                continue
            }
            if (known == null && candidates.isEmpty() && uncertain.isNotEmpty()) {
                val options = scopedFiles(target, uncertain, knownYears(target),
                    complete = notices.isEmpty() && !limitedSearch && remainingReferences().isEmpty())
                if (options.any { it.match == PlayMatch.POSSIBLE }) {
                    return PlaybackLookupResult(null, rank(options), notices.distinct(),
                        emptyMessage = "Check the title and year before playing.", searchDetails = details.distinct(),
                        outcome = SourceLookupOutcome.CHOOSE_FILE)
                }
                remember(options)
                continue
            }
            if (known == null) break
            if (BuildConfig.FIRE_TV && target.episode != null && target.season != null) {
                // Keep the initial provider and quality policy. The player owns attempts from
                // here, including an error in the initial HTTPS probe before mpv exists.
                val ranked = rank(candidates.values.filter { quality.permits(height(it)) })
                val saved = library.continueWatching(ranked.map { it.entry }).firstOrNull()
                val selected = ranked.firstOrNull { it.entry == saved } ?: known
                val manual = cached.values.filter { it.source.hash !in queued && it.publisherFile == null }
                    .sortedByDescending { it.height ?: 0 }.take(20).map {
                        PlaybackSourceOption("magnet:?xt=urn:btih:${it.source.hash}", it.source.title,
                            it.resolutionHint, cachedReference = true)
                    }
                return PlaybackLookupResult(episodeRequest(target, selected, ranked, manual, resume = true),
                    searchDetails = details.distinct())
            }
            tried += known.entry.uri
            try {
                val file = open(target, known, reportStep)
                scope.check()
                val resolution = resolutionTag(known.entry.originalName)
                val selection = resolution?.let { "Selected $it from the matched file name" } ?: "Selected file · resolution unknown before playback"
                details += selection
                if (remainingReferences().any { (it.height ?: 0) > (height(known) ?: 0) }) {
                    details += "The cached-reference check limit left higher reported resolutions unverified."
                }
                if (known.onDevice) details += "Device file opened · audio and actual output measured by the player"
                else details += torBoxSelectionDetail
                trace.stage(selection)
                val alternatives = rank(candidates.values.filter { it.entry.uri !in tried }).map {
                    PlaybackSourceOption(it.entry.uri, it.entry.originalName, resolutionTag(it.entry.originalName))
                } + cached.values.filter { it.source.hash !in queued && it.publisherFile == null }
                    .sortedByDescending { it.height ?: 0 }.map {
                    PlaybackSourceOption("magnet:?xt=urn:btih:${it.source.hash}", it.source.title,
                        it.resolutionHint,
                        cachedReference = true)
                }
                return PlaybackLookupResult(file.copy(alternatives = alternatives.take(20)), searchDetails = details.distinct())
            } catch (failure: IOException) {
                scope.check()
                recordFlag(failure)
                trace.stage("Candidate failed during file or link validation")
                val message = (failure as? ProviderFailure)?.message ?: "A matching file could not be read."
                fileFailure = "Couldn’t prepare playback. $message"
                notices += message
            } catch (_: SecurityException) {
                scope.check()
                fileFailure = "Couldn’t prepare playback. Orbit no longer has access to a matching file."
            }
        }
        if ((tried.size >= fileLimit && candidates.values.any { it.entry.uri !in tried && quality.permits(height(it)) }) ||
            remainingReferences().isNotEmpty()) {
            details += "Some matching candidates remained after the file or cache verification limit."
            limitedSearch = true
        }
        trace.stage("Lookup finished without opening a player")
        val referencesFound = if (sources.isNotEmpty()) "Matching discovery references found. " else ""
        val (outcome, detail) = when {
            safetyFailure?.problem == ProviderProblem.FLAGGED -> SourceLookupOutcome.FLAGGED to flaggedMessage
            safetyFailure != null -> SourceLookupOutcome.FILE_UNCONFIRMED to invalidFlagMessage
            fileFailure != null -> SourceLookupOutcome.FILE_UNCONFIRMED to checkNotNull(fileFailure)
            discoveredFileUnavailable -> SourceLookupOutcome.FILE_UNCONFIRMED to
                "TorBox did not confirm a matching playable file. See provider details."
            notices.isNotEmpty() || limitedSearch -> SourceLookupOutcome.INCOMPLETE to
                "Search incomplete. See provider details for the checks Orbit could not finish."
            quality.maximum != null && candidates.values.any { !quality.permits(height(it)) } ->
                SourceLookupOutcome.NO_MATCH to "No matching file has a verified resolution within your selected maximum."
            rejectedFiles ->
                SourceLookupOutcome.NO_MATCH to if (target.episode != null)
                    "Ready files were found, but none matched this episode. See provider details."
                else "No matching file was verified for this title or episode."
            existingOnly -> SourceLookupOutcome.NO_MATCH to "No existing video was verified for this episode."
            sources.isEmpty() -> {
                val configured = providers.hasDiscoveryConfiguration()
                val needsConnection = discoveryActivity.isEmpty() && !configured
                val outcome = if (needsConnection) SourceLookupOutcome.CONNECTIONS_REQUIRED else SourceLookupOutcome.NO_MATCH
                outcome to discoveryMissMessage(methods, externalSteps, configured, discoveryActivity)
            }
            sources.values.all { it.cached == false } ->
                SourceLookupOutcome.NO_MATCH to "No matching file is available in the TorBox cache."
            else -> SourceLookupOutcome.NO_MATCH to "No matching ready file was found in the enabled search methods."
        }
        return PlaybackLookupResult(null, rank((candidates.values + reviewOnly).distinctBy { it.entry.uri }), notices.distinct(),
            sources.values.filterNot { it.hash in queued }, emptyMessage = if (safetyFailure != null) detail else referencesFound + detail,
            showConnections = safetyFailure == null && sources.isEmpty() && DiscoveryActivity.QUERY_COMPLETED !in discoveryActivity,
            searchDetails = details.distinct(), outcome = outcome)
    }

    private fun awaitTorBoxFiles(download: TorBoxDownload, policy: TorBoxSearchPolicy, deadline: Long,
                                 newlySubmitted: Boolean) =
        awaitTorBoxFiles(setOf(download), policy, deadline, newlySubmitted, onReady = { it }).orEmpty()

    private fun <T> awaitTorBoxFiles(downloads: Set<TorBoxDownload>, policy: TorBoxSearchPolicy, deadline: Long,
                                     newlySubmitted: Boolean = false, target: TitleIdentity? = null,
                                     onFailure: (ProviderFailure) -> Unit = { throw it },
                                     onReady: (List<TorBoxFile>) -> T?): T? {
        val pending = downloads.toMutableSet()
        var attempt = 0
        var delay = if (newlySubmitted) 0L else 1_500L
        while (pending.isNotEmpty()) {
            if (TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()) <= delay) break
            if (delay > 0) Thread.sleep(delay)
            scope.check()
            attempt++
            val poll = pending.iterator()
            val ready = mutableListOf<TorBoxFile>()
            while (poll.hasNext() && System.nanoTime() < deadline) {
                val result = try {
                    providers.fileStatus(poll.next(), policy, deadline, newlySubmitted, target)
                } catch (failure: ProviderFailure) {
                    scope.check()
                    onFailure(failure)
                    TorBoxFileStatus.Unavailable
                }
                if (result != TorBoxFileStatus.Pending) poll.remove()
                if (result is TorBoxFileStatus.Ready) ready += result.files
            }
            scope.playbackTrace?.stage("TorBox file list attempt $attempt · ${ready.size} ready, ${pending.size} pending")
            if (ready.isNotEmpty()) onReady(ready)?.let { return it }
            delay = (delay + 1_500).coerceAtMost(4_000L)
        }
        return null
    }

    private fun deadlineAfter(milliseconds: Long) = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(milliseconds)

    private fun torBoxMatches(target: VideoIdentity, files: List<TorBoxFile>) = files.mapNotNull { file ->
        val match = file.identity?.let(target.match::playMatch) ?: return@mapNotNull null
        val entry = file.toMediaEntry(target)
        PlaybackCandidate(entry, match, downloads.savedUri(entry.id) != null, listedByTorBox = true, bytes = file.bytes)
    }

    /** Direct details and Saved sources do not perform another account or catalogue search. */
    fun openSaved(entry: MediaEntry): OpenedVideo {
        val target = entry.playbackIdentity()
        if (!BuildConfig.FIRE_TV || target?.episode == null || target.season == null)
            return OpenedVideo(entry, resolveVideo(context, entry, scope))
        val saved = libraryMatches(target)
        val first = saved.firstOrNull { it.entry.uri == entry.uri }
            ?: PlaybackCandidate(entry, PlayMatch.VERIFIED, false)
        return episodeRequest(target, first, saved, resume = true)
    }

    fun selected(target: VideoIdentity, first: PlaybackCandidate, ranked: List<PlaybackCandidate>): OpenedVideo =
        if (BuildConfig.FIRE_TV && target.season != null && target.episode != null)
            episodeRequest(target, first, ranked)
        else open(target, first)

    private fun episodeRequest(target: VideoIdentity, first: PlaybackCandidate, ranked: List<PlaybackCandidate>,
                               manual: List<PlaybackSourceOption> = emptyList(), resume: Boolean = false): OpenedVideo {
        val entry = first.entry.copy(title = target.match.display, videoIdentity = target,
            seriesKey = target.watchKey ?: first.entry.seriesKey)
        val checkpoint = library.resumeHandoff(first.entry)
        val files = (listOf(first) + ranked).distinctBy { it.entry.uri }.map { it.episodeFile() }
        val previous = if (resume && checkpoint != null) library.lastPlayingFile(first.entry) else null
        // The pointer is an opaque key. It cannot introduce a new file or promote a possible match.
        val remembered = previous?.let { key -> files.firstOrNull { it.verified && mediaKey(it.locator) == key } }
        val ordered = if (remembered != null) listOf(remembered) + (files - remembered) else files
        val movie = Movie(title = entry.title, resumeSource = entry.uri, identity = target,
            sourceKey = ordered.first().locator, releaseName = ordered.first().name, sourceOptions = manual,
            episodeFiles = ordered, handoff = checkpoint)
        return OpenedVideo(entry, "", episodeRequest = movie)
    }

    fun open(target: VideoIdentity, candidate: PlaybackCandidate, status: (String) -> Unit = {}): OpenedVideo {
        val entry = candidate.entry.copy(title = target.match.display, videoIdentity = target,
            seriesKey = target.watchKey ?: candidate.entry.seriesKey)
        return OpenedVideo(entry, resolveVideo(context, entry, scope, status))
    }

    private fun libraryMatches(target: VideoIdentity): List<PlaybackCandidate> =
        library.entries().asSequence().filterNot(MediaEntry::music).mapNotNull { entry ->
            val match = target.playMatch(entry.playbackIdentity() ?: return@mapNotNull null) ?: return@mapNotNull null
            val onDevice = Uri.parse(entry.uri).scheme in setOf("content", "android.resource") ||
                downloads.savedUri(entry.id) != null
            PlaybackCandidate(entry, match, onDevice)
        }.toList().let(::rank)

    private fun rank(entries: List<PlaybackCandidate>): List<PlaybackCandidate> {
        val preferred = library.preferences.getString("provider-quality", "").orEmpty()
        return entries.sortedWith(compareBy<PlaybackCandidate> { it.match }
            .thenByDescending { height(it) ?: 0 }
            .thenByDescending { it.onDevice }
            .thenByDescending { preferred.isNotEmpty() && resolutionTag(it.entry.originalName) == preferred })
    }
    private fun height(candidate: PlaybackCandidate) = sourceHeight(resolutionTag(candidate.entry.originalName))
}

internal fun VideoIdentity.playMatch(other: VideoIdentity): PlayMatch? {
    if ((season == null) != (episode == null) || season != other.season || episode != other.episode) return null
    if (year != null && other.year != null && year != other.year) return null
    if (imdb != null && other.imdb != null && !imdb.equals(other.imdb, true)) return null
    if (tmdb != null && other.tmdb != null) {
        if (tmdb != other.tmdb) return null
        // Retain linked, dated catalogue aliases. An undated file still needs an exact title.
        if ((year == null || other.year == null) && match.playMatch(other.match) == null) return null
        return PlayMatch.VERIFIED
    }
    return match.playMatch(other.match)
}


internal const val torBoxSelectionDetail = "TorBox file matched and byte range accepted · delivery speed and audio unmeasured by lookup"
