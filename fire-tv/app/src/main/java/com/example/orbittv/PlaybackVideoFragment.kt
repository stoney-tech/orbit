package com.example.orbittv

import android.content.Context
import android.media.MediaCodecList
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
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs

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
    private val startup = FireTvStartup()
    internal var timedOutBeforeUnpause = false
        private set
    internal val awaitingFocus get() = startup.awaitingFocus
    private val fireTvProgress = FireTvPlaybackProgress()
    private var fireTvSeekTarget = 0L
    private var nativePositionMs = -1L
    private var reviewClock = false
    private var reviewAt = 0L
    private var nativePauseConfirmed = false
    private var pausedSurfaceRestore: PausedSurfaceRestore? = null
    private var resumePosition = 0L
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
    private var fireTvIpc: FireTvMpvIpc? = null
    private var openingNativeMetadata = false
    private var fireTvDetailsRequested = false
    private var fireTvChaptersReady = false
    private var readingNativeTracks = false
    private var nativeTracksChanged = false
    private var readingSeekCompletion = false
    private var seekGeneration = 0
    private var seekDeadline = 0L
    private var videoWidth = 0
    private var videoHeight = 0
    private var videoOutputReady = false
    private var nativeChapters = JSONArray()
    private var nativeRestartSeen = false
    private var nativeRestartAt = 0L
    private var lastNativeAdvanceAt = 0L
    private var lastDiagPositionMs = -1L
    private var mpvLogObserver: MPVLib.LogObserver? = null
    private var linkProbe: Runnable? = null
    private var linkProbeFailures = 0
    private var released = false
    private val positions get() = requireContext().getSharedPreferences("video_positions", Context.MODE_PRIVATE)
    private val settings get() = OrbitLibrary(requireContext()).preferences

    internal var playbackPrepared = false
        private set
    internal var playbackStarted = false
        private set
    internal val playbackRunning get() = playbackPrepared && !paused && !ended && playbackError == null
    internal var markerSeekable = false
        private set
    internal val markerChaptersReady get() = !BuildConfig.FIRE_TV || fireTvChaptersReady
    internal val markerSeekInProgress get() = seeking
    internal val playbackWanted get() = wantsPlayback
    internal val videoAudioRequested get() =
        wantsPlayback && (!paused || !playbackPrepared || pausedSurfaceRestore != null ||
            (BuildConfig.FIRE_TV && (startup.retrying || waitingForInitialSeek))) && playbackError == null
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
    internal var allowsSourceFallback = true
        private set
    internal val hasTrustedTime get() = fireTvProgress.hasVerifiedProgress
    internal var episodeFailure = OpenFailure.PLAYER
        private set
    private var restoredSelection = false
    private var episodeFileKey: String? = null
    private val handoff get() =
        activity?.intent?.orbitPlaybackMovie()?.handoff

    internal val resolution: String?
        get() {
            if (!nativeReady || !playbackPrepared) return null
            val width = if (BuildConfig.FIRE_TV) videoWidth else MPVLib.getPropertyInt("video-params/w") ?: return null
            val height = if (BuildConfig.FIRE_TV) videoHeight else MPVLib.getPropertyInt("video-params/h") ?: return null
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

    private val retryStart = Runnable {
        if (nativeReady && wantsPlayback && !waitingForInitialSeek && !ended && playbackError == null) {
            setPaused(false)
        }
    }

    private fun cancelStartRetry() {
        main.removeCallbacks(retryStart)
        startup.cancelRetry()
    }

    private fun retryBlockedStart() {
        if (!wantsPlayback || playbackError != null || ended) return
        main.removeCallbacks(retryStart)
        if (startup.retryBlockedStart(SystemClock.elapsedRealtime())) {
            main.postDelayed(retryStart, 500)
        } else {
            pausePlayback()
            host()?.showPausedStart()
        }
    }

    private fun armStartupWatchdog() {
        if (!ended && playbackError == null && startup.needsWatchdog(wantsPlayback, visible, playbackBuffering) &&
            !main.hasCallbacks(timeout)) {
            main.postDelayed(timeout, 40_000)
        }
    }

    private val timeout = Runnable {
        if (BuildConfig.FIRE_TV && !startup.advanced) {
            if (wantsPlayback && visible && !ended) fail("The video took too long to open.", timeoutFailure = true)
        } else if (!playbackPrepared || playbackBuffering) fail(
            if (playbackPrepared) "The video stopped receiving data." else "The video took too long to open.")
    }
    private val networkWatch = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = post { refreshCachePlan() }
        override fun onLost(network: Network) = post { refreshCachePlan() }
    }
    private val seekTimeout = Runnable {
        if (seeking && nativeReady && playbackPrepared) {
            if (BuildConfig.FIRE_TV) readFireTvSeekCompletion() else finishSeek()
        }
    }
    private var foregroundGeneration = 0
    private var metadataAttempt = 0
    private val nativeMetadataTimeout = Runnable {
        if (BuildConfig.FIRE_TV && visible && openingNativeMetadata) {
            if (startup.retryMetadata()) {
                openingNativeMetadata = false
                prepareFireTvPlayback()
            } else if (!tolerateStrayTimeout("metadata", timedOut = true, resend = {
                    openingNativeMetadata = false
                    prepareFireTvPlayback()
                })) {
                nativeCommunicationFailed(timedOut = true, reason = "metadata timeout after retry")
            }
        }
    }
    private val pausedSurfaceTimeout = Runnable {
        pausedSurfaceRestore?.let { finishPausedSurfaceRestore(it, "confirmation timed out") }
    }
    private val saveTick = object : Runnable {
        override fun run() {
            saveBeforeExit()
            main.postDelayed(this, 10_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val movie = requireActivity().intent.orbitPlaybackMovie()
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
        if (movie.episodeFiles.isNotEmpty()) episodeFileKey = movie.sourceKey?.let(::mediaKey)
        if (source.authority == requireContext().packageName + ".media") {
            playbackTrace = OrbitMediaProvider.playbackTrace(source)
            playbackTrace?.stage("Connecting to mpv")
        }
        revision = positions.getLong("session:$resumeKey", 0L) + 1
        positions.edit().putLong("session:$resumeKey", revision).apply()
        watchIdentity = WatchIdentity.of(movie.identity)
        if (watchIdentity != null) {
            watching = WatchingSync.get(requireContext())
            watchSession = watching?.let(::startWatchPlayback)
        }
        resumePosition = watching?.record(watchIdentity)?.resume ?: positions.getLong(resumeKey, 0L)
        lastSaved = resumePosition
        reviewClock = FireTvReview.player(movie.identity, resumePosition,
            episodeFileKey != null && positions.getString("source:$resumeKey", null) == episodeFileKey)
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
        val movie = requireActivity().intent.orbitPlaybackMovie() ?: return
        val uri = Uri.parse(movie.videoUrl)
        streamUri = uri
        val app = requireContext().applicationContext
        val generation = ++loadGeneration
        main.postDelayed(timeout, 40_000)
        opener.execute {
            val result = runCatching {
                if (BuildConfig.FIRE_TV && !fireTvCodecProbe.awaitStartup(8_000)) {
                    throw FireTvDecoderTimeout()
                }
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
                val host = activity
                val leaving = BuildConfig.FIRE_TV && (host == null || host.isFinishing || host.isDestroyed)
                if (generation != loadGeneration || !isAdded || surface == null || playbackError != null || leaving) {
                    result.getOrNull()?.second?.close()
                    return@post
                }
                result.onSuccess { (path, file, certificates) ->
                    input = path
                    descriptor = file
                    initialize(certificates)
                }.onFailure { failure ->
                    if (failure is FireTvDecoderTimeout) {
                        fail("Fire TV's video decoder did not respond. Restart the Fire TV, then try again.",
                            nativeUnresponsive = true, timeoutFailure = true)
                    } else {
                        fail("Orbit could not open this video. Check that the file is still available.")
                    }
                }
            }
        }
    }

    private fun initialize(certificates: File) {
        try {
            owner?.takeUnless { it === this }?.releasePlayback("replaced by a new player in this process")
            MPVLib.create(requireContext().applicationContext)
            owner = this
            released = false
            OrbitMpvDiag.resetProgress()
            if (BuildConfig.FIRE_TV) {
                OrbitMpvDiag.log("player created input=${when { input?.startsWith("fd://") == true -> "descriptor"; input?.startsWith("https://") == true -> "https"; else -> "other" }}")
                mpvLogObserver = object : MPVLib.LogObserver {
                    override fun logMessage(prefix: String, level: Int, text: String) {
                        // Arbitrary native text can include private paths, CDN queries or headers.
                        if (level <= 30 && prefix.matches(Regex("[A-Za-z0-9_/-]{1,40}")))
                            OrbitMpvDiag.log("mpv ${OrbitMpvDiag.mpvLevel(level)} [$prefix]")
                    }
                }.also(MPVLib::addLogObserver)
            }
            volume = if ((activity as? PlaybackActivity)?.tvPlayerLayout == true) 100
            else settings.getInt("video-volume", 100).coerceIn(0, 100)
            val cache = cachePlan
            val options = mapOf(
                "config" to "no", "load-scripts" to "no", "ytdl" to "no", "input-default-bindings" to "no",
                "msg-level" to if (BuildConfig.FIRE_TV) "all=warn" else "all=no", "idle" to "yes", "keep-open" to "yes", "pause" to "yes",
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
            if (BuildConfig.FIRE_TV) {
                // The Android GPU output on the tested Stick dropped frames when downscaling 4K.
                MPVLib.setOptionString("dscale", "bilinear")
                MPVLib.setOptionString("linear-downscaling", "no")
                MPVLib.setOptionString("correct-downscaling", "no")
            }
            if (input?.startsWith("https://") == true) MPVLib.setOptionString("stream-lavf-o",
                "reconnect=1,reconnect_on_network_error=1,reconnect_on_http_error=5xx,reconnect_max_retries=2,reconnect_delay_max=3,reconnect_delay_total_max=6")
            val ranges = MpvCacheReader(requireContext().cacheDir)
            val ipcOption = MPVLib.setOptionString("input-ipc-server", ranges.endpoint.path)
            if (BuildConfig.FIRE_TV) OrbitMpvDiag.log("input-ipc-server option result=$ipcOption")
            if (ipcOption >= 0) {
                cacheReader = ranges
                if (BuildConfig.FIRE_TV) fireTvIpc = FireTvMpvIpc(ranges.endpoint, main)
            }
            MPVLib.init()
            nativeReady = true
            MPVLib.addObserver(this)
            listOf("time-pos", "duration", "demuxer-cache-time").forEach { MPVLib.observeProperty(it, MpvFormat.MPV_FORMAT_DOUBLE) }
            listOf("pause", "paused-for-cache", "eof-reached", "seekable").forEach { MPVLib.observeProperty(it, MpvFormat.MPV_FORMAT_FLAG) }
            MPVLib.observeProperty("track-list", MpvFormat.MPV_FORMAT_NONE)
            if (BuildConfig.FIRE_TV) {
                MPVLib.observeProperty("vo-configured", MpvFormat.MPV_FORMAT_FLAG)
                listOf("video-params/w", "video-params/h").forEach { MPVLib.observeProperty(it, MpvFormat.MPV_FORMAT_INT64) }
            }
            if (cacheReader != null) {
                val release = activity?.intent?.orbitPlaybackMovie()?.releaseName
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
            fail("The mpv player could not start on this Android device.", nativeUnresponsive = true)
        } catch (_: RuntimeException) {
            fail("The video player could not start. Try opening the video again.", nativeUnresponsive = true)
        }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if (BuildConfig.FIRE_TV) holder.surfaceFrame.let {
            OrbitMpvDiag.log("surfaceCreated size=${it.width()}x${it.height()} valid=${holder.surface.isValid} nativeReady=$nativeReady attached=$attached")
        }
        if (!nativeReady || attached || !holder.surface.isValid) return
        pausedSurfaceRestore?.let {
            it.restartAfter = SystemClock.elapsedRealtimeNanos()
            main.postDelayed(pausedSurfaceTimeout, 6_000)
        }
        MPVLib.attachSurface(holder.surface)
        attached = true
        if (BuildConfig.FIRE_TV) playbackTrace?.stage("Video surface attached")
        val frame = holder.surfaceFrame
        updateSurfaceSize(frame.width(), frame.height())
        MPVLib.setPropertyString("vo", "gpu")
        MPVLib.setPropertyString("force-window", "yes")
        val path = input
        if (!submitted && path != null) {
            submitted = true
            MPVLib.command(arrayOf("loadfile", path, "replace"))
        } else if (BuildConfig.FIRE_TV && paused) {
            resumeWhenRequested()
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (BuildConfig.FIRE_TV) OrbitMpvDiag.log("surfaceChanged size=${width}x$height format=$format attached=$attached")
        updateSurfaceSize(width, height)
    }

    private fun updateSurfaceSize(width: Int, height: Int) {
        if (nativeReady && attached && width > 0 && height > 0) {
            MPVLib.setPropertyString("android-surface-size", "${width}x$height")
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        if (BuildConfig.FIRE_TV) holder.surfaceFrame.let {
            OrbitMpvDiag.log("surfaceDestroyed size=${it.width()}x${it.height()} nativeReady=$nativeReady attached=$attached ${diagState()}")
        }
        if (BuildConfig.FIRE_TV && nativeReady && attached) {
            val priorTarget = pausedSurfaceRestore?.targetMs
            clearPausedSurfaceRestore()
            val position = priorTarget ?: nativePositionMs
            if (!wantsPlayback && paused && nativePauseConfirmed && playbackPrepared && playbackStarted &&
                markerSeekable && !seeking && !ended && playbackError == null && position in 0 until playbackDuration) {
                pausedSurfaceRestore = PausedSurfaceRestore(position)
            }
        }
        detachVideoSurface()
    }

    private fun detachVideoSurface() {
        if (nativeReady && attached) {
            if (BuildConfig.FIRE_TV) {
                fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
                playbackTrace?.stage("Video surface detached")
            }
            MPVLib.setPropertyString("force-window", "no")
            MPVLib.setPropertyString("vo", "null")
            MPVLib.detachSurface()
            attached = false
            if (BuildConfig.FIRE_TV) OrbitMpvDiag.log("video surface detached (vo=null)")
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        if (BuildConfig.FIRE_TV) {
            foregroundGeneration++
            armStartupWatchdog()
            if (seeking) {
                seekDeadline = SystemClock.elapsedRealtime() + 3_000
                main.postDelayed(seekTimeout, 3_000)
                readFireTvSeekCompletion()
            }
        }
        if (BuildConfig.FIRE_TV) playbackTrace?.stage("Player foreground · surface=$attached")
        updateReadAhead()
        if (BuildConfig.FIRE_TV && openingNativeMetadata) {
            openingNativeMetadata = false
            prepareFireTvPlayback()
        } else if (wantsPlayback && playbackPrepared && !ended && !waitingForInitialSeek) setPaused(false)
        refreshAudioPreferences()
        main.postDelayed(saveTick, 10_000)
    }

    override fun onPause() {
        visible = false
        if (BuildConfig.FIRE_TV) {
            foregroundGeneration++
            wantsPlayback = startup.background(wantsPlayback)
            main.removeCallbacks(retryStart)
            main.removeCallbacks(timeout)
            main.removeCallbacks(nativeMetadataTimeout)
            main.removeCallbacks(seekTimeout)
            metadataAttempt++
            readingSeekCompletion = false
        }
        main.removeCallbacks(saveTick)
        saveBeforeExit(significant = true)
        if (BuildConfig.FIRE_TV) {
            fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
            playbackTrace?.stage("Player background · position=$playbackPosition ms")
        }
        setPaused(true)
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("playing", wantsPlayback)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroyView() {
        releasePlayback("player view destroyed")
        surface = null
        super.onDestroyView()
    }

    override fun onDestroy() {
        opener.shutdownNow()
        super.onDestroy()
    }

    internal fun releasePlayback(reason: String = "unspecified") {
        if (released) return
        if (BuildConfig.FIRE_TV) OrbitMpvDiag.log("releasePlayback reason=$reason nativeReady=$nativeReady attached=$attached " +
            "prepared=$playbackPrepared started=$playbackStarted error=${playbackError != null} ${diagState()}")
        released = true
        cancelLinkProbe()
        mpvLogObserver?.let { MPVLib.removeLogObserver(it) }
        mpvLogObserver = null
        saveBeforeExit(significant = true)
        clearPausedSurfaceRestore()
        loadGeneration++
        if (BuildConfig.FIRE_TV) cancelStartRetry()
        videoAudio?.close()
        videoAudio = null
        fireTvIpc?.close()
        fireTvIpc = null
        main.removeCallbacks(timeout)
        main.removeCallbacks(seekTimeout)
        main.removeCallbacks(nativeMetadataTimeout)
        main.removeCallbacks(saveTick)
        cacheNetwork?.let { runCatching { it.unregisterNetworkCallback(networkWatch) } }
        cacheNetwork = null
        surface?.holder?.removeCallback(this)
        if (nativeReady) {
            MPVLib.removeObserver(this)
            detachVideoSurface()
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

    override fun eventProperty(property: String, value: Double) {
        val received = SystemClock.elapsedRealtime()
        post {
            when (property) {
                "time-pos" -> {
                    if (!BuildConfig.FIRE_TV) {
                        playbackPosition = toMillis(value)
                    } else if (value.isFinite()) {
                        val lastNativePosition = nativePositionMs
                        nativePositionMs = toMillis(value)
                        if (lastDiagPositionMs >= 0 && nativePositionMs > lastDiagPositionMs) lastNativeAdvanceAt = SystemClock.elapsedRealtime()
                        OrbitMpvDiag.noteTimePos(nativePositionMs, received)
                        if (nativePositionMs != lastDiagPositionMs) lastDiagPositionMs = nativePositionMs
                        if (playbackPrepared && !seeking && !ended && playbackError == null) {
                            val advancing = playbackStarted && visible && attached && !paused && !playbackBuffering &&
                                pausedSurfaceRestore == null
                            val previous = fireTvProgress.checkpoint
                            fireTvProgress.observe(nativePositionMs, playbackDuration, received, advancing, speed)
                            playbackPosition = fireTvProgress.checkpoint
                            if (reviewClock && received >= reviewAt) {
                                reviewAt = received + 1_500L
                                FireTvReview.clock(received, nativePositionMs, playbackPosition, bufferedPosition, paused, playbackBuffering)
                            }
                            // Unknown-duration media cannot produce a watch checkpoint.
                            val started = if (playbackDuration > 0) {
                                startup.observeClock(previous, playbackPosition, advancing)
                            } else startup.observeClock(lastNativePosition, nativePositionMs, advancing)
                            if (started) {
                                main.removeCallbacks(timeout)
                                cancelStartRetry()
                            }
                        }
                    }
                    reportVideoOutput()
                }
                "duration" -> {
                    playbackDuration = toMillis(value)
                    if (BuildConfig.FIRE_TV) prepareFromNativeTimeline()
                }
                "demuxer-cache-time" -> {
                    bufferedPosition = toMillis(value)
                    if (BuildConfig.FIRE_TV && playbackBuffering && value.isFinite() &&
                        startup.cacheAdvanced(bufferedPosition)) {
                        main.removeCallbacks(timeout)
                        armStartupWatchdog()
                    }
                }
            }
        }
    }

    override fun eventProperty(property: String, value: Boolean) = post {
        when (property) {
            "pause" -> {
                if (BuildConfig.FIRE_TV) {
                    nativePauseConfirmed = value
                    if (paused && !value) fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
                }
                paused = value
                if (BuildConfig.FIRE_TV) updateInitialBufferWait()
            }
            "seekable" -> {
                markerSeekable = value
                if (BuildConfig.FIRE_TV) prepareFromNativeTimeline()
            }
            "vo-configured" -> {
                videoOutputReady = value
                reportVideoOutput()
            }
            "paused-for-cache" -> {
                if (playbackBuffering != value) playbackTrace?.stage(if (value) "Buffering" else "Buffering ended")
                if (BuildConfig.FIRE_TV && playbackBuffering && !value) {
                    fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
                }
                playbackBuffering = value
                host()?.publishVideoTransport()
                if (BuildConfig.FIRE_TV) {
                    if (value) armStartupWatchdog() else if (startup.advanced) main.removeCallbacks(timeout)
                } else if (playbackPrepared) {
                    main.removeCallbacks(timeout)
                    if (value) main.postDelayed(timeout, 40_000)
                }
            }
            "eof-reached" -> if (value) {
                if (BuildConfig.FIRE_TV) finishFireTvPlayback("eof-reached") else completed()
            }
        }
    }

    override fun eventProperty(property: String) {
        if (property == "track-list") post {
            if (playbackPrepared && (!BuildConfig.FIRE_TV || !waitingForInitialSeek)) {
                readTracks()
                refreshAudioPreferences()
            }
        }
    }
    override fun eventProperty(property: String, value: Long) {
        if (property != "video-params/w" && property != "video-params/h") return
        post {
            if (property == "video-params/w") videoWidth = value.toInt() else videoHeight = value.toInt()
            reportVideoOutput()
        }
    }
    override fun eventProperty(property: String, value: String) = Unit

    override fun event(eventId: Int) {
        val received = if (BuildConfig.FIRE_TV && eventId == MpvEvent.MPV_EVENT_PLAYBACK_RESTART)
            SystemClock.elapsedRealtimeNanos() else 0L
        post { handleNativeEvent(eventId, received) }
    }

    private fun handleNativeEvent(eventId: Int, received: Long) {
        when (eventId) {
            MpvEvent.MPV_EVENT_FILE_LOADED -> {
                playbackTrace?.stage("mpv loaded the file")
                if (BuildConfig.FIRE_TV) {
                    prepareFireTvPlayback()
                } else {
                    MPVLib.getPropertyDouble("duration")?.let { playbackDuration = toMillis(it) }
                    markerSeekable = MPVLib.getPropertyBoolean("seekable") == true
                    playbackPrepared = true
                    readTracks()
                    startPreparedPlayback()
                }
            }
            MpvEvent.MPV_EVENT_AUDIO_RECONFIG -> if (playbackPrepared) refreshAudioPreferences()
            MpvEvent.MPV_EVENT_SEEK -> if (BuildConfig.FIRE_TV) {
                playbackTrace?.stage(if (seeking) "Native seek acknowledged" else "Native seek without an Orbit request")
                if (!seeking) fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
            }
            MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> {
                if (BuildConfig.FIRE_TV && !nativeRestartSeen) OrbitMpvDiag.log("playback-restart seen prepared=$playbackPrepared")
                nativeRestartSeen = true
                nativeRestartAt = SystemClock.elapsedRealtime()
                if (playbackPrepared) playbackStarted = true
                if (seeking) {
                    if (BuildConfig.FIRE_TV) readFireTvSeekCompletion()
                    else if (MPVLib.getPropertyBoolean("seeking") != true) finishSeek()
                }
                pausedSurfaceRestore?.takeIf { received >= it.restartAfter }?.let {
                    it.pendingRestart = received
                    checkPausedSurfaceClock(it)
                }
                updateInitialBufferWait()
            }
            MpvEvent.MPV_EVENT_END_FILE -> if (!ended) {
                if (BuildConfig.FIRE_TV) {
                    finishFireTvPlayback("end-file")
                } else if (!playbackPrepared || playbackDuration <= 0 || playbackPosition + 2500 < playbackDuration) {
                    fail("mpv could not finish reading this video. Try again or choose another source.")
                } else completed()
            }
        }
    }

    private class PausedSurfaceRestore(val targetMs: Long) {
        @Volatile var active = true
        var restartAfter = Long.MAX_VALUE
        var pendingRestart = 0L
        var checking = false
        var corrected = false
    }

    private fun checkPausedSurfaceClock(restore: PausedSurfaceRestore) {
        if (!attached || restore.checking || restore.pendingRestart < restore.restartAfter) return
        val ipc = fireTvIpc ?: return
        restore.pendingRestart = 0L
        restore.checking = true
        val properties = listOf("current-vo", "vo-configured", "seeking", "pause", "eof-reached", "time-pos")
        ipc.request(properties.map { listOf("get_property", it) }) { replies ->
            if (pausedSurfaceRestore !== restore || owner !== this || !attached) return@request
            restore.checking = false
            val seconds = replies?.get(5)?.optDouble("data") ?: Double.NaN
            if (replies == null || replies[0].opt("data") != "gpu" || replies[1].opt("data") != true ||
                replies[2].opt("data") != false || replies[3].opt("data") != true ||
                replies[4].opt("data") != false || !seconds.isFinite() || seconds < 0) {
                // Another restart can arrive while this read is in flight.
                checkPausedSurfaceClock(restore)
                return@request
            }
            val positionMs = toMillis(seconds)
            if (abs(positionMs - restore.targetMs) <= 100L) {
                finishPausedSurfaceRestore(restore, "position confirmed")
            } else if (restore.corrected || !markerSeekable || restore.targetMs !in 0 until playbackDuration) {
                finishPausedSurfaceRestore(restore, "position differs")
            } else {
                restore.corrected = true
                restore.restartAfter = SystemClock.elapsedRealtimeNanos()
                playbackTrace?.stage("Restoring paused video output · native=$positionMs ms · target=${restore.targetMs} ms")
                // This seek redraws the held frame. It must never update the user's saved position.
                OrbitMediaProvider.seek(streamUri)
                ipc.request(listOf(listOf("seek", restore.targetMs / 1000.0, "absolute+exact")),
                    canDispatch = { restore.active }) { result ->
                    if (pausedSurfaceRestore === restore && result?.first()?.optString("error") != "success") {
                        finishPausedSurfaceRestore(restore, "restore command did not confirm")
                    }
                }
            }
        }
    }

    private fun clearPausedSurfaceRestore() {
        pausedSurfaceRestore?.active = false
        pausedSurfaceRestore = null
        main.removeCallbacks(pausedSurfaceTimeout)
    }

    private fun finishPausedSurfaceRestore(restore: PausedSurfaceRestore, outcome: String) {
        if (pausedSurfaceRestore !== restore) return
        clearPausedSurfaceRestore()
        playbackTrace?.stage("Paused video output · $outcome")
        resumeWhenRequested()
    }

    private fun reportVideoOutput() {
        val trace = playbackTrace ?: return
        if (reportedVideo || playbackPosition <= 0) return
        if (BuildConfig.FIRE_TV) {
            if (!videoOutputReady || videoWidth <= 0 || videoHeight <= 0) return
            trace.videoOutput(videoWidth, videoHeight)
        } else {
            if (MPVLib.getPropertyBoolean("vo-configured") != true) return
            val width = MPVLib.getPropertyInt("video-params/w") ?: return
            val height = MPVLib.getPropertyInt("video-params/h") ?: return
            if (width <= 0 || height <= 0) return
            trace.videoOutput(width, height)
        }
        reportedVideo = true
    }

    private fun prepareFireTvPlayback() {
        if (openingNativeMetadata || playbackPrepared || playbackError != null) return
        if (!visible) {
            openingNativeMetadata = true
            return
        }
        val ipc = fireTvIpc ?: return nativeCommunicationFailed(reason = "metadata: control link missing")
        val attempt = ++metadataAttempt
        openingNativeMetadata = true
        main.postDelayed(nativeMetadataTimeout, 2_500)
        if (prepareFromNativeTimeline()) return
        val properties = listOf("duration", "seekable")
        ipc.request(properties.map { listOf("get_property", it) }) { replies ->
            if (attempt != metadataAttempt || !openingNativeMetadata || playbackError != null || owner !== this) return@request
            // Observations can still confirm readiness within the existing startup deadline.
            if (replies == null) return@request
            val (duration, seekable) = replies
            duration.optDouble("data").takeIf { it.isFinite() && it >= 0 }?.let { playbackDuration = toMillis(it) }
            (seekable.opt("data") as? Boolean)?.let { markerSeekable = it }
            val transition = handoff
            val saved = transition?.position ?: resumePosition
            if (saved > 0) {
                if (playbackDuration <= 0) return@request
                val sameTimeline = transition == null || compatibleTimeline(transition.duration, playbackDuration)
                if (sameTimeline && saved < playbackDuration && !markerSeekable) return@request
            }
            finishFireTvPreparation()
        }
    }

    private fun prepareFromNativeTimeline(): Boolean {
        if (!visible || !openingNativeMetadata || playbackError != null || playbackDuration <= 0L || !markerSeekable) return false
        finishFireTvPreparation()
        return true
    }

    private fun finishFireTvPreparation() {
        openingNativeMetadata = false
        main.removeCallbacks(nativeMetadataTimeout)
        startPreparedPlayback()
        if (!waitingForInitialSeek) requestFireTvPlaybackDetails()
    }

    private fun requestFireTvPlaybackDetails() {
        if (fireTvDetailsRequested || playbackError != null) return
        val ipc = fireTvIpc ?: return
        fireTvDetailsRequested = true
        readTracks()
        ipc.request(listOf(listOf("get_property", "chapter-list"))) { replies ->
            if (owner !== this || playbackError != null) return@request
            nativeChapters = normalizeChapters(replies?.firstOrNull()?.optJSONArray("data"))
            fireTvChaptersReady = true
        }
    }

    private fun startPreparedPlayback() {
        playbackPrepared = true
        if (BuildConfig.FIRE_TV && nativeRestartSeen) playbackStarted = true
        if (BuildConfig.FIRE_TV) armStartupWatchdog() else main.removeCallbacks(timeout)
        watching?.wake()
        videoAudio?.start(VideoAudioPreferences.load(settings))
        val transition = handoff
        if (episodeFileKey != null && transition != null &&
            (transition.duration > 0 || transition.position > 0) &&
            !compatibleEpisodeHandoff(transition, playbackDuration)) {
            episodeFailure = OpenFailure.TIMELINE
            fail("This file has a different timeline.")
            return
        }
        val position = if (transition == null) resumePosition else
            transition.position.takeIf { compatibleTimeline(transition.duration, playbackDuration) } ?: 0L
        if (BuildConfig.FIRE_TV) {
            fireTvProgress.reset(position.takeIf { it in 1 until playbackDuration } ?: 0L, SystemClock.elapsedRealtime())
            playbackPosition = fireTvProgress.checkpoint
        }
        if (position in 1 until playbackDuration) {
            waitingForInitialSeek = true
            seekPlayback(position)
        }
        transition?.let { setPlaybackSpeed(it.speed) }
        if (wantsPlayback && isResumed && !waitingForInitialSeek) setPaused(false)
    }

    private fun updateInitialBufferWait() {
        if (initialCache && playbackPrepared && playbackStarted && !paused && playbackError == null) {
            initialCache = false
            cachePlan?.let { setPlayerProperty("options/cache-pause-wait", it.recoverySeconds.toDouble()) }
        }
    }

    private fun diagState() =
        "startup(${startup.diagState()}) prepared=$playbackPrepared started=$playbackStarted restartSeen=$nativeRestartSeen " +
            "progressing=${playbackProgressing()} paused=$paused visible=$visible attached=$attached seeking=$seeking " +
            "initialSeek=$waitingForInitialSeek pos=${nativePositionMs}ms"

    /** Decode/playback recently progressed: a playback-restart or an advancing time-pos within the last few seconds. */
    private fun playbackProgressing(): Boolean {
        if (!BuildConfig.FIRE_TV || playbackError != null || ended) return false
        val now = SystemClock.elapsedRealtime()
        return (nativeRestartSeen && now - nativeRestartAt <= PROGRESS_WINDOW_MS) ||
            (lastNativeAdvanceAt > 0 && now - lastNativeAdvanceAt <= PROGRESS_WINDOW_MS)
    }

    /** One probe at a time checks whether the control link still answers after a tolerated timeout. */
    private fun scheduleLinkProbe() {
        if (linkProbe != null || released || playbackError != null) return
        val probe = Runnable {
            linkProbe = null
            val ipc = fireTvIpc ?: return@Runnable
            if (released || playbackError != null) return@Runnable
            ipc.requestControl(listOf(listOf("get_property", "time-pos")), retryTimeout = false) { replies, timedOut ->
                if (released || playbackError != null || owner !== this) return@requestControl
                if (replies != null) {
                    if (linkProbeFailures > 0) OrbitMpvDiag.log("link probe ok after $linkProbeFailures failed probe(s)")
                    linkProbeFailures = 0
                    return@requestControl
                }
                linkProbeFailures++
                val progressing = playbackProgressing()
                OrbitMpvDiag.log("link probe failed #$linkProbeFailures timedOut=$timedOut progressing=$progressing ${diagState()}")
                if (progressing && linkProbeFailures < MAX_LINK_PROBE_FAILURES) scheduleLinkProbe()
                else nativeCommunicationFailed(timedOut = timedOut,
                    reason = "link probe failed $linkProbeFailures time(s), progressing=$progressing")
            }
        }
        linkProbe = probe
        main.postDelayed(probe, LINK_PROBE_DELAY_MS)
    }

    private fun cancelLinkProbe() {
        linkProbe?.let(main::removeCallbacks)
        linkProbe = null
        linkProbeFailures = 0
    }

    /**
     * A required command timed out. While playback is progressing, one stray timeout must not raise the
     * dialog: log it, re-send idempotent commands once, and let the link probe decide whether the link is dead.
     * Returns true when the failure was tolerated.
     */
    private fun tolerateStrayTimeout(what: String, timedOut: Boolean, resend: (() -> Unit)? = null): Boolean {
        if (!tolerateFireTvStrayTimeout(BuildConfig.FIRE_TV, timedOut, playbackProgressing())) return false
        OrbitMpvDiag.log("tolerated timeout cmd=$what; playback progressing, link probe scheduled ${diagState()}")
        linkProbeFailures = 0
        scheduleLinkProbe()
        resend?.invoke()
        return true
    }

    private fun nativeCommunicationFailed(rejected: Boolean = false, timedOut: Boolean = false, reason: String = "unspecified") {
        OrbitMpvDiag.log("nativeCommunicationFailed reason=$reason rejected=$rejected timedOut=$timedOut ${diagState()}")
        cancelLinkProbe()
        openingNativeMetadata = false
        main.removeCallbacks(nativeMetadataTimeout)
        fireTvIpc?.close()
        fireTvIpc = null
        fail(if (rejected) "The native video player rejected a playback command. Try opening the video again."
            else "The native video player stopped responding. Reopen the video after the device is responsive.",
            nativeUnresponsive = true, timeoutFailure = timedOut)
    }

    private fun sendFireTvCommand(command: List<Any>, required: Boolean = false) {
        if (playbackError != null) return
        sendFireTvCommand(command, required, retried = false)
    }

    private fun sendFireTvCommand(command: List<Any>, required: Boolean, retried: Boolean) {
        if (playbackError != null) return
        val label = OrbitMpvDiag.describe(listOf(command))
        val ipc = fireTvIpc ?: return nativeCommunicationFailed(reason = "command $label: control link missing")
        val foreground = foregroundGeneration
        ipc.requestControl(listOf(command), retryTimeout = required && visible && !startup.advanced) { replies, timedOut ->
            if (required && (openingNativeMetadata || playbackPrepared)) {
                if (replies == null) {
                    if (visible && foreground == foregroundGeneration &&
                        !tolerateStrayTimeout(label, timedOut, resend = if (!retried && command.firstOrNull() != "seek") {
                            { if (visible && playbackError == null) sendFireTvCommand(command, required = true, retried = true) }
                        } else null)) {
                        nativeCommunicationFailed(timedOut = timedOut,
                            reason = "required command $label failed (timedOut=$timedOut retried=$retried)")
                    }
                } else if (replies.first().optString("error") != "success") {
                    nativeCommunicationFailed(rejected = true, reason = "required command $label rejected")
                }
            }
        }
    }

    private fun setPlayerProperty(name: String, value: Any) {
        if (BuildConfig.FIRE_TV && submitted) {
            sendFireTvCommand(listOf("set_property", name, value), required = name == "pause")
        } else when (value) {
            is Boolean -> MPVLib.setPropertyBoolean(name, value)
            is Int -> MPVLib.setPropertyInt(name, value)
            is Double -> MPVLib.setPropertyDouble(name, value)
            is String -> MPVLib.setPropertyString(name, value)
        }
    }

    private fun readFireTvSeekCompletion() {
        if (!visible || readingSeekCompletion || playbackError != null) return
        val ipc = fireTvIpc ?: return nativeCommunicationFailed(reason = "seek completion: control link missing")
        val generation = seekGeneration
        readingSeekCompletion = true
        val foreground = foregroundGeneration
        ipc.requestControl(listOf(listOf("get_property", "seeking"), listOf("get_property", "time-pos")),
            retryTimeout = waitingForInitialSeek) { replies, timedOut ->
            if (!visible || foreground != foregroundGeneration) return@requestControl
            readingSeekCompletion = false
            if (!seeking || playbackError != null || owner !== this) return@requestControl
            if (generation != seekGeneration) {
                if (SystemClock.elapsedRealtime() >= seekDeadline) readFireTvSeekCompletion()
                return@requestControl
            }
            if (replies == null) {
                if (!tolerateStrayTimeout("seek-completion", timedOut, resend = { readFireTvSeekCompletion() })) {
                    nativeCommunicationFailed(timedOut = timedOut, reason = "seek completion read failed (timedOut=$timedOut)")
                }
                return@requestControl
            }
            val time = replies[1].optDouble("data")
            if (replies[0].opt("data") == false && time.isFinite() && time >= 0 &&
                fireTvProgress.confirmSeek(fireTvSeekTarget, toMillis(time), playbackDuration, SystemClock.elapsedRealtime())) {
                finishSeek(time)
            } else if (SystemClock.elapsedRealtime() >= seekDeadline) {
                if (waitingForInitialSeek && startup.retryInitialSeek()) {
                    seekPlayback(fireTvSeekTarget)
                } else {
                    fail("The video could not finish seeking. Try opening it again.",
                        nativeUnresponsive = true, timeoutFailure = true)
                }
            }
        }
    }

    private fun finishSeek(confirmedSeconds: Double? = null) {
        main.removeCallbacks(seekTimeout)
        val seconds = confirmedSeconds ?: MPVLib.getPropertyDouble("time-pos") ?: playbackPosition / 1000.0
        if (reviewClock && confirmedSeconds != null)
            FireTvReview.seek(fireTvSeekTarget, toMillis(confirmedSeconds), waitingForInitialSeek)
        playbackPosition = if (BuildConfig.FIRE_TV) fireTvProgress.checkpoint else toMillis(seconds)
        seeking = false
        if (waitingForInitialSeek) {
            waitingForInitialSeek = false
            if (wantsPlayback && isResumed) setPaused(false)
            if (BuildConfig.FIRE_TV) requestFireTvPlaybackDetails()
        }
        saveBeforeExit(significant = true)
        host()?.publishVideoTransport()
    }

    private fun setPaused(value: Boolean) {
        if (!nativeReady) return
        if (BuildConfig.FIRE_TV && !value) {
            if (!visible || playbackError != null || !wantsPlayback) return
            armStartupWatchdog()
            if (!attached || pausedSurfaceRestore != null || host()?.requestVideoAudioFocus() != true) {
                retryBlockedStart()
                return
            }
            cancelStartRetry()
            startup.unpauseIssued()
            nativePauseConfirmed = false
            if (paused) fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
        } else if (!value && host()?.requestVideoAudioFocus() == false) return
        setPlayerProperty("pause", value)
        paused = value
        updateReadAhead()
        host()?.publishVideoTransport()
    }

    private fun refreshCachePlan() {
        if (!onlineInput || !isAdded) return
        val updated = VideoBuffering(settings).plan(requireContext())
        if (cachePlan == updated) return
        cachePlan = updated
        setPlayerProperty("options/demuxer-max-bytes", (updated.memoryMiB * 1048576L).toString())
        setPlayerProperty("options/cache-pause-wait",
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
        if (BuildConfig.FIRE_TV) {
            val readahead = if (ahead == 0) 0.0 else 2.0
            val foreground = foregroundGeneration
            fireTvIpc?.requestControl(listOf(listOf("set_property", "options/cache-secs", ahead.toDouble()),
                listOf("set_property", "options/demuxer-readahead-secs", readahead)),
                retryTimeout = visible && !startup.advanced) { replies, timedOut ->
                if (replies == null && playbackPrepared && visible && foreground == foregroundGeneration) {
                    // Read-ahead/cache tuning is not essential: log and carry on.
                    OrbitMpvDiag.log("non-essential command failed cmd=[set_property:options/cache-secs,set_property:options/demuxer-readahead-secs] timedOut=$timedOut; continuing")
                }
            }
        } else {
            setPlayerProperty("options/cache-secs", ahead.toDouble())
            setPlayerProperty("options/demuxer-readahead-secs", if (ahead == 0) 0.0 else 2.0)
        }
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

    internal fun resumeFromAudioFocus() {
        if (!startup.focusReturned() || playbackError != null || ended) return
        wantsPlayback = true
        armStartupWatchdog()
        if (isResumed) resumeWhenRequested()
    }

    internal fun resumePlayback() {
        if (BuildConfig.FIRE_TV) {
            if (playbackError != null) return
            wantsPlayback = true
            armStartupWatchdog()
            if (!startup.canPlayNow(playbackPrepared, visible)) return
        } else if (!playbackPrepared || playbackError != null) return
        if (BuildConfig.FIRE_TV) playbackTrace?.stage("Play accepted · surface=$attached · position=$playbackPosition ms")
        if (ended) seekPlayback(0)
        wantsPlayback = true
        if (!waitingForInitialSeek) setPaused(false)
        saveBeforeExit(significant = true)
    }

    internal fun pausePlayback() {
        host()?.abandonVideoAudioFocus()
        pauseForAudioFocus(transient = false)
    }

    internal fun pauseForAudioFocus(transient: Boolean = true) {
        if (BuildConfig.FIRE_TV) {
            if (transient) startup.focusLost(wantsPlayback) else startup.userPause()
            main.removeCallbacks(retryStart)
            main.removeCallbacks(timeout)
        }
        wantsPlayback = false
        setPaused(true)
        saveBeforeExit(significant = true)
    }

    internal fun seekPlayback(position: Long) {
        if (!nativeReady || !playbackPrepared || playbackDuration <= 0 || playbackError != null) return
        OrbitMediaProvider.seek(streamUri)
        val resumeAfterRestore = pausedSurfaceRestore != null && wantsPlayback
        if (pausedSurfaceRestore != null) clearPausedSurfaceRestore()
        ended = false
        seeking = true
        seekGeneration++
        seekDeadline = SystemClock.elapsedRealtime() + 3_000
        main.removeCallbacks(seekTimeout)
        main.postDelayed(seekTimeout, 3000)
        if (BuildConfig.FIRE_TV) {
            fireTvProgress.discontinuity(SystemClock.elapsedRealtime())
            val playableEnd = playbackDuration - (playbackDuration / 10).coerceIn(1L, 250L)
            fireTvSeekTarget = position.coerceIn(0, playableEnd)
            playbackTrace?.stage("Seek requested · target=$fireTvSeekTarget ms")
            sendFireTvCommand(listOf("seek", fireTvSeekTarget / 1000.0, "absolute+exact"), required = true)
            if (resumeAfterRestore) resumeWhenRequested()
        } else {
            val seconds = position.coerceIn(0, playbackDuration) / 1000.0
            MPVLib.command(arrayOf("seek", seconds.toString(), "absolute+exact"))
        }
    }

    internal fun markerChapters(): org.json.JSONArray {
        val rows = org.json.JSONArray()
        if (!nativeReady || !playbackPrepared) return rows
        if (BuildConfig.FIRE_TV) return nativeChapters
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

    private fun normalizeChapters(chapters: JSONArray?): JSONArray {
        val rows = JSONArray()
        val count = chapters?.length() ?: 0
        if (count !in 1..256) return rows
        for (index in 0 until count) {
            val chapter = chapters?.optJSONObject(index) ?: return JSONArray()
            val seconds = chapter.optDouble("time")
            if (seconds !in -0.1..86400.0) return JSONArray()
            rows.put(JSONObject().put("start", (seconds * 1000).toLong())
                .put("title", chapter.optString("title").takeIf { it.isNotBlank() }?.take(160)))
        }
        return rows
    }

    internal fun setVideoVolume(value: Int) {
        if (audioDetails.encoded) return
        volume = value.coerceIn(0, 100)
        settings.edit().putInt("video-volume", volume).apply()
        if (nativeReady) setPlayerProperty("volume", volume)
    }

    internal fun setPlaybackSpeed(value: Double) {
        if (!nativeReady || !playbackPrepared) return
        speed = value
        setPlayerProperty("speed", value)
        refreshAudioPreferences()
    }

    internal fun refreshAudioPreferences() {
        if (!nativeReady || !playbackPrepared || !isAdded) return
        videoAudio?.refresh(VideoAudioPreferences.load(settings), manualAudioTrack, speed == 1.0)
    }

    private fun readTracks() {
        if (BuildConfig.FIRE_TV) {
            if (playbackError != null) return
            if (readingNativeTracks) {
                nativeTracksChanged = true
                return
            }
            val ipc = fireTvIpc ?: return
            readingNativeTracks = true
            nativeTracksChanged = false
            ipc.request(listOf(listOf("get_property", "track-list"))) { replies ->
                readingNativeTracks = false
                if (replies != null && playbackError == null) receiveTracks(replies.first().optJSONArray("data"))
                if (nativeTracksChanged) readTracks()
            }
            return
        }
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
    }

    private fun receiveTracks(rows: JSONArray?) {
        if (rows == null) return
        tracks = (0 until rows.length().coerceAtMost(128)).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val kind = row.optString("type").takeIf { it == "audio" || it == "sub" } ?: return@mapNotNull null
            val id = row.optInt("id", -1).takeIf { it >= 0 } ?: return@mapNotNull null
            val language = row.optString("lang").takeIf { it.isNotBlank() && it != "und" }
            val title = row.optString("title").takeIf { it.isNotBlank() }?.take(100)
            val languageName = language?.let { Locale.forLanguageTag(it).displayLanguage }
            val label = listOfNotNull(languageName, title).distinct().joinToString(" · ").ifBlank { "Track $id" }
            val externalFile = row.optString("external-filename").takeIf { row.optBoolean("external") && it.isNotBlank() }
            Track(id, kind, label, row.optBoolean("selected"), language, externalFile,
                if (kind == "audio") audioTrackLabels[id] else null)
        }
        host()?.updateTrackAvailability(tracks.isNotEmpty())
        val transfer = handoff
        if (episodeFileKey != null && !restoredSelection && tracks.isNotEmpty() && transfer != null) {
            restoredSelection = true
            transfer.audioLanguage?.let { language ->
                tracks.firstOrNull { it.kind == "audio" && it.language == language }?.let {
                    if (!it.selected) chooseTrack("audio", it.id)
                }
            }
            val external = transfer.externalCaption
            if (external != null) attachSubtitle(external, "Subtitles", transfer.captionLanguage.orEmpty())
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
        setPlayerProperty(if (kind == "audio") "aid" else "sid", id?.toString() ?: "no")
        readTracks()
    }

    internal fun attachSubtitle(path: String, title: String, language: String) {
        if (!nativeReady || !playbackPrepared) return
        val existing = tracks.firstOrNull { it.kind == "sub" && it.externalFile == path }
        if (existing != null) chooseTrack("sub", existing.id)
        else if (BuildConfig.FIRE_TV) sendFireTvCommand(listOf("sub-add", path, "select", title, language))
        else MPVLib.command(arrayOf("sub-add", path, "select", title, language))
    }

    internal fun setSubtitleDelay(tenths: Int) {
        if (nativeReady) setPlayerProperty("sub-delay", tenths / 10.0)
    }

    internal fun applyCaptionAppearance(style: CaptionStyle = CaptionStyle.load(settings)) {
        if (!nativeReady) return
        setPlayerProperty("sub-font-size", style.size * 2.5)
        setPlayerProperty("sub-color", "#%08x".format(Locale.ROOT, style.color))
        setPlayerProperty("sub-back-color", "#%08x".format(Locale.ROOT, style.background))
        setPlayerProperty("sub-border-style", "background-box")
    }

    internal fun useCaptionPosition(controlsVisible: Boolean, position: Int) {
        val ceiling = if (controlsVisible) host()?.playbackCaptionCeiling ?: 83 else 100
        if (nativeReady) setPlayerProperty("sub-pos", minOf(position, ceiling).toDouble())
    }

    internal fun placeSubtitlesAboveControls(visible: Boolean) {
        useCaptionPosition(visible, CaptionStyle.load(settings).position)
    }

    internal fun saveBeforeExit(significant: Boolean = false) {
        if (!playbackPrepared || ended || playbackError != null || !isAdded || resumeKey.isBlank()) return
        if (if (BuildConfig.FIRE_TV) !fireTvProgress.hasVerifiedProgress else seeking) return
        if (positions.getLong("session:$resumeKey", 0L) != revision ||
            playbackPosition !in 0 until playbackDuration) return
        if (playbackPosition != lastSaved) {
            lastSaved = playbackPosition
            positions.edit().putLong(resumeKey, playbackPosition)
                .putLong("updated:$resumeKey", System.currentTimeMillis())
                .putLong("duration:$resumeKey", playbackDuration).remove("watched:$resumeKey")
                .also { edit -> episodeFileKey?.let { edit.putString("source:$resumeKey", it) } }.apply()
        }
        if (significant && reviewClock) FireTvReview.saved(nativePositionMs, lastSaved, playbackDuration)
        val now = android.os.SystemClock.elapsedRealtime()
        if (significant || now - watchSavedAt >= 20_000) {
            watchSavedAt = now
            submitWatching(playbackPosition, playbackDuration, "progress")
        }
    }

    private fun startWatchPlayback(sync: WatchingSync): WatchPlayback? {
        val started = sync.start(watchIdentity)
        return if (episodeFileKey == null) started else host()?.episodeWatchPlayback(started)
    }

    private fun submitWatching(position: Long, duration: Long, status: String) {
        val sync = watching ?: return
        val session = watchSession ?: startWatchPlayback(sync)?.also { watchSession = it }
        sync.checkpoint(session, position, duration, status)
    }

    private fun finishFireTvPlayback(signal: String) {
        if (ended || playbackError != null) return
        val wasRestoring = pausedSurfaceRestore != null
        clearPausedSurfaceRestore()
        val readFailed = playbackTrace?.unresolvedRangeReadFailure == true
        val verified = playbackPrepared && !seeking && !wasRestoring && !readFailed &&
            fireTvProgress.canComplete(playbackDuration, SystemClock.elapsedRealtime())
        playbackTrace?.stage("Native $signal · position=$nativePositionMs ms · checkpoint=$playbackPosition ms " +
            "· duration=$playbackDuration ms · readFailure=$readFailed · verified=$verified")
        if (verified) {
            playbackPosition = playbackDuration
            completed()
        } else {
            fail(if (readFailed) "The TorBox media connection stopped delivering data. Try again or choose another source."
                else "The video ended unexpectedly. Try again or choose another source.")
        }
    }

    private fun completed() {
        if (ended || !isAdded || playbackError != null) return
        ended = true
        if (BuildConfig.FIRE_TV) {
            cancelStartRetry()
            main.removeCallbacks(timeout)
        }
        wantsPlayback = false
        if (positions.getLong("session:$resumeKey", 0L) == revision) {
            positions.edit().remove(resumeKey).remove("updated:$resumeKey")
                .putBoolean("watched:$resumeKey", true).apply()
            if (playbackDuration > 0) submitWatching(playbackDuration, playbackDuration, "watched")
        }
        host()?.episodeCompleted()
        host()?.abandonVideoAudioFocus()
    }

    private fun fail(message: String, nativeUnresponsive: Boolean = false, timeoutFailure: Boolean = false) {
        if (playbackError != null || released || ended) return
        clearPausedSurfaceRestore()
        playbackTrace?.stage("Playback failed · $message")
        saveBeforeExit(significant = episodeFileKey != null)
        if (nativeUnresponsive) episodeFailure = OpenFailure.GLOBAL
        else if (timeoutFailure) episodeFailure = OpenFailure.TIMEOUT
        else playbackTrace?.rangeFailure?.let { episodeFailure = it }
        playbackError = message
        if (BuildConfig.FIRE_TV) cancelStartRetry()
        allowsSourceFallback = if (BuildConfig.FIRE_TV) {
            timedOutBeforeUnpause = startup.timedOutBeforeUnpause(timeoutFailure)
            startup.allowsFallback(timeoutFailure, nativeUnresponsive, playbackStarted)
        } else !nativeUnresponsive
        playbackBuffering = false
        if (!nativeUnresponsive) setPaused(true)
        host()?.abandonVideoAudioFocus()
        main.removeCallbacks(timeout)
        host()?.playbackFailed()
    }

    private fun host() = activity as? PlaybackActivity
    private fun toMillis(seconds: Double) = (seconds * 1000).toLong().coerceAtLeast(0)

    private class FireTvDecoderTimeout : IOException()

    companion object {
        private const val PROGRESS_WINDOW_MS = 5_000L
        private const val LINK_PROBE_DELAY_MS = 1_000L
        private const val MAX_LINK_PROBE_FAILURES = 3
        private var owner: PlaybackVideoFragment? = null
        private val fireTvCodecProbe = FireTvCodecProbe {
            // FFmpeg uses this same enumeration during MediaCodec startup.
            @Suppress("DEPRECATION")
            MediaCodecList.getCodecCount()
        }
    }
}
