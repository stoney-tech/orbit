package com.example.orbittv

import android.content.Context
import android.net.Uri
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.view.GestureDetector
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import `is`.xyz.mpv.MPVLib
import `is`.xyz.mpv.MPVLib.MpvEvent
import `is`.xyz.mpv.MPVLib.MpvFormat
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.Executors

/** One in-process mpv session. Provider links stay behind Orbit's private seekable descriptors. */
class PlaybackVideoFragment : Fragment(), SurfaceHolder.Callback, MPVLib.EventObserver {
    private val main = Handler(Looper.getMainLooper())
    private val opener = Executors.newSingleThreadExecutor()
    private var surface: SurfaceView? = null
    private var descriptor: ParcelFileDescriptor? = null
    private var streamUri: Uri? = null
    private var input: String? = null
    private var nativeReady = false
    private var attached = false
    private var submitted = false
    private var loadGeneration = 0
    private var paused = true
    private var wantsPlayback = true
    private var ended = false
    private var seeking = false
    private var waitingForInitialSeek = false
    private var resumePosition = 0L
    private var episodeFileKey: String? = null
    private var pendingSeekMs = 0L
    private var recheckSeekPosition = false
    private var restoredSelection = false
    private var firstAdvancePending = false
    private val episodeProgress = AndroidEpisodeProgress()
    internal val hasTrustedTime get() = episodeProgress.hasVerifiedProgress
    internal val playbackWanted get() = wantsPlayback
    internal var episodeFailure = OpenFailure.PLAYER
        private set
    private var watching: WatchingSync? = null
    private var watchIdentity: WatchIdentity? = null
    private var watchSession: WatchPlayback? = null
    private var watchSavedAt = 0L
    private var resumeKey = ""
    private var revision = 0L
    private var lastSaved = -1L
    private var playbackTrace: PlaybackTrace? = null
    private var reportedVideo = false
    private var onlineInput = false
    private var visible = false
    private var initialCache = true
    private var lastRangeQuery = 0L
    private var rangeQueryPending = false
    private var cacheReader: MpvCacheReader? = null
    private var cachePlan: VideoBufferPlan? = null
    private var cacheNetwork: ConnectivityManager? = null
    private var videoAudio: AndroidVideoAudio? = null
    private var manualAudioTrack = false
    private var audioTrackLabels = emptyMap<Int, String>()
    private val positions get() = requireContext().getSharedPreferences("video_positions", Context.MODE_PRIVATE)
    private val settings get() = OrbitLibrary(requireContext()).preferences

    internal var playbackPrepared = false
        private set
    internal var playbackStarted = false
        private set
    internal val playbackRunning get() = playbackPrepared && !paused && !ended && playbackError == null
    internal var markerSeekable = false
        private set
    internal val markerSeekInProgress get() = seeking
    internal val videoAudioRequested get() = wantsPlayback && (!paused || !playbackPrepared) && playbackError == null
    internal var playbackBuffering = false
        private set
    internal var playbackDuration = -1L
        private set
    internal var playbackPosition = 0L
        private set
    internal var bufferedPosition = 0L
        private set
    internal var bufferedRanges: List<BufferedVideoRange>? = null
        private set
    internal var playbackError: String? = null
        private set
    private val handoff get() =
        activity?.intent?.getSerializableExtra(playbackMovieExtra, Movie::class.java)?.handoff

    internal val resolution: String?
        get() {
            if (!nativeReady || !playbackPrepared) return null
            val width = MPVLib.getPropertyInt("video-params/w") ?: return null
            val height = MPVLib.getPropertyInt("video-params/h") ?: return null
            return "${width} × $height".takeIf { width > 0 && height > 0 }
        }

    internal var speed = 1.0
        private set
    internal var volume = 100
        private set
    internal var tracks: List<Track> = emptyList()
        private set
    internal var audioDetails = VideoAudioDetails()
        private set
    internal data class Track(val id: Int, val kind: String, val label: String, val selected: Boolean,
                              val language: String?, val externalFile: String?, val audioDescription: String? = null)

