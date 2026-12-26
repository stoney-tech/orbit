package com.example.orbittv

import android.content.Intent
import android.os.SystemClock
import android.util.Log

/** Private, opt-in, process-local observation. Never supplies a title, source or playback action. */
internal object FireTvReview {
    @Volatile private var ownedReview = false
    @Volatile private var readOnlyDiscovery = false
    private var series: String? = null
    private var until = 0L
    private var season = 0
    private var episode = 0
    private var otherSeason = 0
    private var otherEpisode = 0
    private fun enabled() = BuildConfig.PILOT_REVIEW && BuildConfig.FIRE_TV &&
        series != null && SystemClock.elapsedRealtime() < until
    private fun emit(value: String) {
        if (enabled()) Log.i("OrbitH108", "tMs=${SystemClock.elapsedRealtime()} $value")
    }

    fun arm(intent: Intent) {
        val id = intent.getStringExtra("reviewImdb")?.takeIf(imdbPattern::matches) ?: return
        season = intent.getIntExtra("reviewSeason", 0)
        episode = intent.getIntExtra("reviewEpisode", 0)
        otherSeason = intent.getIntExtra("controlSeason", 0)
        otherEpisode = intent.getIntExtra("controlEpisode", 0)
        series = id
        until = SystemClock.elapsedRealtime() + 600_000
        ownedReview = BuildConfig.MEMBER_REVIEW && intent.getBooleanExtra("reviewExistingOnly", false) &&
            season > 0 && episode > 0
        readOnlyDiscovery = BuildConfig.MEMBER_REVIEW && BuildConfig.FIRE_TV &&
            intent.getBooleanExtra("reviewNoAdditions", false) && season > 0 && episode > 0
        emit(if (ownedReview) "armed existingOnly=true" else "armed")
        if (readOnlyDiscovery) emit("detail Account additions blocked for this review")
    }

    private fun expected(id: VideoIdentity?) = enabled() && id != null && id.imdb == series &&
        id.season == season && id.episode == episode

    // Keep the no-write boundary for a late reply even after the observer stops logging.
    fun additionsBlocked() = readOnlyDiscovery

    fun existingOnly(id: VideoIdentity): Boolean {
        if (!ownedReview || !enabled()) return false
        if (!expected(id)) throw ProviderFailure("This check is limited to the selected episode.")
        return true
    }

    fun members(target: TitleIdentity, item: org.json.JSONObject, files: List<TorBoxFile>) {
        if (!ownedReview || !enabled() || target.imdb != series ||
            target.season != season || target.episode != episode) return
        FireTvMemberReview.summaries(target, item, files).forEach(::emit)
    }

    fun snapshot(library: OrbitLibrary) {
        if (!enabled()) return
        val rows = library.entries().filter { it.playbackIdentity()?.imdb == series }
        val others = rows.filterNot { expected(it.playbackIdentity()) }
        val control = others.filter {
            val id = it.playbackIdentity()
            id?.season == otherSeason && id.episode == otherEpisode
        }
        emit("snapshot siblings=${others.size} siblingTotalMs=${others.sumOf { library.progress(it) }} " +
            "controlRows=${control.size} controlMs=${control.maxOfOrNull { library.progress(it) }} " +
            "targetMs=${(rows - others.toSet()).maxOfOrNull { library.progress(it) }}")
    }

    fun lookup(id: VideoIdentity) {
        if (enabled()) emit("lookup identity=${expected(id)} year=${id.year} season=${id.season} episode=${id.episode}")
    }
    fun stage(method: ProviderSearchMethod, elapsed: Long, added: Int, incomplete: Boolean) {
        if (enabled()) emit("stage=${method.name} elapsedMs=$elapsed added=${boundedCount(added)} incomplete=$incomplete")
    }
    fun outcome(result: PlaybackLookupResult) {
        if (enabled()) emit("outcome=${if (result.opened != null) "OPEN" else result.outcome.name} choices=${boundedCount(result.candidates.size)}")
    }
    fun orion(count: Int) { if (enabled()) emit("orionMatches=${boundedCount(count)}") }
    fun details(evidence: DiscoveryEvidence) {
        if (enabled()) evidence.details().forEach { emit("detail $it") }
    }
    fun pin(id: VideoIdentity, ordinal: Int, verified: Boolean, matches: Boolean) {
        if (expected(id)) emit("attempt=$ordinal verified=$verified freshPin=$matches")
    }
    fun player(id: VideoIdentity?, saved: Long, samePin: Boolean) = expected(id).also {
        if (it) emit("player readMs=$saved samePin=$samePin")
    }
    fun clock(at: Long, native: Long, position: Long, buffered: Long, paused: Boolean, buffering: Boolean) =
        emit("receiptMs=$at nativeMs=$native checkpointMs=$position bufferedMs=$buffered paused=$paused buffering=$buffering")
    fun seek(requested: Long, settled: Long, initial: Boolean) =
        emit("seekMs=$requested settledMs=$settled initial=$initial")
    fun saved(native: Long, position: Long, duration: Long) =
        emit("exitNativeMs=$native savedMs=$position durationMs=$duration")
}
