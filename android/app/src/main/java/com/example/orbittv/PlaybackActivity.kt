package com.example.orbittv

import android.animation.ValueAnimator
import android.app.AlertDialog
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.os.IBinder
import android.os.SystemClock
import android.media.session.PlaybackState
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.Button
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import androidx.fragment.app.FragmentActivity
import androidx.activity.result.contract.ActivityResultContracts
import java.util.concurrent.Executors

/** Orbit's website-style controls over an embedded mpv surface. */
class PlaybackActivity : FragmentActivity() {
    private var playing = false
    private var seeking = false
    private var tracksOpen = false
    private lateinit var panels: PlaybackPanels
    private lateinit var extrasContext: PlaybackExtrasContext
    private lateinit var markers: PlaybackMarkers
    private lateinit var skipMarkerButton: Button
    private var visibleMarker: PlaybackMarkers.Marker? = null
    internal lateinit var subtitles: PlaybackSubtitles
        private set
    private val subtitlePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && ::subtitles.isInitialized) subtitles.import(uri)
    }

    internal fun pickSubtitle() { subtitlePicker.launch(arrayOf("*/*")) }
    private val playbackGlass by lazy { GlassPreferences(styling).material() }
    private val playerMedia by lazy { PlayerMedia(applicationContext, requireNotNull(media)) }
    private var nextButton: ImageButton? = null
    private var nextEpisode: PlayerEpisode? = null
    private var openingMessage = "Opening video…"
    private var askedToRetry = false
    private var volumeOpen = false
    private var encodedAudio = false
    private var resolvingEpisode = false
    private var episodeRequest: RequestScope? = null
    private val episodeWorker = Executors.newSingleThreadExecutor()
    private lateinit var root: FrameLayout
    private lateinit var chrome: FrameLayout
    private lateinit var transportButton: ImageButton
    private lateinit var tracksButton: ImageButton
    private lateinit var speedButton: ImageButton
    private lateinit var volumeButton: ImageButton
    private lateinit var volumeBar: SeekBar
    private lateinit var elapsed: TextView
    private lateinit var duration: TextView
    private lateinit var status: TextView
    private lateinit var timeline: VideoTimeline
    private val fragment get() =
        supportFragmentManager.findFragmentById(R.id.video_container) as? PlaybackVideoFragment
    private val media get() = intent.getSerializableExtra(playbackMovieExtra, Movie::class.java)
    private val styling by lazy { OrbitLibrary(this).preferences }
    private val accentHue = FloatArray(3)
    private var paintedAccent = 0
    internal val orbitControlAccent: Int
        get() = if (paintedAccent != 0) paintedAccent else OrbitGlass.readableAccent(styling.getInt("accent", OrbitStyle.accent))
    private val hide = Runnable {
        if (playing && !seeking && !tracksOpen && !volumeOpen && !resolvingEpisode && !chrome.hasFocus()) {
            chrome.visibility = View.INVISIBLE
            fragment?.placeSubtitlesAboveControls(false)
        }
    }
    private val ticker = object : Runnable {
        override fun run() {
            updatePlayer()
            if (chrome.visibility == View.VISIBLE) refreshControlAccent()
            root.postDelayed(this, 250)
        }
    }
    private var pluginHistory: OrbitPluginHistory? = null
    private var mediaControls: OrbitAudioService? = null
    private var mediaControlsBound = false
    private val mediaConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            val service = (binder as OrbitAudioService.Connection).playback
            mediaControls = service
            service.attachVideo(this@PlaybackActivity)
            if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED))
                fragment?.resumeWhenRequested()
        }
        override fun onServiceDisconnected(name: ComponentName) { mediaControls = null }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // A process-local claim and its private descriptor cannot be recovered
        // from a saved Fragment. Do not inflate it or start an implicit retry.
        val staleEpisode = savedInstanceState != null && media?.episodeFiles?.isNotEmpty() == true
        super.onCreate(if (staleEpisode) null else savedInstanceState)
        if (staleEpisode) {
            finish()
            return
        }
        pluginHistory = intent.getSerializableExtra(playbackMovieExtra, Movie::class.java)?.pluginPlayback?.let {
            OrbitPluginHistory(applicationContext, it)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.prepareOrbitFullscreen()

        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(FrameLayout(this).apply { id = R.id.video_container }, FrameLayout.LayoutParams(-1, -1))
        chrome = FrameLayout(this)
        root.addView(chrome, FrameLayout.LayoutParams(-1, -1))
        val top = row().apply {
            setPadding(dp(10), dp(10), dp(10), dp(12))
            background = shade(true)
        }
        top.addView(control("Back", OrbitStyle.back) { exitOrFinish() })
        if (media == null) {
            finish()
            return
        }
        extrasContext = PlaybackExtrasContext(requireNotNull(media))
        markers = PlaybackMarkers(this, extrasContext)
        subtitles = PlaybackSubtitles(this, extrasContext, { fragment }) {
            if (::panels.isInitialized) panels.subtitleResultsChanged()
        }
        panels = PlaybackPanels(this, chrome, playerMedia, { fragment }) { open ->
            tracksOpen = open
            revealControls()
        }
        val identity = playerMedia.identity
        val title = media?.title.orEmpty()
        val subtitle = identity?.season?.let {
            listOfNotNull("S$it E${identity.episode}", identity.episodeTitle).joinToString(" · ")
        }
        val labels = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(label(if (subtitle != null) identity.title else title, 17).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            if (subtitle != null) addView(label(subtitle, 13).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
        }
        top.addView(labels, LinearLayout.LayoutParams(0, -2, 1f))
        speedButton = control("Source and quality", OrbitStyle.settings) { panels.sourceSettings() }
        top.addView(speedButton)
        tracksButton = control("Audio and subtitles", OrbitStyle.tracks) { panels.tracks() }
            .apply { visibility = View.GONE }
        top.addView(tracksButton)
        if (identity?.episode != null && identity.season != null) {
            nextButton = control("Next episode", OrbitStyle.next) {
                nextEpisode?.let(::openEpisode)
            }.apply { visibility = View.GONE }
            top.addView(nextButton)
        }
        chrome.addView(top, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        val center = row().apply { gravity = Gravity.CENTER }
        center.addView(control("Rewind 10 seconds", OrbitStyle.rewind, 52) { skip(-10_000) })
        transportButton = control("Play", OrbitStyle.play, 62) { fragment?.togglePlayback(); revealControls() }
            .apply {
                background = buttonBackground(true)
                setImageDrawable(OrbitIcon(OrbitStyle.play, dp(32), Color.BLACK, fill = true))
            }
        center.addView(transportButton, LinearLayout.LayoutParams(dp(62), dp(62)).apply {
            setMargins(dp(17), 0, dp(17), 0)
        })
        center.addView(control("Forward 10 seconds", OrbitStyle.forward, 52) { skip(10_000) })
        chrome.addView(center, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        status = label("Opening video…", 14)
        chrome.addView(status, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER_HORIZONTAL or Gravity.CENTER_VERTICAL).apply {
            topMargin = dp(108)
        })

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(19), dp(16), dp(9))
            background = shade(false)
        }
        timeline = VideoTimeline(this).apply {
            max = 1
            isEnabled = false
            contentDescription = "Video playback position"
            progressTintList = ColorStateList.valueOf(orbitControlAccent)
            thumbTintList = ColorStateList.valueOf(orbitControlAccent)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) {
                    seeking = true
                    revealControls()
                }
                override fun onStopTrackingTouch(bar: SeekBar) {
                    fragment?.seekPlayback(bar.progress.toLong())
                    seeking = false
                    revealControls()
                }
                override fun onProgressChanged(bar: SeekBar, position: Int, user: Boolean) {
                    if (user) {
                        elapsed.text = time(position.toLong())
                        if (!seeking) fragment?.seekPlayback(position.toLong())
                    }
                }
            })
        }
        bottom.addView(timeline, LinearLayout.LayoutParams(-1, dp(40)))
        val footer = FrameLayout(this).apply { minimumHeight = dp(46) }
        elapsed = label("–", 13)
        duration = label("–", 13).apply { id = R.id.video_duration }
        footer.addView(row().apply {
            addView(elapsed)
            addView(label(" / ", 13))
            addView(duration)
        }, FrameLayout.LayoutParams(-2, -1, Gravity.START or Gravity.CENTER_VERTICAL))
        if (identity?.episode != null && identity.season != null) {
            footer.addView(TextView(this).apply {
                text = "Episodes"
                textSize = 14f
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                minimumHeight = dp(44)
                minimumWidth = dp(116)
                isFocusable = true
                background = panelBackground(24)
                setOnClickListener { panels.episodes() }
            }, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        }
        val right = row()
        volumeBar = SeekBar(this).apply {
            max = 100
            contentDescription = "Video volume"
            progressTintList = ColorStateList.valueOf(orbitControlAccent)
            thumbTintList = ColorStateList.valueOf(orbitControlAccent)
            visibility = View.GONE
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(view: SeekBar, value: Int, fromUser: Boolean) {
                    if (fromUser) { fragment?.setVideoVolume(value); updateVolumeIcon(value) }
                }
                override fun onStartTrackingTouch(view: SeekBar) = revealControls()
                override fun onStopTrackingTouch(view: SeekBar) = revealControls()
            })
        }
        right.addView(volumeBar, LinearLayout.LayoutParams(dp(64), dp(44)))
        volumeButton = control("Volume", OrbitStyle.volume, 44) {
            if (encodedAudio) {
                android.widget.Toast.makeText(this, "Adjust volume on your output device.", android.widget.Toast.LENGTH_SHORT).show()
                return@control
            }
            volumeOpen = !volumeOpen
            volumeBar.progress = fragment?.volume ?: 100
            volumeBar.visibility = if (volumeOpen) View.VISIBLE else View.GONE
            revealControls()
        }
        right.addView(volumeButton)
        updateVolumeIcon(styling.getInt("video-volume", 100))
        footer.addView(right, FrameLayout.LayoutParams(-2, -2, Gravity.END or Gravity.CENTER_VERTICAL))
        bottom.addView(footer, LinearLayout.LayoutParams(-1, dp(46)))
        chrome.addView(bottom, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        skipMarkerButton = Button(this).apply {
            visibility = View.GONE
            isAllCaps = false
            minHeight = dp(48)
            setPadding(dp(16), 0, dp(16), 0)
            setTextColor(Color.WHITE)
            background = buttonBackground(false)
            setOnClickListener {
                val player = fragment ?: return@setOnClickListener
                visibleMarker?.let { markers.skip(player, it) }
                visibility = View.GONE
            }
        }
        val skipPosition = FrameLayout.LayoutParams(-2, dp(48), Gravity.END or Gravity.TOP)
        root.addView(skipMarkerButton, skipPosition)

        root.setOnApplyWindowInsetsListener { _, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            chrome.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            skipPosition.topMargin = bars.top + dp(76)
            skipPosition.marginEnd = maxOf(bars.left, bars.right) + dp(16)
            skipMarkerButton.layoutParams = skipPosition
            insets
        }
        setContentView(root)
        root.requestApplyInsets()
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { exitOrFinish() }
        val initial = requireNotNull(media)
        if (initial.episodeFiles.isNotEmpty()) {
            beginEpisode(initial)
        } else if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction().replace(R.id.video_container, PlaybackVideoFragment()).commit()
        }
        mediaControlsBound = bindService(Intent(this, OrbitAudioService::class.java), mediaConnection, Context.BIND_AUTO_CREATE)
        if (nextButton != null) episodeWorker.execute {
            val next = findNext { playerMedia.episodes(it) }
            runOnUiThread {
                if (next == null || nextEpisode != null || isFinishing || isDestroyed) return@runOnUiThread
                nextEpisode = next
                nextButton?.visibility = View.VISIBLE
            }
        }
    }

    override fun onResume() {
        super.onResume()
        window.hideOrbitSystemBars()
        if (isFinishing) return
        root.post(ticker)
        if (attemptStatus?.visibility != View.VISIBLE) revealControls()
    }

    override fun onPause() {
        root.removeCallbacks(ticker)
        root.removeCallbacks(hide)
        fragment?.let { pluginHistory?.update(it.playbackPosition, true, it.playbackPrepared) }
        abandonVideoAudioFocus()
        super.onPause()
    }

    override fun onStop() {
        // No delayed player launch from a backgrounded loading surface.
        if (episodeSession != null && resolvingEpisode && !isFinishing) finish()
        super.onStop()
    }

    override fun onDestroy() {
        if (::subtitles.isInitialized) subtitles.destroy()
        if (::markers.isInitialized) markers.close()
        if (::panels.isInitialized) panels.destroy()
        pluginHistory?.close()
        episodeSession?.cycle?.cancel()
        cancelEpisodeRequest()
        streamRequest?.cancel()
        episodeWorker.shutdownNow()
        mediaControls?.releaseVideo(this)
        if (mediaControlsBound) unbindService(mediaConnection)
        mediaControls = null
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) window.hideOrbitSystemBars()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (episodeSession != null && keyCode == KeyEvent.KEYCODE_MEDIA_STOP) {
            stopFromMediaSession()
            return true
        }
        if (attemptStatus?.visibility == View.VISIBLE && keyCode !in setOf(KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_BACK))
            return super.onKeyDown(keyCode, event)
        return when (keyCode) {
            KeyEvent.KEYCODE_SPACE -> { fragment?.togglePlayback(); revealControls(); true }
            KeyEvent.KEYCODE_ESCAPE -> { exitOrFinish(); true }
            KeyEvent.KEYCODE_M -> {
                fragment?.takeUnless { encodedAudio }?.let { player ->
                    player.setVideoVolume(if (player.volume == 0) 100 else 0)
                    updateVolumeIcon(player.volume)
                }
                true
            }
            KeyEvent.KEYCODE_C -> { panels.tracks(); true }
            KeyEvent.KEYCODE_E -> { panels.episodes(); true }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (chrome.visibility != View.VISIBLE) {
                    revealControls()
                    transportButton.requestFocus()
                    true
                } else super.onKeyDown(keyCode, event)
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }

    private fun updatePlayer() {
        val player = fragment ?: return
        if (player.playbackError != null) playbackFailed()
        val audioDetails = player.audioDetails
        panels.updateAudioDetails(audioDetails)
        if (encodedAudio != audioDetails.encoded) {
            encodedAudio = audioDetails.encoded
            volumeButton.contentDescription = if (encodedAudio) "Volume on output device" else "Volume"
            if (encodedAudio) {
                volumeOpen = false
                volumeBar.visibility = View.GONE
            }
        }
        val isPlaying = player.playbackRunning
        if (playing != isPlaying) {
            playing = isPlaying
            transportButton.setImageDrawable(OrbitIcon(if (playing) OrbitStyle.pause else OrbitStyle.play,
                dp(32), Color.BLACK, fill = !playing))
            transportButton.contentDescription = if (playing) "Pause" else "Play"
            revealControls()
        }
        val length = player.playbackDuration
        val position = player.playbackPosition
        visibleMarker = markers.update(player, tracksOpen || resolvingEpisode || seeking)
        skipMarkerButton.visibility = if (visibleMarker == null) View.GONE else View.VISIBLE
        visibleMarker?.let { updateLabel(skipMarkerButton, if (it.kind == "intro") "Skip intro" else "Skip credits") }
        mediaControls?.videoChanged(this)
        pluginHistory?.update(position, !isPlaying, player.playbackPrepared)
        if (!seeking && chrome.visibility == View.VISIBLE) {
            val size = length.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
            if (timeline.max != size) timeline.max = size
            timeline.isEnabled = length > 0
            if (timeline.progress.toLong() != position && length > 0) {
                timeline.progress = position.coerceIn(0, size.toLong()).toInt()
            }
            player.refreshBufferedRanges()
            val ranges = player.bufferedRanges ?: listOfNotNull(
                BufferedVideoRange(position, player.bufferedPosition).takeIf { it.end > it.start })
            timeline.showBuffered(ranges, length)
            updateLabel(elapsed, if (length > 0) time(position) else "–")
            updateLabel(duration, if (length > 0) time(length) else "–")
        }
        val message = when {
            resolvingEpisode -> openingMessage
            player.playbackError != null -> "Video unavailable"
            player.playbackBuffering -> "Buffering…"
            !player.playbackPrepared -> "Opening video…"
            else -> ""
        }
        updateLabel(status, message)
        status.visibility = if (message.isBlank()) View.INVISIBLE else View.VISIBLE
    }

    internal fun requestVideoAudioFocus() = mediaControls?.requestVideoFocus(this) == true
    internal fun abandonVideoAudioFocus() { mediaControls?.abandonVideoFocus(this) }
    internal fun publishVideoTransport() { mediaControls?.videoChanged(this) }
    internal fun requestsVideoAudio() = fragment?.videoAudioRequested == true
    private fun setPendingPause(paused: Boolean) {
        val session = episodeSession ?: return
        if (resolvingEpisode && fragment == null)
            session.handoff = session.handoff?.copy(paused = paused) ?: VideoHandoff(0L, 0L, paused, 1.0)
    }
    internal fun resumeFromMediaSession() { fragment?.resumePlayback() ?: setPendingPause(false) }
    internal fun pauseFromMediaSession() { fragment?.pausePlayback() ?: setPendingPause(true) }
    internal fun pauseFromAudioFocus() { fragment?.pauseForAudioFocus() ?: setPendingPause(true) }
    internal fun stopFromMediaSession() {
        fragment?.pausePlayback()
        finish()
    }
    internal fun seekFromMediaSession(position: Long) { fragment?.seekPlayback(position) }

    internal fun videoTransport(): VideoTransportState {
        val movie = media
        val player = fragment
        val state = when {
            player?.playbackError != null -> PlaybackState.STATE_ERROR
            player?.videoAudioRequested == true && (!player.playbackPrepared || player.playbackBuffering) ->
                PlaybackState.STATE_BUFFERING
            player?.playbackRunning == true -> PlaybackState.STATE_PLAYING
            player?.playbackPrepared == true -> PlaybackState.STATE_PAUSED
            else -> PlaybackState.STATE_BUFFERING
        }
        val episode = movie?.identity?.let { identity ->
            if (identity.season != null && identity.episode != null)
                "S${identity.season} E${identity.episode}" else ""
        }.orEmpty()
        return VideoTransportState(movie?.title ?: "Orbit video", episode, player?.playbackDuration ?: -1L,
            player?.playbackPosition ?: 0L,
            if (state == PlaybackState.STATE_PLAYING) player?.speed?.toFloat() ?: 1f else 0f,
            state, player?.playbackPrepared == true && player.playbackDuration > 0)
    }

    internal fun toggleControls() {
        if (panels.open) panels.close()
        else if (volumeOpen) {
            volumeOpen = false
            volumeBar.visibility = View.GONE
            revealControls()
        } else if (chrome.visibility == View.VISIBLE && !resolvingEpisode &&
            fragment?.let { it.playbackPrepared && !it.playbackBuffering && it.playbackError == null } == true) {
            chrome.visibility = View.INVISIBLE
            fragment?.placeSubtitlesAboveControls(false)
        } else revealControls()
    }

    internal fun updateTrackAvailability(available: Boolean) {
        tracksButton.visibility = if (available || fragment?.playbackPrepared == true) View.VISIBLE else View.GONE
        if (::subtitles.isInitialized) subtitles.tracksChanged()
    }

    private fun updateVolumeIcon(value: Int) {
        volumeButton.setImageDrawable(OrbitIcon(if (value == 0) OrbitStyle.mutedVolume else OrbitStyle.volume, dp(22), Color.WHITE))
    }

    internal fun episodeCatalogueChanged(season: Int, entries: List<PlayerEpisode>) {
        val show = playerMedia.identity ?: return
        if (season == show.season) {
            val next = entries.firstOrNull { it.playable && it.currentNumber > (show.episode ?: 0) }
            if (next != null) {
                nextEpisode = next
                nextButton?.visibility = View.VISIBLE
            }
        }
    }

    private fun findNext(list: (Int) -> List<PlayerEpisode>): PlayerEpisode? {
        val show = playerMedia.identity ?: return null
        val season = show.season ?: return null
        val number = show.episode ?: return null
        return playerMedia.seasons().asSequence().filter { it >= season }.mapNotNull { value ->
            list(value).firstOrNull { it.playable && (value != season || it.currentNumber > number) }
        }.firstOrNull()
    }

    internal fun episodeCompleted() {
        if (!styling.getBoolean("player-auto-next", false) || playerMedia.identity?.episode == null ||
            resolvingEpisode || isFinishing || isDestroyed) return
        openResolved("Opening next episode…", automatic = true) { scope ->
            val next = findNext { season ->
                val metadata = runCatching { playerMedia.seasonMetadata(season, scope) }.getOrDefault(emptyList())
                scope.check()
                playerMedia.episodes(season, metadata)
            } ?: return@openResolved null
            resolveEpisode(next, scope)
        }
    }

    internal fun openEpisode(episode: PlayerEpisode) {
        openResolved("Finding source…") { scope ->
            resolveEpisode(episode, scope) ?: throw ProviderFailure("No playable copy of this episode was found in your library.")
        }
    }

    private fun resolveEpisode(episode: PlayerEpisode, scope: RequestScope): Movie? {
        val result = PlaybackLookup(applicationContext, scope).openBest(episode.identity)
        if (result.outcome == SourceLookupOutcome.CHOOSE_FILE) throw ChooseFile(episode.identity, result.candidates)
        val opened = result.opened ?: run {
            val message = result.notices.firstOrNull()
            if (message != null) throw ProviderFailure(message)
            return null
        }
        scope.check()
        opened.episodeRequest?.let { return it }
        OrbitLibrary(applicationContext).let { library ->
            library.add(listOf(opened.entry))
            library.played(opened.entry)
        }
        return Movie(title = episode.identity.title, videoUrl = opened.uri, resumeSource = opened.entry.uri,
            identity = episode.identity, releaseName = opened.entry.originalName, sourceOptions = opened.alternatives)
    }

    internal fun switchSource(source: PlayerSource) {
        val current = media ?: return
        val session = episodeSession
        if (session != null && !source.cachedReference) {
            val target = session.target
            val id = source.entry.playbackIdentity() ?: return
            val match = target.playMatch(id) ?: return
            val file = session.request.episodeFiles.firstOrNull { it.locator == source.entry.uri }
                ?: EpisodeFile(source.entry.uri, source.entry.originalName, id, match == PlayMatch.VERIFIED)
            val select = {
                fragment?.let(session::retain)
                beginEpisode(current.copy(rememberedEpisodeFile = null, episodeFiles = listOf(file) + session.request.episodeFiles.filter { it.key != file.key },
                    sourceKey = file.locator, handoff = session.handoff))
            }
            if (file.verified) select()
            else AlertDialog.Builder(this).setTitle("Confirm playback source")
                .setMessage("Does this file match ${target.match.display}?\n\n${file.name}")
                .setPositiveButton("Play this file") { _, _ -> select() }.setNegativeButton("Cancel", null).showOrbitDialog()
            return
        }
        if (session != null) fragment?.let(session::retain)
        openResolved("Opening source…", preservePlaybackSettings = true) { scope ->
            val opened = if (source.cachedReference) {
                val identity = playerMedia.identity ?: throw ProviderFailure("This cached reference needs a verified title.")
                PlaybackLookup(applicationContext, scope).openCachedMagnet(identity, source.entry.uri)
            } else OpenedVideo(source.entry, playerMedia.resolve(source.entry, scope))
            opened.episodeRequest?.let { selected ->
                val other = current.episodeFiles.filterNot { file -> selected.episodeFiles.any { it.key == file.key } }
                return@openResolved selected.copy(episodeFiles = selected.episodeFiles + other,
                    resumeSource = current.resumeSource, handoff = session?.handoff)
            }
            val previous = playerMedia.currentSource
            val alternatives = listOf(PlaybackSourceOption(previous, current.releaseName.orEmpty(),
                resolutionTag(current.releaseName.orEmpty()))) + current.sourceOptions.filter { it.locator != source.entry.uri }
            current.copy(videoUrl = opened.uri, sourceKey = opened.entry.uri, releaseName = opened.entry.originalName,
                sourceOptions = alternatives.distinctBy { it.locator }.take(20), resumeSource = current.resumeSource ?: previous,
                startupFallbackTried = true)
        }
    }

    private fun openResolved(
        message: String,
        automatic: Boolean = false,
        preservePlaybackSettings: Boolean = false,
        failureAction: (() -> Unit)? = null,
        resolve: (RequestScope) -> Movie?,
    ) {
        val scope = RequestScope()
        episodeRequest?.cancel()
        episodeRequest = scope
        resolvingEpisode = true
        openingMessage = message
        panels.close()
        revealControls()
        episodeWorker.execute {
            val result = runCatching { resolve(scope) }
            runOnUiThread {
                if (episodeRequest !== scope || isDestroyed || isFinishing) return@runOnUiThread
                resolvingEpisode = false
                // A resolved TorBox descriptor owns its scope until mpv closes the stream.
                episodeRequest = null
                result.onSuccess { movie ->
                    if (movie != null) {
                        if (movie.episodeFiles.isNotEmpty() && preservePlaybackSettings && episodeSession != null) {
                            fragment?.let { episodeSession?.retain(it) }
                            beginEpisode(movie.copy(handoff = episodeSession?.handoff))
                            return@runOnUiThread
                        }
                        val video = fragment
                        val handoff = video?.takeIf { preservePlaybackSettings }?.let {
                            val sameFile = movie.sourceKey == playerMedia.currentSource
                            VideoHandoff(if (sameFile) it.playbackPosition else 0L, it.playbackDuration,
                                !it.playbackRunning, it.speed)
                        }
                        replaceVideo(movie.copy(handoff = handoff ?: movie.handoff))
                    }
                }.onFailure {
                    if (it is ChooseFile) {
                        val choice = it
                        AlertDialog.Builder(this).setTitle("Choose a file")
                            .setItems(choice.files.map { file -> file.entry.originalName.ifBlank { file.entry.title } }.toTypedArray()) { _, index ->
                                openResolved("Opening source…") { request ->
                                    val file = PlaybackLookup(applicationContext, request)
                                        .selected(choice.target, choice.files[index], choice.files)
                                    file.episodeRequest ?: Movie(title = choice.target.title, videoUrl = file.uri, resumeSource = file.entry.uri,
                                        identity = choice.target, releaseName = file.entry.originalName)
                                }
                            }.setNegativeButton("Cancel", null).showOrbitDialog()
                    } else if (failureAction != null) failureAction()
                    else if (!automatic) AlertDialog.Builder(this)
                        .setMessage((it as? ProviderFailure)?.message ?: "Orbit could not open this source.")
                        .setPositiveButton("Close", null).showOrbitDialog()
                }
                revealControls()
            }
        }
    }

    private fun revealControls() {
        if (attemptStatus?.visibility == View.VISIBLE) return
        if (chrome.visibility != View.VISIBLE) {
            chrome.visibility = View.VISIBLE
            fragment?.placeSubtitlesAboveControls(true)
        }
        root.removeCallbacks(hide)
        refreshControlAccent()
        if (playing && !seeking && !tracksOpen && !volumeOpen) root.postDelayed(hide, 3000)
    }

    private fun refreshControlAccent() {
        val base = styling.getInt("accent", OrbitStyle.accent)
        val cycling = styling.getBoolean("cycle-rgb", false) && !styling.getBoolean("reduced-motion", false) &&
            ValueAnimator.areAnimatorsEnabled()
        val next = OrbitGlass.readableAccent(if (cycling) {
            OrbitStyle.cycledAccent(base, SystemClock.elapsedRealtime() / 1000.0, accentHue)
        } else base)
        if (next == paintedAccent) return
        paintedAccent = next
        val tint = ColorStateList.valueOf(next)
        timeline.progressTintList = tint
        timeline.thumbTintList = tint
        volumeBar.progressTintList = tint
        volumeBar.thumbTintList = tint
        panels.updateAccent(next)
    }

    internal fun gestureSeek(offset: Long) = skip(offset)

    private fun skip(offset: Long) {
        val player = fragment ?: return
        player.seekPlayback(skipPosition(player.playbackPosition, player.playbackDuration, offset))
        revealControls()
    }

    // The Activity, transport owner and loading surface survive every attempt. Only
    // its released mpv fragment and per-file subtitle/marker state are replaced.
    private var episodeSession: AndroidEpisodeSession? = null
    private var episodeWatch: WatchPlayback? = null

    // A replacement fragment must share the sequence and last checkpoint of the
    // original episode. A sign-out or account change must never reuse the old owner.
    internal fun episodeWatchPlayback(started: WatchPlayback?): WatchPlayback? {
        if (episodeSession == null) return started
        return continuingEpisodeWatch(episodeWatch, started).also { episodeWatch = it }
    }
    private var streamRequest: RequestScope? = null
    private var attemptStatus: LinearLayout? = null

    private fun cancelEpisodeRequest() {
        val scope = episodeRequest ?: return
        episodeRequest = null
        scope.cancel()
    }

    private fun beginEpisode(movie: Movie) {
        cancelEpisodeRequest()
        episodeSession?.cycle?.cancel()
        val session = AndroidEpisodeSession(applicationContext, movie)
        episodeSession = session
        openNextFile(session)
    }

    private fun releaseEpisodeStream() {
        seeking = false
        skipMarkerButton.visibility = View.GONE
        val player = fragment
        if (player != null) {
            player.releasePlayback()
            supportFragmentManager.beginTransaction().remove(player).commitNow()
        }
        streamRequest?.cancel()
        streamRequest = null
    }

    private fun openNextFile(session: AndroidEpisodeSession) {
        if (isDestroyed || isFinishing || episodeSession !== session) return
        if (supportFragmentManager.isStateSaved) { finish(); return }
        releaseEpisodeStream()
        val attempt = session.next()
        if (attempt == null) {
            resolvingEpisode = false
            attemptStatus?.visibility = View.GONE
            showEpisodeFailure(session)
            return
        }
        val scope = RequestScope()
        episodeRequest = scope
        resolvingEpisode = true
        askedToRetry = false
        openingMessage = if (attempt.first) "Opening video…" else "Trying next source…"
        panels.close()
        volumeOpen = false
        volumeBar.visibility = View.GONE
        chrome.visibility = View.INVISIBLE
        val strip = attemptStatus ?: row().also { box ->
            box.addView(label("", 16))
            box.addView(Button(this).apply {
                text = "Cancel"
                setOnClickListener { finish() }
            }, LinearLayout.LayoutParams(-2, dp(48)).apply { marginStart = dp(16) })
            root.addView(box, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER).apply { topMargin = dp(70) })
            attemptStatus = box
        }
        (strip.getChildAt(0) as TextView).text = openingMessage
        strip.visibility = View.VISIBLE
        strip.getChildAt(1).requestFocus()
        val trace = PlaybackDiagnostics.begin(session.target)
        scope.playbackTrace = trace
        trace.stage("Episode source ${attempt.ordinal} · ${session.cycle.reasons}")
        episodeWorker.execute {
            val result = runCatching { scope.limitSearch(40_000) { session.resolve(scope, attempt).also { scope.check() } } }
            runOnUiThread {
                if (episodeRequest !== scope || session !== episodeSession || !session.cycle.owns(attempt) ||
                    isFinishing || isDestroyed || supportFragmentManager.isStateSaved) {
                    scope.cancel()
                    return@runOnUiThread
                }
                episodeRequest = null
                result.onSuccess { uri ->
                    streamRequest = scope
                    val opened = session.opened(attempt, uri)
                    intent.putExtra(playbackMovieExtra, opened)
                    playerMedia.movie = opened
                    markers.close()
                    subtitles.destroy()
                    extrasContext = PlaybackExtrasContext(opened)
                    markers = PlaybackMarkers(this, extrasContext)
                    subtitles = PlaybackSubtitles(this, extrasContext, { fragment }) { panels.subtitleResultsChanged() }
                    resolvingEpisode = false
                    strip.visibility = View.GONE
                    revealControls()
                    supportFragmentManager.beginTransaction().replace(R.id.video_container, PlaybackVideoFragment()).commitNow()
                }.onFailure { failure ->
                    scope.cancel()
                    if (failure is java.util.concurrent.CancellationException || failure is InterruptedException) {
                        finish()
                        return@onFailure
                    }
                    val reason = openFailure(failure)
                    trace.stage("Source rejected · ${reason.label}")
                    if (session.cycle.fail(attempt, reason)) openNextFile(session)
                }
            }
        }
    }

    private fun showEpisodeFailure(session: AndroidEpisodeSession) {
        val reason = session.cycle.reasons.ifBlank { "No eligible files remain." }
        AlertDialog.Builder(this).setTitle("No source could play this episode").setMessage(reason)
            .setPositiveButton("Retry") { _, _ ->
                beginEpisode(session.request.copy(handoff = session.handoff, resumeSource = media?.resumeSource))
            }
            .setNeutralButton("Choose source") { _, _ ->
                val files = session.request.episodeFiles
                AlertDialog.Builder(this).setTitle("Choose source")
                    .setItems(files.map { it.name.ifBlank { "Saved file" } }.toTypedArray()) { _, index ->
                        val file = files[index]
                        val choose = {
                            beginEpisode(session.request.copy(episodeFiles = listOf(file), rememberedEpisodeFile = null,
                                sourceKey = file.locator, resumeSource = media?.resumeSource, handoff = session.handoff))
                        }
                        if (file.verified) choose()
                        else AlertDialog.Builder(this).setTitle("Confirm playback source")
                            .setMessage("Does this file match ${session.target.match.display}?\n\n${file.name}")
                            .setPositiveButton("Play this file") { _, _ -> choose() }
                            .setNegativeButton("Back") { _, _ -> finish() }.setOnCancelListener { finish() }.showOrbitDialog()
                    }.setNegativeButton("Back") { _, _ -> finish() }.setOnCancelListener { finish() }.showOrbitDialog()
            }
            .setNegativeButton("Back") { _, _ -> finish() }
            .setOnCancelListener { finish() }.showOrbitDialog()
    }

    override fun finish() {
        episodeSession?.cycle?.cancel()
        cancelEpisodeRequest()
        streamRequest?.cancel()
        super.finish()
    }

    private fun exitOrFinish() {
        if (episodeSession != null && resolvingEpisode) { finish(); return }
        if (panels.open) {
            panels.close()
        } else if (volumeOpen) {
            volumeOpen = false
            volumeBar.visibility = View.GONE
        } else {
            fragment?.saveBeforeExit(significant = true)
            finish()
        }
    }

    internal fun playbackFailed() {
        if (askedToRetry || resolvingEpisode || isFinishing || isDestroyed) return
        val player = fragment ?: return
        val error = player.playbackError ?: return
        askedToRetry = true
        episodeSession?.let { session ->
            val attempt = session.attempt ?: return
            if (!session.cycle.fail(attempt, player.episodeFailure)) return
            session.retain(player)
            resolvingEpisode = true
            openingMessage = "Trying next source…"
            // A failure can arrive during a fragment transaction. Wait for it to exit.
            root.post {
                if (episodeSession === session && fragment === player && episodeRequest == null && !isFinishing)
                    openNextFile(session)
            }
            return
        }
        panels.close()
        revealControls()
        val current = media
        val target = playerMedia.identity
        if (!player.playbackStarted && current != null && target != null && target.episode == null &&
            !current.startupFallbackTried) {
            // A ready alternative was already verified by source selection. Never add a new reference here.
            val alternative = playerMedia.savedSourceOptions(target).firstOrNull {
                !it.cachedReference && it.entry.uri != playerMedia.currentSource
            }
            if (alternative != null) {
                val handoff = VideoHandoff(0L, 0L, current.handoff?.paused == true, player.speed)
                openResolved("Opening another verified source…", failureAction = { showPlaybackFailure(error) }) { scope ->
                    val resolved = playerMedia.resolve(alternative.entry, scope)
                    current.copy(videoUrl = resolved, sourceKey = alternative.entry.uri,
                        resumeSource = alternative.entry.uri, releaseName = alternative.entry.originalName,
                        handoff = handoff, startupFallbackTried = true)
                }
                return
            }
        }
        showPlaybackFailure(error)
    }

    private fun showPlaybackFailure(error: String) {
        AlertDialog.Builder(this).setTitle("Video unavailable").setMessage(error)
            .setPositiveButton("Try again") { _, _ -> retryVideo() }
            .setNeutralButton("Choose source") { _, _ -> panels.sourceSettings() }
            .setNegativeButton("Back") { _, _ -> finish() }
            .setOnCancelListener { finish() }.showOrbitDialog()
    }

    private fun retryVideo() {
        val current = media ?: return
        val movie = current.copy(handoff = fragment?.takeIf { it.playbackPrepared }?.let {
            VideoHandoff(it.playbackPosition, it.playbackDuration, paused = false, it.speed)
        } ?: current.handoff)
        val ref = TorBoxRef.parse(playerMedia.currentSource)
        if (ref == null) {
            replaceVideo(movie)
            return
        }
        val scope = RequestScope()
        episodeRequest?.cancel()
        episodeRequest = scope
        resolvingEpisode = true
        revealControls()
        // Retry the current member through the same offline, metered and fresh identity checks as Play.
        val entry = MediaEntry(ref.toString(), movie.title.orEmpty(), false,
            originalName = movie.releaseName.orEmpty(), videoIdentity = playerMedia.identity)
        episodeWorker.execute {
            val result = runCatching { resolveVideo(applicationContext, entry, scope) }
            runOnUiThread {
                if (isDestroyed || isFinishing || episodeRequest !== scope) return@runOnUiThread
                resolvingEpisode = false
                episodeRequest = null
                result.onSuccess { uri ->
                    replaceVideo(movie.copy(videoUrl = uri))
                }.onFailure { failure ->
                    AlertDialog.Builder(this).setMessage((failure as? ProviderFailure)?.message
                        ?: "Orbit could not reopen this source.")
                        .setPositiveButton("Back") { _, _ -> finish() }.showOrbitDialog()
                }
            }
        }
    }

    private fun replaceVideo(movie: Movie) {
        fragment?.releasePlayback()
        startActivity(Intent(this, PlaybackActivity::class.java).putExtra(playbackMovieExtra, movie))
        finish()
    }

    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun dp(value: Int) = (value * resources.displayMetrics.density + .5f).toInt()
    private fun label(value: String, size: Int) = TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(Color.WHITE)
    }
    private fun updateLabel(view: TextView, value: String) {
        if (view.text.toString() != value) view.text = value
    }
    private fun time(position: Long): String {
        val seconds = position.coerceAtLeast(0) / 1000
        return "%d:%02d".format(seconds / 60, seconds % 60)
    }
    private fun panelBackground(radius: Int, selected: Boolean = false, focus: Boolean = false) =
        playbackGlass.fallbackSurface(this, GlassRole.PLAYBACK, orbitControlAccent).apply {
            cornerRadius = dp(radius).toFloat()
            if (selected) setColor(0xf0303139.toInt())
            if (focus || selected) setStroke(dp(if (focus) 2 else 1), if (focus) Color.WHITE else 0x45ffffff)
        }

    private fun buttonBackground(primary: Boolean = false) = StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if (primary) Color.WHITE else 0xdd242426.toInt())
            setStroke(dp(2), if (primary) styling.getInt("accent", OrbitStyle.accent) else Color.WHITE)
        })
        addState(intArrayOf(), playbackGlass.fallbackSurface(this@PlaybackActivity, GlassRole.CONTROL, orbitControlAccent).apply {
            shape = GradientDrawable.OVAL
            if (primary) setColor(0xfff4f4f4.toInt())
        })
    }
    private fun control(name: String, vector: String, size: Int = 46, click: () -> Unit) =
        ImageButton(this).apply {
            contentDescription = name
            isFocusable = true
            background = buttonBackground()
            scaleType = android.widget.ImageView.ScaleType.CENTER
            val seekButton = vector == OrbitStyle.rewind || vector == OrbitStyle.forward
            setImageDrawable(OrbitIcon(vector, dp(if (size > 56 || seekButton) 32 else 22), Color.WHITE,
                number = "10".takeIf { seekButton }))
            layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
            setOnClickListener { click() }
        }

    private fun shade(top: Boolean) = GradientDrawable(
        if (top) GradientDrawable.Orientation.TOP_BOTTOM else GradientDrawable.Orientation.BOTTOM_TOP,
        intArrayOf(0xe6000000.toInt(), Color.TRANSPARENT)
    )
}