    private val timeout = Runnable {
        if (!playbackPrepared || (playbackBuffering || firstAdvancePending) &&
            (episodeFileKey == null || wantsPlayback && visible && !seeking && !paused)) {
            episodeFailure = OpenFailure.TIMEOUT
            fail(if (playbackPrepared) "The video stopped receiving data." else "The video took too long to open.")
        }
    }
    private val networkWatch = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = post { refreshCachePlan() }
        override fun onLost(network: Network) = post { refreshCachePlan() }
    }
    private val seekTimeout = Runnable {
        if (seeking && nativeReady && playbackPrepared) {
            if (episodeFileKey == null) finishSeek()
            else if (waitingForInitialSeek) {
                episodeFailure = OpenFailure.TIMEOUT
                fail("The saved position could not be reached.")
            } else if (playbackBuffering || MPVLib.getPropertyBoolean("seeking") == true) {
                // The decoder is still working. Let native restart/position settle it.
                recheckSeekPosition = true
            } else finishSeek(atDeadline = true)
        }
    }
    private val saveTick = object : Runnable {
        override fun run() {
            saveBeforeExit()
            main.postDelayed(this, 10_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val movie = requireActivity().intent.getSerializableExtra(playbackMovieExtra, Movie::class.java)
        wantsPlayback = savedInstanceState?.getBoolean("playing", true) ?: (movie?.handoff?.paused != true)
        val source = movie?.videoUrl?.takeIf(String::isNotBlank)?.let(Uri::parse)
        if (source == null || (source.scheme !in setOf("content", "android.resource") &&
                !(source.scheme == "https" && !source.host.isNullOrBlank() && source.userInfo == null))) {
            fail("This video does not have a supported source.")
            return
        }
        onlineInput = source.scheme == "https" ||
            (source.authority == requireContext().packageName + ".media" && source.pathSegments.firstOrNull() == "stream")
        if (onlineInput) cachePlan = VideoBuffering(settings).plan(requireContext())
        resumeKey = mediaKey(movie.resumeSource ?: source.toString())
        episodeFileKey = movie.sourceKey?.takeIf { movie.episodeFiles.isNotEmpty() }?.let(::mediaKey)
        if (source.authority == requireContext().packageName + ".media") {
            playbackTrace = OrbitMediaProvider.playbackTrace(source)
            playbackTrace?.stage("Connecting to mpv")
        }
        revision = positions.getLong("session:$resumeKey", 0L) + 1
        positions.edit().putLong("session:$resumeKey", revision).apply()
        watchIdentity = WatchIdentity.of(movie.identity)
        if (watchIdentity != null) {
            watching = WatchingSync.get(requireContext())
            watchSession = watching?.let(::startWatch)
        }
        resumePosition = watching?.record(watchIdentity)?.resume ?: positions.getLong(resumeKey, 0L)
        lastSaved = resumePosition
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View {
        return SurfaceView(requireContext()).also { video ->
            surface = video
            video.contentDescription = "Video"
            video.setOnClickListener { host()?.toggleControls() }
            val taps = GestureDetector(requireContext(), object : GestureDetector.SimpleOnGestureListener() {
                override fun onDown(event: MotionEvent) = true
                override fun onSingleTapConfirmed(event: MotionEvent) = video.performClick()
                override fun onDoubleTap(event: MotionEvent): Boolean {
                    when {
                        event.x < video.width / 3f -> host()?.gestureSeek(-10_000)
                        event.x > video.width * 2f / 3f -> host()?.gestureSeek(10_000)
                        else -> video.performClick()
                    }
                    return true
                }
            })
            video.setOnTouchListener { _, event -> taps.onTouchEvent(event) }
            video.holder.addCallback(this)
        }
    }

    override fun onViewCreated(view: View, state: Bundle?) {
        if (playbackError != null) return
        playbackStarted = false
        val movie = requireActivity().intent.getSerializableExtra(playbackMovieExtra, Movie::class.java) ?: return
        val uri = Uri.parse(movie.videoUrl)
        streamUri = uri
        val app = requireContext().applicationContext
        val generation = ++loadGeneration
        main.postDelayed(timeout, 40_000)
        opener.execute {
            val result = runCatching {
                val certificates = File(app.cacheDir, "orbit-mpv-ca-2026-09.pem")
                if (!certificates.isFile) app.assets.open("mpv/cacert.pem").use { input ->
                    certificates.outputStream().use { output -> input.copyTo(output) }
                }
                val file = if (uri.scheme == "https") null else
                    app.contentResolver.openFileDescriptor(uri, "r") ?: throw IOException()
                val path = file?.let { "fd://${it.fd}" } ?: uri.toString()
                Triple(path, file, certificates)
            }
            main.post {
                if (generation != loadGeneration || !isAdded || surface == null || playbackError != null) {
                    result.getOrNull()?.second?.close()
                    return@post
                }
                result.onSuccess { (path, file, certificates) ->
                    input = path
                    descriptor = file
                    initialize(certificates)
                }.onFailure { fail("Orbit could not open this video. Check that the file is still available.") }
            }
        }
    }

    private fun initialize(certificates: File) {
        try {
            owner?.takeUnless { it === this }?.releasePlayback()
            MPVLib.create(requireContext().applicationContext)
            owner = this
            volume = settings.getInt("video-volume", 100).coerceIn(0, 100)
            val cache = cachePlan
            val options = mapOf(
                "config" to "no", "load-scripts" to "no", "ytdl" to "no", "input-default-bindings" to "no",
                "msg-level" to "all=no", "idle" to "yes", "keep-open" to "yes", "pause" to "yes",
                "vo" to "gpu", "gpu-context" to "android", "opengl-es" to "yes", "hwdec" to "mediacodec",
                "video-sync" to "audio", "initial-audio-sync" to "yes",
                "ao" to "audiotrack,opensles", "audio-set-media-role" to "yes", "terminal" to "no",
                "tls-verify" to "yes", "tls-ca-file" to certificates.path, "network-timeout" to "20",
                "cache" to if (onlineInput) "yes" else "auto",
                "demuxer-seekable-cache" to "yes",
                "cache-secs" to (cache?.playingSeconds ?: 8).toString(),
                "demuxer-readahead-secs" to "2",
                "cache-pause-initial" to if (onlineInput) "yes" else "no",
                "cache-pause-wait" to (cache?.initialSeconds ?: 1).toString(),
                "demuxer-max-bytes" to ((cache?.memoryMiB ?: 24) * 1048576L).toString(),
                "demuxer-max-back-bytes" to "8388608",
                "sub-auto" to "no", "sub-pos" to "83", "sub-use-margins" to "no", "audio-file-auto" to "no",
                "sid" to "no", "volume" to volume.toString(),
            )
            options.forEach { (name, value) -> MPVLib.setOptionString(name, value) }
            if (input?.startsWith("https://") == true) MPVLib.setOptionString("stream-lavf-o",
                "reconnect=1,reconnect_on_network_error=1,reconnect_on_http_error=5xx,reconnect_max_retries=2,reconnect_delay_max=3,reconnect_delay_total_max=6")
            val ranges = MpvCacheReader(requireContext().cacheDir)
            if (MPVLib.setOptionString("input-ipc-server", ranges.endpoint.path) >= 0) cacheReader = ranges
            MPVLib.init()
            nativeReady = true
            MPVLib.addObserver(this)
            listOf("time-pos", "duration", "demuxer-cache-time").forEach { MPVLib.observeProperty(it, MpvFormat.MPV_FORMAT_DOUBLE) }
            listOf("pause", "paused-for-cache", "eof-reached", "seekable").forEach { MPVLib.observeProperty(it, MpvFormat.MPV_FORMAT_FLAG) }
            MPVLib.observeProperty("track-list", MpvFormat.MPV_FORMAT_NONE)
            if (cacheReader != null) {
                val release = activity?.intent?.getSerializableExtra(playbackMovieExtra, Movie::class.java)?.releaseName
                videoAudio = AndroidVideoAudio(requireContext().applicationContext, ranges.endpoint, release) { details, labels ->
                    audioDetails = details
                    if (audioTrackLabels != labels) {
                        audioTrackLabels = labels
                        tracks = tracks.map { track ->
                            if (track.kind == "audio") track.copy(audioDescription = labels[track.id]) else track
                        }
                    }
                }
            }
            if (onlineInput) {
                val manager = requireContext().getSystemService(ConnectivityManager::class.java)
                runCatching { manager.registerDefaultNetworkCallback(networkWatch) }.onSuccess { cacheNetwork = manager }
                updateReadAhead()
            }
            applyCaptionAppearance()
            surface?.holder?.takeIf { it.surface.isValid }?.let(::surfaceCreated)
        } catch (_: LinkageError) {
            episodeFailure = OpenFailure.GLOBAL
            fail("The mpv player could not start on this Android device.")
        } catch (_: RuntimeException) {
            episodeFailure = OpenFailure.GLOBAL
            fail("The video player could not start. Try opening the video again.")
        }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if (!nativeReady || attached || !holder.surface.isValid) return
        MPVLib.attachSurface(holder.surface)
        attached = true
        val frame = holder.surfaceFrame
        updateSurfaceSize(frame.width(), frame.height())
        MPVLib.setPropertyString("vo", "gpu")
        MPVLib.setPropertyString("force-window", "yes")
        val path = input
        if (!submitted && path != null) {
            submitted = true
            MPVLib.command(arrayOf("loadfile", path, "replace"))
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) =
        updateSurfaceSize(width, height)

    private fun updateSurfaceSize(width: Int, height: Int) {
        if (nativeReady && attached && width > 0 && height > 0) {
            MPVLib.setPropertyString("android-surface-size", "${width}x$height")
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        if (nativeReady && attached) {
            MPVLib.setPropertyString("force-window", "no")
            MPVLib.setPropertyString("vo", "null")
            MPVLib.detachSurface()
            attached = false
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        updateReadAhead()
        if (wantsPlayback && playbackPrepared && !ended && !waitingForInitialSeek) setPaused(false)
        refreshAudioPreferences()
        main.postDelayed(saveTick, 10_000)
    }

    override fun onPause() {
        visible = false
        main.removeCallbacks(saveTick)
        saveBeforeExit(significant = true)
        setPaused(true)
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("playing", wantsPlayback)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroyView() {
        releasePlayback()
        surface = null
        super.onDestroyView()
    }

    override fun onDestroy() {
        opener.shutdownNow()
        super.onDestroy()
    }

    internal fun releasePlayback() {
        saveBeforeExit(significant = true)
        loadGeneration++
        videoAudio?.close()
        videoAudio = null
        main.removeCallbacks(timeout)
        main.removeCallbacks(seekTimeout)
        main.removeCallbacks(saveTick)
        cacheNetwork?.let { runCatching { it.unregisterNetworkCallback(networkWatch) } }
        cacheNetwork = null
        surface?.holder?.removeCallback(this)
        if (nativeReady) {
            MPVLib.removeObserver(this)
            surface?.holder?.let(::surfaceDestroyed)
            nativeReady = false
            MPVLib.destroy()
        }
        if (owner === this) owner = null
        cacheReader?.endpoint?.delete()
        cacheReader = null
        runCatching { descriptor?.close() }
        descriptor = null
        streamUri = null
    }

    private fun post(action: () -> Unit) {
        main.post { if (nativeReady && owner === this) action() }
    }

    override fun eventProperty(property: String, value: Double) = post {
        when (property) {
            "time-pos" -> {
                if (episodeFileKey == null) playbackPosition = toMillis(value)
                else if (playbackPrepared && value.isFinite() && value >= 0.0) {
                    if (recheckSeekPosition && seeking && value > 0.0 && playbackError == null) {
                        // A property callback may be queued from before the seek. Read the
                        // current native position once and keep the original deadline.
                        recheckSeekPosition = false
                        if (MPVLib.getPropertyBoolean("seeking") == false) finishSeek()
                        return@post
                    }
                    episodeProgress.observe(toMillis(value), playbackDuration, SystemClock.elapsedRealtime(),
                        playbackRunning && !playbackBuffering && !seeking && !waitingForInitialSeek, speed)
                    if (firstAdvancePending && episodeProgress.checkpoint > playbackPosition) {
                        firstAdvancePending = false
                        main.removeCallbacks(timeout)
                    }
                    playbackPosition = episodeProgress.checkpoint
                }
                val trace = playbackTrace
                if (trace != null && !reportedVideo && playbackPosition > 0 &&
                    MPVLib.getPropertyBoolean("vo-configured") == true) {
                    val width = MPVLib.getPropertyInt("video-params/w") ?: 0
                    val height = MPVLib.getPropertyInt("video-params/h") ?: 0
                    if (width > 0 && height > 0) {
                        trace.videoOutput(width, height)
                        reportedVideo = true
                    }
                }
            }
            "duration" -> playbackDuration = toMillis(value)
            "demuxer-cache-time" -> bufferedPosition = toMillis(value)
        }
    }

    override fun eventProperty(property: String, value: Boolean) = post {
        when (property) {
            "pause" -> {
                if (episodeFileKey != null && paused && !value) episodeProgress.discontinuity(SystemClock.elapsedRealtime())
                paused = value
            }
            "seekable" -> markerSeekable = value
            "paused-for-cache" -> {
                if (playbackBuffering != value) playbackTrace?.stage(if (value) "Buffering" else "Buffering ended")
                if (episodeFileKey != null && playbackBuffering != value)
                    episodeProgress.discontinuity(SystemClock.elapsedRealtime())
                playbackBuffering = value
                host()?.publishVideoTransport()
                if (playbackPrepared) {
                    main.removeCallbacks(timeout)
                    if (value || firstAdvancePending && !paused) main.postDelayed(timeout, 40_000)
                }
            }
            "eof-reached" -> if (value && (episodeFileKey == null || !seeking && playbackPrepared)) completed()
        }
    }

    override fun eventProperty(property: String) {
        if (property == "track-list") post {
            if (playbackPrepared) {
                readTracks()
                refreshAudioPreferences()
            }
        }
    }
    override fun eventProperty(property: String, value: Long) = Unit
    override fun eventProperty(property: String, value: String) = Unit

    override fun event(eventId: Int) = post {
        when (eventId) {
            MpvEvent.MPV_EVENT_FILE_LOADED -> {
                playbackPrepared = true
                playbackTrace?.stage("mpv loaded the file")
                main.removeCallbacks(timeout)
                MPVLib.getPropertyDouble("duration")?.let { playbackDuration = toMillis(it) }
                markerSeekable = MPVLib.getPropertyBoolean("seekable") == true
                watching?.wake()
                readTracks()
                videoAudio?.start(VideoAudioPreferences.load(settings))
                val transition = handoff
                val position = if (transition == null) resumePosition else
                    transition.position.takeIf { compatibleTimeline(transition.duration, playbackDuration) } ?: 0L
                if (episodeFileKey != null) {
                    if (transition != null && !compatibleEpisodeHandoff(transition, playbackDuration) ||
                        position > 0 && (!markerSeekable || position >= playbackDuration)) {
                        episodeFailure = OpenFailure.TIMELINE
                        fail("This file cannot resume on the same timeline.")
                        return@post
                    }
                    firstAdvancePending = playbackDuration > 0
                    episodeProgress.reset(position, SystemClock.elapsedRealtime())
                    playbackPosition = position
                }
                if (position in 1 until playbackDuration) {
                    waitingForInitialSeek = true
                    seekPlayback(position)
                }
                transition?.let { setPlaybackSpeed(it.speed) }
                if (wantsPlayback && isResumed && !waitingForInitialSeek) setPaused(false)
            }
            MpvEvent.MPV_EVENT_AUDIO_RECONFIG -> if (playbackPrepared) refreshAudioPreferences()
            MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> {
                if (playbackPrepared) playbackStarted = true
                if (seeking && MPVLib.getPropertyBoolean("seeking") != true) {
                    finishSeek()
                    recheckSeekPosition = seeking && episodeFileKey != null && !waitingForInitialSeek
                }
                if (initialCache && playbackPrepared && !paused) {
                    initialCache = false
                    cachePlan?.let { MPVLib.setPropertyDouble("options/cache-pause-wait", it.recoverySeconds.toDouble()) }
                }
            }
            MpvEvent.MPV_EVENT_END_FILE -> if (!ended) {
                if (!playbackPrepared || playbackDuration <= 0 || playbackPosition + 2500 < playbackDuration) {
                    fail("mpv could not finish reading this video. Try again or choose another source.")
                } else completed()
            }
        }
    }

    private fun finishSeek(atDeadline: Boolean = false) {
        if (playbackError != null) return
        val actual = if (atDeadline && MPVLib.getPropertyBoolean("seeking") != false) null
            else MPVLib.getPropertyDouble("time-pos")
        if (episodeFileKey != null) {
            val measured = actual?.takeIf { it.isFinite() && it >= 0.0 }?.let(::toMillis)
            when (episodeProgress.settleSeek(pendingSeekMs, measured, playbackDuration, SystemClock.elapsedRealtime(),
                requireExact = waitingForInitialSeek, atDeadline = atDeadline)) {
                AndroidEpisodeProgress.Settlement.PENDING -> return
                AndroidEpisodeProgress.Settlement.TIMED_OUT -> {
                    episodeFailure = OpenFailure.TIMEOUT
                    fail("The video did not confirm the seek position.")
                    return
                }
                AndroidEpisodeProgress.Settlement.CONFIRMED -> playbackPosition = episodeProgress.checkpoint
            }
        } else playbackPosition = toMillis(actual ?: playbackPosition / 1000.0)
        main.removeCallbacks(seekTimeout)
        seeking = false
        if (waitingForInitialSeek) {
            waitingForInitialSeek = false
            if (wantsPlayback && isResumed) setPaused(false)
        }
        saveBeforeExit(significant = true)
        host()?.publishVideoTransport()
    }

    private fun setPaused(value: Boolean) {
        if (!nativeReady) return
        if (!value && host()?.requestVideoAudioFocus() == false) return
        MPVLib.setPropertyBoolean("pause", value)
        paused = value
        if (episodeFileKey != null && playbackPrepared && (playbackBuffering || firstAdvancePending)) {
            main.removeCallbacks(timeout)
            if (!paused && !seeking) main.postDelayed(timeout, 40_000)
        }
        updateReadAhead()
        host()?.publishVideoTransport()
    }

    private fun refreshCachePlan() {
        if (!onlineInput || !isAdded) return
        val updated = VideoBuffering(settings).plan(requireContext())
        if (cachePlan == updated) return
        cachePlan = updated
        MPVLib.setPropertyString("options/demuxer-max-bytes", (updated.memoryMiB * 1048576L).toString())
        MPVLib.setPropertyDouble("options/cache-pause-wait",
            (if (initialCache) updated.initialSeconds else updated.recoverySeconds).toDouble())
        updateReadAhead()
    }

    private fun updateReadAhead() {
        val plan = cachePlan ?: return
        if (!nativeReady) return
        val ahead = when {
            !visible && paused -> 0
            !wantsPlayback -> plan.pausedSeconds
            else -> plan.playingSeconds
        }
        MPVLib.setPropertyDouble("options/cache-secs", ahead.toDouble())
        MPVLib.setPropertyDouble("options/demuxer-readahead-secs", if (ahead == 0) 0.0 else 2.0)
    }

    internal fun refreshBufferedRanges() {
        val reader = cacheReader ?: return
        val now = SystemClock.elapsedRealtime()
        if (!nativeReady || !playbackPrepared || rangeQueryPending || now - lastRangeQuery < 800) return
        lastRangeQuery = now
        rangeQueryPending = true
        opener.execute {
            val ranges = reader.ranges()
            main.post {
                rangeQueryPending = false
                if (nativeReady && reader === cacheReader && ranges != null) bufferedRanges = ranges
            }
        }
    }

    internal fun togglePlayback() = if (playbackRunning) pausePlayback() else resumePlayback()
    internal fun resumeWhenRequested() {
        if (wantsPlayback && playbackPrepared && !waitingForInitialSeek && !ended) setPaused(false)
    }
    internal fun resumePlayback() {
        if (!playbackPrepared || playbackError != null) return
        if (ended) seekPlayback(0)
        wantsPlayback = true
        if (!waitingForInitialSeek) setPaused(false)
        saveBeforeExit(significant = true)
    }

    internal fun pausePlayback() {
        host()?.abandonVideoAudioFocus()
        pauseForAudioFocus()
    }

    internal fun pauseForAudioFocus() {
        wantsPlayback = false
        setPaused(true)
        saveBeforeExit(significant = true)
    }

    internal fun seekPlayback(position: Long) {
        if (!nativeReady || !playbackPrepared || playbackDuration <= 0 || playbackError != null) return
        OrbitMediaProvider.seek(streamUri)
        ended = false
        seeking = true
        recheckSeekPosition = false
        main.removeCallbacks(seekTimeout)
        if (episodeFileKey != null) {
            pendingSeekMs = position.coerceIn(0, playbackDuration)
            episodeProgress.discontinuity(SystemClock.elapsedRealtime())
        }
        main.postDelayed(seekTimeout, if (episodeFileKey != null && waitingForInitialSeek) 40_000L else 3000L)
        MPVLib.command(arrayOf("seek", (position.coerceIn(0, playbackDuration) / 1000.0).toString(), "absolute+exact"))
    }

    internal fun markerChapters(): org.json.JSONArray {
        val rows = org.json.JSONArray()
        if (!nativeReady || !playbackPrepared) return rows
        val count = MPVLib.getPropertyInt("chapter-list/count") ?: return rows
        if (count !in 1..256) return rows
        for (index in 0 until count) {
            val property = "chapter-list/$index"
            val seconds = MPVLib.getPropertyDouble("$property/time") ?: return org.json.JSONArray()
            if (!seconds.isFinite() || seconds !in -0.1..86400.0) return org.json.JSONArray()
            rows.put(org.json.JSONObject().put("start", (seconds * 1000).toLong())
                .put("title", MPVLib.getPropertyString("$property/title")?.take(160)))
        }
        return rows
    }

    internal fun setVideoVolume(value: Int) {
        if (audioDetails.encoded) return
        volume = value.coerceIn(0, 100)
        settings.edit().putInt("video-volume", volume).apply()
        if (nativeReady) MPVLib.setPropertyInt("volume", volume)
    }

    internal fun setPlaybackSpeed(value: Double) {
        if (!nativeReady || !playbackPrepared) return
        speed = value
        MPVLib.setPropertyDouble("speed", value)
        refreshAudioPreferences()
    }

    internal fun refreshAudioPreferences() {
        if (!nativeReady || !playbackPrepared || !isAdded) return
        videoAudio?.refresh(VideoAudioPreferences.load(settings), manualAudioTrack, speed == 1.0)
    }

    private fun readTracks() {
        val count = MPVLib.getPropertyInt("track-list/count")?.coerceIn(0, 128) ?: 0
        tracks = (0 until count).mapNotNull { index ->
            val path = "track-list/$index"
            val kind = MPVLib.getPropertyString("$path/type")?.takeIf { it == "audio" || it == "sub" } ?: return@mapNotNull null
            val id = MPVLib.getPropertyInt("$path/id") ?: return@mapNotNull null
            val language = MPVLib.getPropertyString("$path/lang")?.takeUnless { it == "und" }
            val title = MPVLib.getPropertyString("$path/title")?.takeIf { it.isNotBlank() }?.take(100)
            val languageName = language?.let { Locale.forLanguageTag(it).displayLanguage }
            val label = listOfNotNull(languageName, title).distinct().joinToString(" · ").ifBlank { "Track $id" }
            val externalFile = MPVLib.getPropertyString("$path/external-filename")
                ?.takeIf { MPVLib.getPropertyBoolean("$path/external") == true }
            Track(id, kind, label, MPVLib.getPropertyBoolean("$path/selected") == true, language,
                externalFile, if (kind == "audio") audioTrackLabels[id] else null)
        }
        host()?.updateTrackAvailability(tracks.isNotEmpty())
        val transfer = handoff
        if (episodeFileKey != null && !restoredSelection && tracks.isNotEmpty() && transfer != null) {
            restoredSelection = true
            transfer.audioLanguage?.let { language ->
                tracks.firstOrNull { it.kind == "audio" && it.language == language }?.let { chooseTrack("audio", it.id) }
            }
            val external = transfer.externalCaption
            if (transfer.captionsOff) chooseTrack("sub", null)
            else if (external != null) attachSubtitle(external, "Subtitles", transfer.captionLanguage.orEmpty())
            else transfer.captionLanguage?.let { language ->
                tracks.firstOrNull { it.kind == "sub" && it.language == language }?.let { chooseTrack("sub", it.id) }
            }
        }
    }

    internal fun chooseTrack(kind: String, id: Int?) {
        if (!nativeReady || kind !in setOf("audio", "sub")) return
        if (kind == "audio") {
            manualAudioTrack = true
            refreshAudioPreferences()
        }
        MPVLib.setPropertyString(if (kind == "audio") "aid" else "sid", id?.toString() ?: "no")
        readTracks()
    }

    internal fun attachSubtitle(path: String, title: String, language: String) {
        if (!nativeReady || !playbackPrepared) return
        val existing = tracks.firstOrNull { it.kind == "sub" && it.externalFile == path }
        if (existing != null) chooseTrack("sub", existing.id)
        else MPVLib.command(arrayOf("sub-add", path, "select", title, language))
    }

    internal fun setSubtitleDelay(tenths: Int) {
        if (nativeReady) MPVLib.setPropertyDouble("sub-delay", tenths / 10.0)
    }

    internal fun applyCaptionAppearance(style: CaptionStyle = CaptionStyle.load(settings)) {
        if (!nativeReady) return
        MPVLib.setPropertyDouble("sub-font-size", style.size * 2.5)
        MPVLib.setPropertyString("sub-color", "#%08x".format(Locale.ROOT, style.color))
        MPVLib.setPropertyString("sub-back-color", "#%08x".format(Locale.ROOT, style.background))
        MPVLib.setPropertyString("sub-border-style", "background-box")
    }

    internal fun useCaptionPosition(controlsVisible: Boolean, position: Int) {
        if (nativeReady) MPVLib.setPropertyDouble("sub-pos", minOf(position, if (controlsVisible) 83 else 100).toDouble())
    }

    internal fun placeSubtitlesAboveControls(visible: Boolean) {
        useCaptionPosition(visible, CaptionStyle.load(settings).position)
    }

    internal fun saveBeforeExit(significant: Boolean = false) {
        if (!playbackPrepared || seeking || ended || playbackError != null || !isAdded || resumeKey.isBlank()) return
        if (episodeFileKey != null && !hasTrustedTime) return
        if (positions.getLong("session:$resumeKey", 0L) != revision ||
            playbackPosition !in 0 until playbackDuration) return
        if (playbackPosition != lastSaved ||
            episodeFileKey?.let { positions.getString("source:$resumeKey", null) != it } == true) {
            lastSaved = playbackPosition
            positions.edit().putLong(resumeKey, playbackPosition)
                .putLong("updated:$resumeKey", System.currentTimeMillis())
                .putLong("duration:$resumeKey", playbackDuration).remove("watched:$resumeKey")
                .also { edit -> episodeFileKey?.let { edit.putString("source:$resumeKey", it) } }.apply()
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (significant || now - watchSavedAt >= 20_000) {
            watchSavedAt = now
            submitWatching(playbackPosition, playbackDuration, "progress")
        }
    }

    private fun startWatch(sync: WatchingSync): WatchPlayback? {
        val started = sync.start(watchIdentity)
        return if (episodeFileKey == null) started else host()?.episodeWatchPlayback(started)
    }

    private fun submitWatching(position: Long, duration: Long, status: String) {
        val sync = watching ?: return
        val session = watchSession ?: startWatch(sync)?.also { watchSession = it }
        sync.checkpoint(session, position, duration, status)
    }

    private fun completed() {
        if (ended || !isAdded || playbackError != null) return
        if (episodeFileKey != null && !episodeProgress.canComplete(playbackDuration, SystemClock.elapsedRealtime())) {
            if (!seeking) fail("The episode ended before the expected duration.")
            return
        }
        ended = true
        wantsPlayback = false
        if (positions.getLong("session:$resumeKey", 0L) == revision) {
            positions.edit().remove(resumeKey).remove("updated:$resumeKey")
                .putBoolean("watched:$resumeKey", true).apply()
            if (playbackDuration > 0) submitWatching(playbackDuration, playbackDuration, "watched")
        }
        host()?.episodeCompleted()
        host()?.abandonVideoAudioFocus()
    }

    private fun fail(message: String) {
        if (playbackError != null) return
        playbackTrace?.stage("Playback failed · $message")
        saveBeforeExit(significant = episodeFileKey != null)
        if (episodeFileKey != null && episodeFailure == OpenFailure.PLAYER)
            playbackTrace?.rangeFailure?.let { episodeFailure = it }
        playbackError = message
        playbackBuffering = false
        setPaused(true)
        host()?.abandonVideoAudioFocus()
        main.removeCallbacks(timeout)
        host()?.playbackFailed()
    }

    private fun host() = activity as? PlaybackActivity
    private fun toMillis(seconds: Double) = (seconds * 1000).toLong().coerceAtLeast(0)

    companion object {
        private var owner: PlaybackVideoFragment? = null
    }
}
