package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import android.os.SystemClock
import kotlin.math.abs

internal class PlaybackMarkers(
    private val activity: PlaybackActivity,
    private val context: PlaybackExtrasContext,
) {
    data class Marker(val kind: String, val start: Long, val end: Long, val automatic: Boolean,
                      val source: String, val confidence: Double?)

    private val extras = PlaybackExtras(activity)
    private val settings = OrbitLibrary(activity).preferences
    private var scope: RequestScope? = null
    private var runtime = 0L
    private var furthest = 0L
    private var markers = emptyList<Marker>()
    private var credits: Long? = null
    fun creditsStart(): Long? = credits

    private var dispatched: Marker? = null
    private var automaticUsed = false
    private var remoteChecked = false
    private var checkedSeekable = false
    var diagnostics = emptyList<String>()
        private set

    fun update(player: PlaybackVideoFragment, controlsOpen: Boolean): Marker? {
        if (!player.playbackPrepared || !player.markerChaptersReady ||
            player.playbackDuration <= 0 || player.playbackError != null) return null
        val position = player.playbackPosition
        furthest = maxOf(furthest, position)
        if (abs(player.playbackDuration - runtime) > 1000L || player.markerSeekable != checkedSeekable) load(player)
        val marker = active(player)
        if (dispatched != null && dispatched != marker) dispatched = null
        if (controlsOpen || marker == dispatched || player.markerSeekInProgress) return null
        if (marker?.kind == "intro" && marker.automatic && !automaticUsed && furthest < marker.end &&
            player.playbackRunning && settings.getBoolean("player-auto-skip-intros", false)) {
            skip(player, marker)
            return null
        }
        return marker
    }

    fun active(player: PlaybackVideoFragment): Marker? {
        if (!player.playbackPrepared || !player.markerSeekable || player.playbackError != null ||
            abs(player.playbackDuration - runtime) > 1000L) return null
        return markers.firstOrNull { player.playbackPosition in it.start until it.end && it.end <= player.playbackDuration - 1000L }
    }

    fun skip(player: PlaybackVideoFragment, marker: Marker) {
        if (player.markerSeekInProgress || dispatched == marker || active(player) != marker) return
        if (marker.kind == "intro") automaticUsed = true
        dispatched = marker
        player.seekPlayback(marker.end)
    }

    private fun load(player: PlaybackVideoFragment) {
        scope?.cancel()
        scope = null
        markers = emptyList()
        credits = null
        diagnostics = emptyList()
        runtime = player.playbackDuration
        checkedSeekable = player.markerSeekable
        if (!player.markerSeekable) return
        val chapters = player.markerChapters()
        val remote = !remoteChecked && context.canLookUpEpisode && SystemClock.elapsedRealtime() >= retryAt &&
            settings.getBoolean("player-episode-markers", true)
        if (chapters.length() == 0 && (!remote || !context.canLookUpEpisode)) return
        val run = RequestScope()
        scope = run
        remoteChecked = remoteChecked || remote
        val request = JSONObject().put("operation", "markers").put("context", context.json(runtime, seekable = true))
            .put("chapters", chapters)
        if (activity.tvPlayerLayout) request.put("upNext", true)
        fun accept(reply: JSONObject?, finished: Boolean) {
            activity.runOnUiThread {
                if (scope !== run || activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (finished) scope = null
                if (reply == null || reply.optString("status") != "ready") return@runOnUiThread
                val codes = reply.optJSONArray("diagnostics") ?: JSONArray()
                diagnostics = (0 until codes.length()).map { codes.optString(it) }
                val rows = reply?.optJSONArray("markers") ?: JSONArray()
                credits = null
                markers = (0 until rows.length()).mapNotNull { i ->
                    val row = rows.optJSONObject(i) ?: return@mapNotNull null
                    val kind = row.optString("kind")
                    val start = row.optLong("start", -1)
                    val end = row.optLong("end", -1)
                    // Only retain the start for Up Next. Never expose EOF as a seek target.
                    if (activity.tvPlayerLayout && kind == "credits" && start >= runtime * .60 &&
                        end <= runtime && end - start in 2_000L..240_000L) credits = start
                    if (kind in setOf("intro", "credits") && start >= 0 && end > start && end <= runtime - 1000L)
                        Marker(kind, start, end, row.optBoolean("automatic"), row.optString("source"),
                            row.optDouble("confidence").takeIf { it.isFinite() }) else null
                }
            }
        }
        PlaybackExtras.worker.execute {
            fun query(online: Boolean) = runCatching { extras.run(run, request.put("remote", online)) }.getOrNull()
            val local = if (chapters.length() > 0) query(false) else null
            val needsRemote = remote && (local?.optJSONArray("markers")?.length() ?: 0) < 2
            accept(local, finished = !needsRemote)
            if (needsRemote) {
                val response = query(true)
                val backoff = response?.optLong("retryAfter", -1L) ?: -1L
                if (backoff > 0) retryAt = SystemClock.elapsedRealtime() + backoff.coerceAtMost(86_400L) * 1000L
                accept(response, finished = true)
            }
        }
    }

    fun close() { scope?.cancel(); scope = null }

    companion object {
        @Volatile private var retryAt = 0L
    }
}
