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
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.StateListDrawable
import android.media.AudioManager
import android.os.Build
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
import android.widget.ImageView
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
    internal val playbackGlass by lazy {
        val material = GlassPreferences(styling).material()
        tvColors?.let { material.copy(tvTintStrength = it.tintStrength / 100f) } ?: material
    }
    private val playerMedia by lazy { PlayerMedia(applicationContext, requireNotNull(media)) }
    private var nextButton: ImageButton? = null
    private var nextEpisode: PlayerEpisode? = null
    private var upNext = FireTvUpNext()
    private var upNextCard: FireTvUpNextCard? = null
    private var catalogueRequest: RequestScope? = null
    private var checkedCatalogue = false
    private var localNextPending = false
    private var openingMessage = "Opening video…"
    private var askedToRetry = false
    private var volumeOpen = false
    private var encodedAudio = false
    private var resolvingEpisode = false
    private var episodeRequest: RequestScope? = null
    private val episodeWorker = Executors.newSingleThreadExecutor()
    private lateinit var root: FrameLayout
    private lateinit var chrome: FrameLayout
    private val television by lazy { isOrbitTelevision() }
    internal val tvPlayerLayout get() = BuildConfig.FIRE_TV && television
    private val tvColors by lazy { if (tvPlayerLayout) TvColorSettings.read(styling) else null }
    private var tvTitlePlate: View? = null
    private var tvTransportSlab: LinearLayout? = null
    private var tvEpisodesButton: TextView? = null
    private var transportButton: ImageButton? = null
    private var tvTransportFeedback: ImageView? = null
    private var tvLoadingIndicator: FireTvLoadingIndicator? = null
    private var tvSeekPreview: FireTvSeekPreview? = null
    private var tvSeekReadout: FireTvSeekReadout? = null
    private val tvTransport = FireTvTransport()
    private var tvRevealPress: RemotePress? = null

    private data class RemotePress(val key: Int, val device: Int, val started: Long) {
        fun matches(event: KeyEvent) =
            key == event.keyCode && device == event.deviceId && started == event.downTime
    }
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
    private val media get() = intent.orbitPlaybackMovie()
    private val styling by lazy { OrbitLibrary(this).preferences }
    private val accentHue = FloatArray(3)
    private var paintedAccent = 0
    private var paintedGlassAccent: Int? = null
    internal val orbitControlAccent: Int
        get() = if (paintedAccent != 0) paintedAccent else OrbitGlass.readableAccent(
            tvColors?.fixedAccent ?: styling.getInt("accent", OrbitStyle.accent))
    internal val playbackCaptionCeiling: Int
        get() {
            val slab = tvTransportSlab ?: return 83
            if (root.height == 0 || slab.height == 0) return 83
            val clearHeight = root.height - chrome.paddingBottom - slab.height - dp(12)
            return (clearHeight * 100 / root.height).coerceIn(50, 83)
        }
    internal val playerMotionAllowed
        get() = !styling.getBoolean("reduced-motion", false) && ValueAnimator.areAnimatorsEnabled()
    private val hide = Runnable {
        if (canAutoHideControls() && (television || !chrome.hasFocus())) hideControls()
    }
    private val hideTransportFeedback = Runnable { tvTransportFeedback?.visibility = View.INVISIBLE }
    private val hideSeekReadout = Runnable { clearTvSeekReadout() }
    private val ticker = object : Runnable {
        override fun run() {
            updatePlayer()
            if (chrome.visibility == View.VISIBLE || tvSeekPreview?.isShown == true ||
                tvLoadingIndicator?.isShown == true) refreshControlAccent()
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

    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base.orbitTvUiContext())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (tvPlayerLayout) volumeControlStream = AudioManager.STREAM_MUSIC
        pluginHistory = media?.pluginPlayback?.let {
            OrbitPluginHistory(applicationContext, it)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.prepareOrbitFullscreen()

        root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            if (television) isFocusableInTouchMode = true
        }
        root.addView(FrameLayout(this).apply { id = R.id.video_container }, FrameLayout.LayoutParams(-1, -1))
        chrome = FrameLayout(this).apply {
            if (television) visibility = View.INVISIBLE
        }
        root.addView(chrome, FrameLayout.LayoutParams(-1, -1))
        val top = row().apply {
            if (tvPlayerLayout) setPadding(dp(7), dp(5), dp(7), 0)
            else setPadding(dp(10), dp(10), dp(10), dp(12))
            if (!tvPlayerLayout) background = shade(true)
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
            if (open) {
                clearTvSeekReadout()
                upNext.suspendClock()
                upNextCard?.hide(root)
            }
            revealControls()
        }
        val identity = playerMedia.identity
        val title = media?.title.orEmpty()
        val subtitle = identity?.season?.let {
            val number = if (tvPlayerLayout) {
                identity.episode?.let { episode -> "S%02dE%02d".format(java.util.Locale.ROOT, it, episode) }
                    ?: if (it == 0) "Specials" else "Season $it"
            } else "S$it E${identity.episode}"
            listOfNotNull(number, identity.episodeTitle).joinToString(" · ")
        }
        val labels = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            if (tvPlayerLayout) {
                background = playbackGlassSurface(GlassRole.PLAYBACK, 18)
                setPadding(dp(13), dp(6), dp(15), dp(7))
                addView(row().apply {
                    addView(orbitBrandMark(this@PlaybackActivity), LinearLayout.LayoutParams(dp(17), dp(17)))
                    addView(label("ORBIT", 10).apply {
                        setTextColor(OrbitStyle.muted)
                        letterSpacing = .18f
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) })
                }, LinearLayout.LayoutParams(-2, -2).apply { bottomMargin = dp(2) })
            }
            // Both metadata lines contribute their natural width to the floating plate.
            val metadataWidth = if (tvPlayerLayout) -2 else -1
            addView(label(if (subtitle != null) identity.title else title, if (tvPlayerLayout) 22 else 17).apply {
                if (tvPlayerLayout) setTypeface(typeface, android.graphics.Typeface.BOLD)
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(metadataWidth, -2))
            if (subtitle != null) addView(label(subtitle, 13).apply {
                if (tvPlayerLayout) setTextColor(0xffdce7eb.toInt())
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(metadataWidth, -2))
        }
        if (tvPlayerLayout) {
            tvTitlePlate = labels
            top.addView(FrameLayout(this).apply {
                addView(labels, FrameLayout.LayoutParams(-2, -2, Gravity.START or Gravity.CENTER_VERTICAL))
            }, LinearLayout.LayoutParams(0, -2, 1f).apply {
                marginStart = dp(7)
                marginEnd = dp(9)
            })
        } else top.addView(labels, LinearLayout.LayoutParams(0, -2, 1f))
        speedButton = control(if (tvPlayerLayout) "Source and speed" else "Source and quality",
            OrbitStyle.settings) { panels.sourceSettings() }
        top.addView(speedButton)
        tracksButton = control("Audio and subtitles", OrbitStyle.tracks) { panels.tracks() }
            .apply {
                visibility = View.GONE
                if (tvPlayerLayout) (layoutParams as LinearLayout.LayoutParams).marginStart = dp(5)
            }
        top.addView(tracksButton)
        if (identity?.episode != null && identity.season != null) {
            nextButton = control("Next episode", OrbitStyle.next) {
                nextEpisode?.let { openEpisode(it) }
            }.apply {
                visibility = View.GONE
                if (tvPlayerLayout) (layoutParams as LinearLayout.LayoutParams).marginStart = dp(5)
            }
            top.addView(nextButton)
        }
        chrome.addView(top, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        if (television) {
            tvTransportFeedback = ImageView(this).apply {
                visibility = View.INVISIBLE
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                scaleType = ImageView.ScaleType.CENTER
                background = if (tvPlayerLayout) playbackGlassSurface(GlassRole.PLAYBACK, 31, tinted = false)
                else GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(0xb0000000.toInt())
                }
            }.also { root.addView(it, FrameLayout.LayoutParams(dp(62), dp(62), Gravity.CENTER)) }
        } else {
            val center = row().apply { gravity = Gravity.CENTER }
            center.addView(control("Rewind 10 seconds", OrbitStyle.rewind, 52) { skip(-10_000) })
            val transport = control("Play", OrbitStyle.play, 62) { fragment?.togglePlayback(); revealControls() }
                .apply {
                    background = buttonBackground(true)
                    setImageDrawable(OrbitIcon(OrbitStyle.play, dp(32), Color.BLACK, fill = true))
                }
            transportButton = transport
            center.addView(transport, LinearLayout.LayoutParams(dp(62), dp(62)).apply {
                setMargins(dp(17), 0, dp(17), 0)
            })
            center.addView(control("Forward 10 seconds", OrbitStyle.forward, 52) { skip(10_000) })
            chrome.addView(center, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        }
        if (tvPlayerLayout) {
            tvLoadingIndicator = FireTvLoadingIndicator(this).also {
                // The native surface stays below the indicator and interactive panels stay above it.
                root.addView(it, 1, FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER))
            }
            tvSeekPreview = FireTvSeekPreview(this).apply {
                background = playbackGlassSurface(GlassRole.PLAYBACK, 18)
            }.also {
                root.addView(it, FrameLayout.LayoutParams(dp(342), -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
            }
        } else {
            status = label("Opening video…", 14)
            chrome.addView(status, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER).apply {
                topMargin = dp(108)
            })
        }

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            if (tvPlayerLayout) {
                setPadding(dp(12), dp(2), dp(12), dp(2))
                background = playbackGlassSurface(GlassRole.PLAYBACK, 22)
            } else {
                setPadding(dp(16), dp(19), dp(16), dp(9))
                background = shade(false)
            }
        }
        timeline = VideoTimeline(this).apply {
            max = 1
            isEnabled = false
            contentDescription = "Video playback position"
            if (tvPlayerLayout) {
                showOrbitTvFocus(8)
                (progressDrawable as? LayerDrawable)?.let { track ->
                    for (layer in 0 until track.numberOfLayers) {
                        track.setLayerHeight(layer, dp(3))
                        track.setLayerGravity(layer, Gravity.CENTER_VERTICAL or Gravity.FILL_HORIZONTAL)
                    }
                }
                thumb = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.WHITE)
                    setSize(dp(9), dp(9))
                }
            }
            progressTintList = ColorStateList.valueOf(orbitControlAccent)
            thumbTintList = ColorStateList.valueOf(orbitControlAccent)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) {
                    seeking = true
                    revealControls()
                }
                override fun onStopTrackingTouch(bar: SeekBar) {
                    if (tvPlayerLayout) seekTelevisionTo(bar.progress.toLong()) else fragment?.seekPlayback(bar.progress.toLong())
                    seeking = false
                    revealControls()
                }
                override fun onProgressChanged(bar: SeekBar, position: Int, user: Boolean) {
                    if (user) {
                        elapsed.text = time(position.toLong())
                        if (!seeking) {
                            if (tvPlayerLayout) seekTelevisionTo(position.toLong()) else fragment?.seekPlayback(position.toLong())
                        }
                    }
                }
            })
        }
        val wideTvFooter = tvPlayerLayout && resources.configuration.screenWidthDp >= 640
        val inlineBar = if (wideTvFooter) row() else null
        if (inlineBar == null) bottom.addView(timeline, LinearLayout.LayoutParams(-1, dp(if (tvPlayerLayout) 26 else 40)))
        val footer = FrameLayout(this).apply { minimumHeight = dp(46) }
        elapsed = label("–", 13).apply {
            if (tvPlayerLayout) fontFeatureSettings = "'tnum'"
        }
        duration = label("–", 13).apply {
            id = R.id.video_duration
            if (tvPlayerLayout) {
                setTextColor(0xffdce7eb.toInt())
                fontFeatureSettings = "'tnum'"
            }
        }
        if (tvPlayerLayout) {
            if (inlineBar != null) {
                inlineBar.addView(tvTransportRow())
                inlineBar.addView(elapsed, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(10) })
                inlineBar.addView(timeline, LinearLayout.LayoutParams(0, -1, 1f))
                inlineBar.addView(duration, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(9) })
            } else {
                bottom.addView(row().apply {
                    setPadding(dp(9), 0, dp(9), 0)
                    addView(elapsed, LinearLayout.LayoutParams(0, -2, 1f))
                    addView(duration)
                }, LinearLayout.LayoutParams(-1, -2))
                footer.addView(tvTransportRow(), FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
            }
            tvTransportSlab = bottom
        } else {
            footer.addView(row().apply {
                addView(elapsed)
                addView(label(" / ", 13))
                addView(duration)
            }, FrameLayout.LayoutParams(-2, -1, Gravity.START or Gravity.CENTER_VERTICAL))
        }
        if (identity?.episode != null && identity.season != null) {
            val episodes = TextView(this).apply {
                text = "Episodes"
                textSize = 14f
                setTextColor(if (tvPlayerLayout) orbitControlAccent else Color.WHITE)
                gravity = Gravity.CENTER
                minimumHeight = dp(if (tvPlayerLayout) 36 else 44)
                minimumWidth = dp(116)
                isFocusable = true
                if (tvPlayerLayout) {
                    background = playbackGlassSurface(GlassRole.CONTROL, 13, tinted = false)
                    showOrbitTvFocus(13)
                    tvEpisodesButton = this
                } else background = panelBackground(24)
                setOnClickListener { panels.episodes() }
            }
            if (!tvPlayerLayout) footer.addView(episodes, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        }
        val right = when {
            !tvPlayerLayout -> row().also(::addVolumeControls)
            wideTvFooter -> tvEpisodesButton
            else -> null
        }
        if (inlineBar != null) {
            right?.let { inlineBar.addView(it) }
            bottom.addView(inlineBar, LinearLayout.LayoutParams(-1, dp(46)))
        } else {
            right?.let { footer.addView(it, FrameLayout.LayoutParams(-2, -2, Gravity.END or Gravity.CENTER_VERTICAL)) }
            bottom.addView(footer, LinearLayout.LayoutParams(-1, dp(46)))
        }
        if (!wideTvFooter) tvEpisodesButton?.let { episodes ->
            bottom.addView(episodes, LinearLayout.LayoutParams(-2, -2).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            })
        }
        chrome.addView(bottom, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply {
            if (tvPlayerLayout) {
                leftMargin = dp(7)
                rightMargin = dp(7)
                bottomMargin = dp(4)
            }
        })
        skipMarkerButton = Button(this).apply {
            visibility = View.GONE
            isAllCaps = false
            minHeight = dp(48)
            setPadding(dp(16), 0, dp(16), 0)
            setTextColor(Color.WHITE)
            if (tvPlayerLayout) {
                background = playbackGlassSurface(GlassRole.PLAYBACK, 17, tinted = false)
                showOrbitTvFocus(17)
            } else background = buttonBackground(false)
            setOnClickListener {
                val player = fragment ?: return@setOnClickListener
                visibleMarker?.let { markers.skip(player, it) }
                if (tvPlayerLayout) returnMarkerFocus()
                visibility = View.GONE
            }
        }
        if (tvPlayerLayout && nextButton != null) {
            savedInstanceState?.let {
                upNext = FireTvUpNext(it.getBoolean("up-next-dismissed"),
                    it.getBoolean("up-next-ended"), it.getLong("up-next-elapsed"))
            }
            upNextCard = FireTvUpNextCard(this, ::advanceUpNext, ::cancelUpNext).also {
                root.addView(it, FrameLayout.LayoutParams(dp(316), -2, Gravity.BOTTOM or Gravity.END))
            }
        }
        val skipPosition = FrameLayout.LayoutParams(-2, dp(48),
            Gravity.END or (if (tvPlayerLayout) Gravity.BOTTOM else Gravity.TOP))
        fun positionSkipButton() {
            if (tvPlayerLayout) {
                skipPosition.bottomMargin = chrome.paddingBottom + bottom.height + dp(12)
            } else skipPosition.topMargin = chrome.paddingTop + dp(76)
            skipPosition.marginEnd = maxOf(chrome.paddingLeft, chrome.paddingRight) + dp(16)
            skipMarkerButton.layoutParams = skipPosition
            upNextCard?.let { card ->
                val layout = card.layoutParams as FrameLayout.LayoutParams
                layout.bottomMargin = skipPosition.bottomMargin
                layout.marginEnd = skipPosition.marginEnd
                layout.width = minOf(dp(316), (resources.displayMetrics.widthPixels - 2 * layout.marginEnd).coerceAtLeast(1))
                card.layoutParams = layout
            }
        }
        root.addView(skipMarkerButton, skipPosition)
        if (tvPlayerLayout) bottom.addOnLayoutChangeListener { _, _, topEdge, _, bottomEdge, _, oldTop, _, oldBottom ->
            if (bottomEdge - topEdge != oldBottom - oldTop) {
                positionSkipButton()
                if (chrome.visibility == View.VISIBLE && !panels.open) fragment?.placeSubtitlesAboveControls(true)
            }
        }

        root.setOnApplyWindowInsetsListener { _, insets ->
            val bars = orbitTvSafeInsets(insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()))
            chrome.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            tvSeekPreview?.let { preview ->
                val layout = preview.layoutParams as FrameLayout.LayoutParams
                val width = minOf(dp(342), (resources.displayMetrics.widthPixels - bars.left - bars.right - dp(24)).coerceAtLeast(1))
                val margin = bars.bottom + dp(22)
                if (layout.width != width || layout.bottomMargin != margin) {
                    layout.width = width
                    layout.bottomMargin = margin
                    preview.layoutParams = layout
                }
            }
            positionSkipButton()
            insets
        }
        setContentView(root)
        root.requestApplyInsets()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { exitOrFinish() }
        }
        val initial = requireNotNull(media)
        if (BuildConfig.FIRE_TV && initial.episodeFiles.isNotEmpty()) {
            if (savedInstanceState == null) beginEpisode(initial)
            else if (fragment == null) { finish(); return }
        } else if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction().replace(R.id.video_container, PlaybackVideoFragment()).commit()
        }
        mediaControlsBound = bindService(Intent(this, OrbitAudioService::class.java), mediaConnection, Context.BIND_AUTO_CREATE)
        localNextPending = upNextCard != null
        if (nextButton != null) episodeWorker.execute {
            val next = runCatching { findNext { playerMedia.episodes(it) } }.getOrNull()
            runOnUiThread {
                localNextPending = false
                if (next == null || isFinishing || isDestroyed) return@runOnUiThread
                if (!tvPlayerLayout && nextEpisode != null) return@runOnUiThread
                val show = playerMedia.identity ?: return@runOnUiThread
                nextEpisode = if (tvPlayerLayout) preferredNext(show, nextEpisode, next) else next
                if (nextEpisode != null) nextButton?.visibility = View.VISIBLE
            }
        }
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() = exitOrFinish()

    override fun onResume() {
        super.onResume()
        window.hideOrbitSystemBars()
        if (isFinishing) return
        root.post(ticker)
        if (!television) revealControls()
        else if (chrome.visibility == View.VISIBLE) scheduleControlHide()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        if (upNextCard != null) {
            outState.putBoolean("up-next-dismissed", upNext.dismissed)
            outState.putBoolean("up-next-ended", upNext.verifiedEnd)
            outState.putLong("up-next-elapsed", upNext.elapsed)
        }
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        if (attemptStatus?.isShown == true && !isFinishing) finish()
        upNext.suspendClock()
        root.removeCallbacks(ticker)
        root.removeCallbacks(hide)
        root.removeCallbacks(hideTransportFeedback)
        tvRevealPress = null
        tvTransport.cancelSeek()
        tvTransportFeedback?.visibility = View.INVISIBLE
        tvLoadingIndicator?.showStatus(null)
        clearTvSeekReadout()
        fragment?.let { pluginHistory?.update(it.playbackPosition, true, it.playbackPrepared) }
        abandonVideoAudioFocus()
        super.onPause()
    }

    override fun onDestroy() {
        if (::subtitles.isInitialized) subtitles.destroy()
        if (::markers.isInitialized) markers.close()
        if (::panels.isInitialized) panels.destroy()
        pluginHistory?.close()
        cancelEpisodeRequest()
        catalogueRequest?.cancel()
        episodeSession?.cycle?.cancel()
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

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (episodeSession != null && event.keyCode == KeyEvent.KEYCODE_MEDIA_STOP) {
            if (event.action == KeyEvent.ACTION_DOWN) stopFromMediaSession()
            return true
        }
        if (attemptStatus?.isShown == true) return super.dispatchKeyEvent(event)
        if (!television || !::timeline.isInitialized) return super.dispatchKeyEvent(event)
        val down = event.action == KeyEvent.ACTION_DOWN
        val tap = down && event.repeatCount == 0
        val hidden = chrome.visibility != View.VISIBLE
        if (!hidden && down) scheduleControlHide()
        when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                if (tap) when (event.keyCode) {
                    KeyEvent.KEYCODE_MEDIA_PLAY -> setTvPlayback(true)
                    KeyEvent.KEYCODE_MEDIA_PAUSE -> setTvPlayback(false)
                    else -> toggleTvPlayback()
                }
                return true
            }
        }
        if (tvPlayerLayout) return handleFireTvInput(event, hidden, down, tap) || super.dispatchKeyEvent(event)

        when (event.keyCode) {
            KeyEvent.KEYCODE_MENU -> {
                if (tap) {
                    if (hidden) revealTvControls() else toggleControls()
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> if (hidden) {
                if (tap) revealTvControls()
                return true
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> if (hidden || currentFocus === timeline) {
                if (tap) {
                    if (hidden) revealTvControls()
                    val step = styling.videoSeekStepMillis()
                    seekOnTelevision(if (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -step else step)
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER ->
                if (hidden || currentFocus === timeline || currentFocus === root) {
                    if (tap) toggleTvPlayback()
                    return true
                }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun handleFireTvInput(event: KeyEvent, hidden: Boolean, down: Boolean, tap: Boolean): Boolean {
        val key = event.keyCode
        if (tvRevealPress?.matches(event) == true) {
            if (!down) tvRevealPress = null
            return true
        }
        val select = key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER ||
            key == KeyEvent.KEYCODE_NUMPAD_ENTER
        when (key) {
            KeyEvent.KEYCODE_MENU -> {
                if (tap) toggleControls()
                return true
            }
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                // MediaSession retains the events Android sends directly to the active session.
                if (down && styling.getBoolean("external-media-controls", true))
                    seekTvStep(backward = key == KeyEvent.KEYCODE_MEDIA_REWIND)
                return true
            }
        }
        val card = upNextCard?.takeIf { it.isShown }
        if (card != null && (card.hasFocus() || hidden)) {
            if (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (tap) (if (key == KeyEvent.KEYCODE_DPAD_LEFT) card.playNow else card.cancelButton).requestFocus()
                return true
            }
            if (select) {
                if (tap) {
                    tvRevealPress = RemotePress(key, event.deviceId, event.downTime)
                    (if (card.cancelButton.hasFocus()) card.cancelButton else card.playNow).performClick()
                }
                return true
            }
            if (!hidden && key == KeyEvent.KEYCODE_DPAD_DOWN) {
                if (tap) timeline.requestFocus()
                return true
            }
        }
        if (hiddenIntroSelect(hidden, select, skipMarkerButton.isShown, visibleMarker?.kind)) {
            if (tap) {
                tvRevealPress = RemotePress(key, event.deviceId, event.downTime)
                skipMarkerButton.performClick()
            }
            return true
        }
        if (hidden && (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (down && !resolvingEpisode && fragment?.playbackError == null) {
                seekTvStep(backward = key == KeyEvent.KEYCODE_DPAD_LEFT)
            }
            return true
        }
        if (hidden || (!tracksOpen && currentFocus === root && select)) {
            if (select || key == KeyEvent.KEYCODE_DPAD_UP || key == KeyEvent.KEYCODE_DPAD_DOWN) {
                if (tap) {
                    // The reveal owns this gesture, including its repeats and release.
                    tvRevealPress = RemotePress(key, event.deviceId, event.downTime)
                    revealTvControls(focusTransport = true)
                }
                return true
            }
            return false
        }
        // Keep the standard focused-view click for a fresh Select on a visible control.
        if (select && down && event.repeatCount > 0) return true
        if (tracksOpen) return false
        val focused = currentFocus
        if (focused === timeline && (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (down) seekTvStep(backward = key == KeyEvent.KEYCODE_DPAD_LEFT)
            return true
        }
        if (focused === timeline && select) return true
        if (!down || (key != KeyEvent.KEYCODE_DPAD_UP && key != KeyEvent.KEYCODE_DPAD_DOWN)) return false
        val up = key == KeyEvent.KEYCODE_DPAD_UP
        val target = when {
            focused === timeline -> if (up) {
                card?.playNow ?: if (skipMarkerButton.isShown) skipMarkerButton else tvTrackMenuButton()
            } else transportButton
            focused === transportButton && up -> if (timeline.isEnabled) timeline else tvTrackMenuButton()
            focused === skipMarkerButton && up -> tvTrackMenuButton()
            focused === skipMarkerButton -> timeline.takeIf { it.isEnabled } ?: transportButton
            else -> null
        }
        return target?.requestFocus() == true
    }

    private fun tvTrackMenuButton() = if (tracksButton.isShown) tracksButton else speedButton

    private fun seekTvStep(backward: Boolean) {
        revealTvSeekControls()
        val step = styling.videoSeekStepMillis()
        seekOnTelevision(if (backward) -step else step)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        return when (keyCode) {
            KeyEvent.KEYCODE_SPACE -> {
                if (television) {
                    if (event.repeatCount == 0) toggleTvPlayback()
                } else {
                    fragment?.togglePlayback()
                    revealControls()
                }
                true
            }
            KeyEvent.KEYCODE_ESCAPE -> { exitOrFinish(); true }
            KeyEvent.KEYCODE_M -> {
                if (tvPlayerLayout) return super.onKeyDown(keyCode, event)
                fragment?.takeUnless { encodedAudio }?.let { player ->
                    player.setVideoVolume(if (player.volume == 0) 100 else 0)
                    updateVolumeIcon(player.volume)
                }
                true
            }
            KeyEvent.KEYCODE_C -> { panels.tracks(); true }
            KeyEvent.KEYCODE_E -> { panels.episodes(); true }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (!television && chrome.visibility != View.VISIBLE) {
                    revealControls()
                    transportButton?.requestFocus()
                    true
                } else super.onKeyDown(keyCode, event)
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }

    private fun updatePlayer() {
        val player = fragment
        tvLoadingIndicator?.let { indicator ->
            val opening = fireTvVideoLoading(
                prepared = player?.playbackPrepared == true,
                started = player?.playbackStarted == true,
                buffering = player?.playbackBuffering == true,
                playRequested = player?.videoAudioRequested == true,
                failed = player?.playbackError != null,
                openingSource = openingMessage.takeIf { resolvingEpisode },
            )
            indicator.showStatus(opening, playerMotionAllowed)
            if (opening != null) {
                indicator.setAccent(orbitControlAccent)
                tvTransportFeedback?.visibility = View.INVISIBLE
            }
        }
        if (player == null) return
        if (player.playbackError != null) playbackFailed()
        val audioDetails = player.audioDetails
        panels.updateAudioDetails(audioDetails)
        if (!tvPlayerLayout && encodedAudio != audioDetails.encoded) {
            encodedAudio = audioDetails.encoded
            volumeButton.contentDescription = if (encodedAudio) "Volume on output device" else "Volume"
            if (encodedAudio) collapseVolumeControl()
        }
        val isPlaying = player.playbackRunning
        val pauseAction = if (tvPlayerLayout) player.videoAudioRequested else isPlaying
        if (playing != pauseAction) {
            playing = pauseAction
            transportButton?.setImageDrawable(OrbitIcon(if (playing) OrbitStyle.pause else OrbitStyle.play,
                dp(if (tvPlayerLayout) 26 else 32), if (tvPlayerLayout) Color.WHITE else Color.BLACK, fill = !playing))
            transportButton?.contentDescription = if (playing) "Pause" else "Play"
            if (!television) revealControls()
        }
        val length = player.playbackDuration
        val position = player.playbackPosition
        visibleMarker = markers.update(player, tracksOpen || resolvingEpisode || seeking)
        if (tvPlayerLayout) updateUpNext(player)
        val showMarker = visibleMarker != null && upNextCard?.isShown != true &&
            (!television || chrome.visibility == View.VISIBLE || (tvPlayerLayout && visibleMarker?.kind == "intro"))
        if (!showMarker && tvPlayerLayout && skipMarkerButton.hasFocus()) {
            returnMarkerFocus()
        }
        skipMarkerButton.visibility = if (showMarker) View.VISIBLE else View.GONE
        visibleMarker?.let { updateLabel(skipMarkerButton, if (it.kind == "intro") "Skip intro" else "Skip credits") }
        mediaControls?.videoChanged(this)
        pluginHistory?.update(position, !isPlaying, player.playbackPrepared)
        if (!player.markerSeekInProgress) tvTransport.cancelSeek()
        if (!seeking && chrome.visibility == View.VISIBLE) {
            val size = length.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
            if (timeline.max != size) timeline.max = size
            if (television) {
                val step = styling.videoSeekStepMillis().toInt()
                if (timeline.keyProgressIncrement != step) timeline.keyProgressIncrement = step
            }
            timeline.isEnabled = length > 0
            val shownPosition = tvTransport.pendingMs ?: position
            if (timeline.progress.toLong() != shownPosition && length > 0) {
                timeline.progress = shownPosition.coerceIn(0, size.toLong()).toInt()
            }
            player.refreshBufferedRanges()
            val ranges = player.bufferedRanges ?: listOfNotNull(
                BufferedVideoRange(position, player.bufferedPosition).takeIf { it.end > it.start })
            timeline.showBuffered(ranges, length)
            updateVideoTimes(shownPosition, length)
        }
        if (!tvPlayerLayout) {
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
    }

    internal fun requestVideoAudioFocus() = mediaControls?.requestVideoFocus(this) == true
    internal fun abandonVideoAudioFocus() { mediaControls?.abandonVideoFocus(this) }
    internal fun publishVideoTransport() { mediaControls?.videoChanged(this) }
    internal fun requestsVideoAudio() = fragment?.videoAudioRequested == true
    internal fun resumeFromMediaSession(userInitiated: Boolean) {
        if (television && userInitiated) setTvPlayback(true, fromSession = true) else fragment?.resumePlayback()
    }
    internal fun pauseFromMediaSession(userInitiated: Boolean) {
        if (television && userInitiated) setTvPlayback(false, fromSession = true) else fragment?.pausePlayback()
    }
    internal fun resumeFromAudioFocus() { fragment?.resumeFromAudioFocus() }

    internal fun showPausedStart() {
        if (isFinishing || isDestroyed) return
        tvLoadingIndicator?.showStatus(null)
        revealTvControls(focusTransport = true)
        android.widget.Toast.makeText(this, "Video paused. Press Play to try again.", android.widget.Toast.LENGTH_SHORT).show()
    }

    internal fun pauseFromAudioFocus() { fragment?.pauseForAudioFocus() }
    internal fun stopFromMediaSession() {
        fragment?.pausePlayback()
        finish()
    }
    internal fun skipFromMediaSession(offset: Long) {
        if (!tvPlayerLayout) {
            seekFromMediaSession((videoTransport().position + offset).coerceAtLeast(0))
            return
        }
        if (isFinishing || isDestroyed || resolvingEpisode ||
            !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return
        revealTvSeekControls()
        seekOnTelevision(offset)
    }

    internal fun seekFromMediaSession(position: Long) {
        if (tvPlayerLayout) {
            revealTvSeekControls()
            seekTelevisionTo(position)
        } else fragment?.seekPlayback(position)
    }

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
            collapseVolumeControl()
            revealControls()
        } else if (chrome.visibility == View.VISIBLE && !resolvingEpisode &&
            fragment?.let { it.playbackPrepared && !it.playbackBuffering && it.playbackError == null } == true) {
            hideControls()
        } else if (television) revealTvControls(focusTransport = tvPlayerLayout)
        else revealControls()
    }

    internal fun updateTrackAvailability(available: Boolean) {
        tracksButton.visibility = if (available || fragment?.playbackPrepared == true) View.VISIBLE else View.GONE
        if (::subtitles.isInitialized) subtitles.tracksChanged()
    }

    private fun addVolumeControls(controls: LinearLayout) {
        volumeBar = SeekBar(this).apply {
            max = 100
            contentDescription = "Video volume"
            progressTintList = ColorStateList.valueOf(orbitControlAccent)
            thumbTintList = ColorStateList.valueOf(orbitControlAccent)
            visibility = View.GONE
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(view: SeekBar, value: Int, fromUser: Boolean) {
                    if (fromUser) {
                        fragment?.setVideoVolume(value)
                        updateVolumeIcon(value)
                    }
                }
                override fun onStartTrackingTouch(view: SeekBar) = revealControls()
                override fun onStopTrackingTouch(view: SeekBar) = revealControls()
            })
        }
        controls.addView(volumeBar, LinearLayout.LayoutParams(dp(64), dp(44)))
        volumeButton = control("Volume", OrbitStyle.volume, 44) {
            if (encodedAudio) {
                android.widget.Toast.makeText(this, "Adjust volume on your output device.", android.widget.Toast.LENGTH_SHORT).show()
                return@control
            }
            if (volumeOpen) collapseVolumeControl() else {
                volumeOpen = true
                volumeBar.progress = fragment?.volume ?: 100
                volumeBar.visibility = View.VISIBLE
            }
            revealControls()
        }
        controls.addView(volumeButton)
        updateVolumeIcon(styling.getInt("video-volume", 100))
    }

    private fun updateVolumeIcon(value: Int) {
        volumeButton.setImageDrawable(OrbitIcon(if (value == 0) OrbitStyle.mutedVolume else OrbitStyle.volume, dp(22), Color.WHITE))
    }

    private fun collapseVolumeControl() {
        volumeOpen = false
        volumeBar.visibility = View.GONE
    }

    internal fun episodeCatalogueChanged(season: Int, entries: List<PlayerEpisode>) {
        val show = playerMedia.identity ?: return
        if (season == show.season) {
            val next = entries.firstOrNull { it.playable && it.currentNumber > (show.episode ?: 0) }
            if (next != null) {
                nextEpisode = if (tvPlayerLayout) preferredNext(show, nextEpisode, next) else next
                if (nextEpisode != null) nextButton?.visibility = View.VISIBLE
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

    private fun findNextWithMetadata(scope: RequestScope) = findNext { season ->
        val metadata = runCatching { playerMedia.seasonMetadata(season, scope) }.getOrDefault(emptyList())
        scope.check()
        playerMedia.episodes(season, metadata)
    }

    // Fill gaps in the local episode list with the existing EOF catalogue lookup.
    // No media is resolved until the viewer or the countdown requests it.
    private fun checkNextCatalogue() {
        if (checkedCatalogue) return
        checkedCatalogue = true
        val show = playerMedia.identity ?: return
        val local = nextEpisode
        if (local != null && local.identity.season == show.season &&
            local.currentNumber == (show.episode ?: 0) + 1) return
        if (!playerMedia.canLoadMetadata()) return
        val scope = RequestScope()
        catalogueRequest = scope
        episodeWorker.execute {
            val next = runCatching { findNextWithMetadata(scope) }.getOrNull()
            runOnUiThread {
                if (scope !== catalogueRequest || isFinishing || isDestroyed) return@runOnUiThread
                catalogueRequest = null
                if (next != null) {
                    nextEpisode = preferredNext(show, nextEpisode, next)
                    if (nextEpisode != null) nextButton?.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun updateUpNext(player: PlaybackVideoFragment) {
        val card = upNextCard ?: return
        if (upNext.dismissed || upNext.advancing) return
        // After recreation a completed episode may have a paused, zero-position
        // fragment because completion cleared its resume point. Only a seek/replay leaves EOF.
        if (upNext.verifiedEnd && (tvTransport.pendingMs != null ||
            (player.playbackRunning && player.playbackPosition < player.playbackDuration))) {
            upNext.leftEnd()
        }
        if (!player.playbackPrepared || player.playbackError != null || resolvingEpisode ||
            seeking || player.markerSeekInProgress || tracksOpen || isFinishing) {
            card.hide(root)
            upNext.suspendClock()
            return
        }
        val start = creditsStartMs(player.playbackDuration, player.markerSeekable, markers.creditsStart(),
            styling.getInt("player-up-next-lead", 45))
        val position = if (upNext.verifiedEnd) player.playbackDuration else player.playbackPosition
        if (start != null && position >= start - 30_000L) checkNextCatalogue()
        val next = nextEpisode
        val pending = localNextPending || catalogueRequest != null
        if (start == null || next == null || pending || position < start) {
            card.hide(root)
            if (start != null && position < start) upNext.resetClock() else upNext.suspendClock()
            if (upNext.verifiedEnd && styling.getBoolean("player-auto-next", false) &&
                upNext.claimAtEnd(cardEligible = start != null && next != null, lookupPending = pending)) {
                openNextAtEnd(advance = upNext)
            }
            return
        }
        val remaining = upNext.countdown(SystemClock.elapsedRealtime(), styling.getInt("player-up-next-countdown", 10),
            styling.getBoolean("player-auto-next", false),
            hasWindowFocus() && (upNext.verifiedEnd || (player.playbackRunning && !player.playbackBuffering)))
        if (remaining == 0) advanceUpNext()
        else card.show(next, remaining, chrome.visibility != View.VISIBLE && !chrome.hasFocus())
    }

    private fun cancelUpNext() {
        upNext.cancel()
        upNextCard?.hide(root)
    }

    private fun advanceUpNext() {
        val next = nextEpisode ?: return
        val player = fragment ?: return
        if (resolvingEpisode || isFinishing || isDestroyed || player.playbackError != null || !upNext.claimAdvance()) return
        player.saveBeforeExit(significant = true)
        openEpisode(next, advance = upNext)
    }

    internal fun episodeCompleted() {
        // The foreground ticker decides eligibility once any temporary blockers clear.
        if (upNextCard != null) {
            upNext.reachedEnd()
            return
        }
        if (!styling.getBoolean("player-auto-next", false) || playerMedia.identity?.episode == null ||
            resolvingEpisode || isFinishing || isDestroyed) return
        openNextAtEnd()
    }

    private fun openNextAtEnd(advance: FireTvUpNext? = null) {
        openResolved("Opening next episode…", automatic = true, advance = advance) { scope ->
            val next = findNextWithMetadata(scope) ?: return@openResolved null
            resolveEpisode(next, scope)
        }
    }

    internal fun openEpisode(episode: PlayerEpisode, advance: FireTvUpNext? = null) {
        openResolved("Finding source…", advance = advance) { scope ->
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
                beginEpisode(current.copy(episodeFiles = listOf(file) + session.request.episodeFiles.filter { it.key != file.key },
                    sourceKey = file.locator, handoff = session.handoff))
            }
            if (file.verified) select()
            else AlertDialog.Builder(this).setTitle("Confirm playback source")
                .setMessage("Does this file match ${target.match.display}?\n\n${file.name}")
                .setPositiveButton("Play this file") { _, _ -> select() }.setNegativeButton("Cancel", null).showOrbitDialog()
            return
        }
        if (session != null) fragment?.let(session::retain)
        val switch = FireTvFailureRecovery.SourceSwitch(current, playerMedia.currentSource,
            source.entry.uri, fragment?.playbackError != null)
        openResolved("Opening source…", sourceSwitch = switch) { scope ->
            val opened = if (source.cachedReference) {
                val identity = playerMedia.identity ?: throw ProviderFailure("This cached reference needs a verified title.")
                PlaybackLookup(applicationContext, scope).openCachedMagnet(identity, source.entry.uri)
            } else OpenedVideo(source.entry, playerMedia.resolve(source.entry, scope))
            opened.episodeRequest?.let { selected ->
                val other = current.episodeFiles.filterNot { file -> selected.episodeFiles.any { it.key == file.key } }
                selected.copy(episodeFiles = selected.episodeFiles + other, resumeSource = current.resumeSource)
            } ?: switch.resolved(opened)
        }
    }

    private fun cancelEpisodeRequest() {
        val request = episodeRequest ?: return
        episodeRequest = null
        request.cancel()
        upNext.releaseAdvance()
    }

    private fun openResolved(
        message: String,
        automatic: Boolean = false,
        sourceSwitch: FireTvFailureRecovery.SourceSwitch? = null,
        fallbackError: String? = null,
        advance: FireTvUpNext? = null,
        resolve: (RequestScope) -> Movie?,
    ) {
        upNext.suspendClock()
        upNextCard?.hide(root)
        if (catalogueRequest != null) {
            catalogueRequest?.cancel()
            catalogueRequest = null
            checkedCatalogue = false
        }
        val scope = RequestScope()
        cancelEpisodeRequest()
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
                        val handoff = if (movie.episodeFiles.isNotEmpty() && sourceSwitch != null) episodeSession?.handoff
                            else fragment?.let {
                            sourceSwitch?.handoff(movie, it.playbackPosition, it.playbackDuration, it.speed,
                                it.playbackError != null, it.playbackWanted, it.playbackRunning)
                        }
                        replaceVideo(movie.copy(handoff = handoff ?: movie.handoff), when {
                            fallbackError != null -> "automatic fallback after failure: $fallbackError"
                            sourceSwitch != null -> "source switch"
                            automatic -> "automatic episode advance"
                            advance != null -> "Up Next / next episode advance"
                            else -> "episode or source open"
                        })
                    } else advance?.releaseAdvance()
                }.onFailure {
                    val recovery = FireTvFailureRecovery.recoveryMessage(fallbackError, sourceSwitch, it)
                    if (it !is ChooseFile) advance?.releaseAdvance()
                    if (it is ChooseFile) {
                        val choice = it
                        val cancelRecovery = FireTvFailureRecovery.chooseFileCancelRecovery(
                            fallbackError, sourceSwitch, fragment?.playbackError)
                        var pickerHandled = false
                        // Released exactly once on cancel or dismiss; a selection keeps the claim for the file open.
                        fun releaseChoice() {
                            if (pickerHandled) return
                            pickerHandled = true
                            advance?.releaseAdvance()
                        }
                        fun cancelPicker() {
                            if (!pickerHandled && BuildConfig.FIRE_TV && cancelRecovery != null) {
                                showPlaybackFailure(cancelRecovery)
                            }
                            releaseChoice()
                        }
                        AlertDialog.Builder(this).setTitle("Choose a file")
                            .setItems(choice.files.map { file -> file.entry.originalName.ifBlank { file.entry.title } }.toTypedArray()) { _, index ->
                                // Selection dismisses the picker but transfers its claim to the file open.
                                if (pickerHandled) return@setItems
                                pickerHandled = true
                                val retry = sourceSwitch?.takeIf { it.recovering }
                                openResolved("Opening source…", sourceSwitch = retry, advance = advance) { request ->
                                    val file = PlaybackLookup(applicationContext, request).selected(choice.target, choice.files[index], choice.files)
                                    file.episodeRequest ?: retry?.resolved(file) ?: Movie(title = choice.target.title, videoUrl = file.uri, resumeSource = file.entry.uri,
                                        identity = choice.target, releaseName = file.entry.originalName)
                                }
                            }.setNegativeButton("Cancel") { _, _ -> cancelPicker() }
                            .setOnCancelListener { cancelPicker() }
                            .setOnDismissListener { releaseChoice() }
                            .showOrbitDialog()
                    } else if (recovery != null) showPlaybackFailure(recovery)
                    else if (!automatic) AlertDialog.Builder(this)
                        .setMessage((it as? ProviderFailure)?.message ?: "Orbit could not open this source.")
                        .setPositiveButton("Close", null).showOrbitDialog()
                }
                revealControls()
            }
        }
    }

    private fun revealControls() {
        if (chrome.visibility != View.VISIBLE) {
            chrome.visibility = View.VISIBLE
            fragment?.placeSubtitlesAboveControls(true)
            renderTvSeekReadout()
        }
        refreshControlAccent()
        scheduleControlHide()
    }

    private fun canAutoHideControls() =
        (television || playing) && !seeking && !tracksOpen && !volumeOpen && !resolvingEpisode

    private fun scheduleControlHide() {
        root.removeCallbacks(hide)
        if (canAutoHideControls()) root.postDelayed(hide, FireTvTransport.IDLE_MS)
    }

    private fun returnMarkerFocus() {
        if (chrome.visibility != View.VISIBLE) root.requestFocus()
        else if (!timeline.isEnabled || !timeline.requestFocus()) {
            if (transportButton?.requestFocus() != true) root.requestFocus()
        }
    }

    private fun hideControls() {
        root.removeCallbacks(hide)
        if (television && (chrome.hasFocus() || skipMarkerButton.hasFocus())) root.requestFocus()
        chrome.visibility = View.INVISIBLE
        clearTvSeekReadout()
        if (television && !(tvPlayerLayout && visibleMarker?.kind == "intro")) skipMarkerButton.visibility = View.GONE
        upNextCard?.takeIf { it.isShown && !it.hasFocus() }?.playNow?.requestFocus()
        fragment?.placeSubtitlesAboveControls(false)
    }

    private fun revealTvControls(focusTransport: Boolean = false) {
        revealControls()
        if (focusTransport || !chrome.hasFocus()) {
            timeline.isEnabled = (fragment?.playbackDuration ?: 0) > 0
            if (focusTransport && transportButton?.requestFocus() == true) return
            if (timeline.isEnabled && timeline.requestFocus()) return
            if (!focusTransport && tvPlayerLayout && transportButton?.requestFocus() == true) return
            speedButton.requestFocus()
        }
    }

    private fun revealTvSeekControls() {
        if (tracksOpen || resolvingEpisode || fragment?.playbackError != null ||
            !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return
        if (chrome.visibility == View.VISIBLE) scheduleControlHide() else revealTvControls()
    }

    private fun toggleTvPlayback() {
        fragment?.let { setTvPlayback(!it.videoAudioRequested) }
    }

    private fun setTvPlayback(play: Boolean, fromSession: Boolean = false) {
        val player = fragment ?: return
        val changed = FireTvTransport.changePlayback(
            play, player.videoAudioRequested, BuildConfig.FIRE_TV && player.awaitingFocus,
            refreshIdle = fromSession && tvPlayerLayout && chrome.visibility == View.VISIBLE,
            resetIdle = ::scheduleControlHide,
        ) {
            if (play) player.resumePlayback() else player.pausePlayback()
            player.videoAudioRequested
        }
        if (!changed) return
        if (tvLoadingIndicator?.isShown != true) {
            tvTransportFeedback?.apply {
                setImageDrawable(OrbitIcon(if (play) OrbitStyle.play else OrbitStyle.pause,
                    dp(30), Color.WHITE, fill = play))
                visibility = View.VISIBLE
            }
            root.removeCallbacks(hideTransportFeedback)
            root.postDelayed(hideTransportFeedback, 950)
        }
    }

    private fun seekOnTelevision(offset: Long) {
        val player = fragment ?: return
        if (!player.playbackPrepared || player.playbackError != null) return
        val length = player.playbackDuration
        if (length <= 0) {
            showTvSeekReadout(FireTvSeekReadout(player.playbackPosition, null, length))
            return
        }
        val target = tvTransport.skip(player.playbackPosition, length, offset, player.markerSeekInProgress) {
            player.seekPlayback(it)
            player.markerSeekInProgress
        }
        showTvSeekReadout(FireTvSeekReadout(player.playbackPosition, target, length))
    }

    private fun seekTelevisionTo(position: Long) {
        val player = fragment ?: return
        if (!player.playbackPrepared || player.playbackError != null) return
        val length = player.playbackDuration
        val target = position.takeIf { length > 0 }?.coerceIn(0, length)
        if (target != null) tvTransport.seekTo(target) {
            player.seekPlayback(it)
            player.markerSeekInProgress
        }
        showTvSeekReadout(FireTvSeekReadout(player.playbackPosition, target, length))
    }

    private fun showTvSeekReadout(readout: FireTvSeekReadout) {
        if (tvSeekPreview == null || tracksOpen || resolvingEpisode ||
            !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return
        tvSeekReadout = readout
        renderTvSeekReadout()
        root.removeCallbacks(hideSeekReadout)
        root.postDelayed(hideSeekReadout, 1_600)
    }

    private fun clearTvSeekReadout() {
        if (tvSeekReadout == null) return
        root.removeCallbacks(hideSeekReadout)
        tvSeekReadout = null
        renderTvSeekReadout()
    }

    private fun renderTvSeekReadout() {
        val preview = tvSeekPreview ?: return
        val chromeHidden = chrome.visibility != View.VISIBLE
        preview.showReadout(tvSeekReadout.takeIf { chromeHidden }, orbitControlAccent)
        if (!chromeHidden) fragment?.let { updateVideoTimes(tvTransport.pendingMs ?: it.playbackPosition, it.playbackDuration) }
    }

    private fun updateVideoTimes(position: Long, length: Long) {
        updateLabel(elapsed, tvSeekReadout?.elapsed ?: if (length > 0) time(position) else "–")
        updateLabel(duration, tvSeekReadout?.total ?: if (length > 0) time(length) else "–")
    }

    private fun refreshControlAccent() {
        val now = SystemClock.elapsedRealtime()
        val colors = tvColors
        val rawAccent = if (colors != null) TvRgbClock.appliedAccent(colors, now, playerMotionAllowed) else {
            val base = styling.getInt("accent", OrbitStyle.accent)
            if (styling.getBoolean("cycle-rgb", false) && playerMotionAllowed) {
                OrbitStyle.cycledAccent(base, now / 1000.0, accentHue)
            } else base
        }
        if (colors != null && paintedGlassAccent != rawAccent) {
            paintedGlassAccent = rawAccent
            TvGlassSurfaces.updateFocusAccent(this, rawAccent)
            if (colors.tintStrength > 0) {
                refreshPlaybackGlass(tvTitlePlate)
                refreshPlaybackGlass(tvTransportSlab)
                refreshPlaybackGlass(transportButton)
                if (tvSeekPreview?.isShown == true) refreshPlaybackGlass(tvSeekPreview)
                panels.refreshTelevisionGlass()
            }
        }
        val next = OrbitGlass.readableAccent(rawAccent)
        tvLoadingIndicator?.takeIf(View::isShown)?.setAccent(next)
        if (next == paintedAccent) return
        paintedAccent = next
        val tint = ColorStateList.valueOf(next)
        timeline.progressTintList = tint
        timeline.thumbTintList = tint
        if (!tvPlayerLayout) {
            volumeBar.progressTintList = tint
            volumeBar.thumbTintList = tint
        }
        tvEpisodesButton?.setTextColor(next)
        if (tvSeekPreview?.isShown == true) tvSeekPreview?.showReadout(tvSeekReadout, next)
        panels.updateAccent(next)
    }

    internal fun gestureSeek(offset: Long) = skip(offset)

    private fun skip(offset: Long) {
        if (tvPlayerLayout) seekOnTelevision(offset) else {
            val player = fragment ?: return
            player.seekPlayback(skipPosition(player.playbackPosition, player.playbackDuration, offset))
        }
        revealControls()
    }

    // The Activity, transport owner and loading surface survive every attempt. Only
    // its released mpv fragment and per-file subtitle/marker state are replaced.
    private var episodeSession: FireTvEpisodeSession? = null
    private var episodeWatch: WatchPlayback? = null

    // A replacement fragment must share the sequence and last checkpoint of the
    // original episode. A sign-out or account change must never reuse the old owner.
    internal fun episodeWatchPlayback(started: WatchPlayback?): WatchPlayback? {
        if (episodeSession == null) return started
        return continuingEpisodeWatch(episodeWatch, started).also { episodeWatch = it }
    }
    private var streamRequest: RequestScope? = null
    private var attemptStatus: LinearLayout? = null

    private fun beginEpisode(movie: Movie) {
        cancelEpisodeRequest()
        episodeSession?.cycle?.cancel()
        val session = FireTvEpisodeSession(applicationContext, movie)
        episodeSession = session
        openNextFile(session)
    }

    private fun releaseEpisodeStream() {
        tvTransport.cancelSeek()
        clearTvSeekReadout()
        val player = fragment
        if (player != null) {
            player.releasePlayback("episode source closed")
            supportFragmentManager.beginTransaction().remove(player).commitNow()
        }
        streamRequest?.cancel()
        streamRequest = null
    }

    private fun openNextFile(session: FireTvEpisodeSession) {
        if (isDestroyed || isFinishing || episodeSession !== session) return
        if (supportFragmentManager.isStateSaved) { finish(); return }
        releaseEpisodeStream()
        val attempt = session.next()
        if (attempt == null) {
            resolvingEpisode = false
            attemptStatus?.visibility = View.GONE
            tvLoadingIndicator?.showStatus(null)
            showEpisodeFailure(session)
            return
        }
        val scope = RequestScope()
        episodeRequest = scope
        resolvingEpisode = true
        askedToRetry = false
        openingMessage = if (attempt.first) "Opening video…" else "Trying next source…"
        panels.close(false)
        upNext.suspendClock()
        upNextCard?.hide(root)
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
                    root.requestFocus()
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

    private fun showEpisodeFailure(session: FireTvEpisodeSession) {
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
                            beginEpisode(session.request.copy(episodeFiles = listOf(file),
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
        super.finish()
    }

    private fun exitOrFinish() {
        if (episodeSession != null && resolvingEpisode) { finish(); return }
        if (panels.open) {
            panels.close()
        } else if (upNextCard?.isShown == true) {
            cancelUpNext()
        } else if (volumeOpen) {
            collapseVolumeControl()
            if (television) scheduleControlHide()
        } else if (television && chrome.visibility == View.VISIBLE &&
            !resolvingEpisode && fragment?.playbackError == null) {
            hideControls()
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
            // A failure can arrive inside a fragment transaction. Tear down only after it exits.
            root.post { if (episodeSession === session && fragment === player && !isFinishing) openNextFile(session) }
            return
        }
        tvLoadingIndicator?.showStatus(null)
        clearTvSeekReadout()
        panels.close()
        revealControls()
        val current = media
        val target = playerMedia.identity
        if (current != null && target != null) {
            val fallback = FireTvFailureRecovery.fallback(current, playerMedia.currentSource,
                player.allowsSourceFallback, player.playbackStarted, player.timedOutBeforeUnpause, player.speed) {
                playerMedia.savedSourceOptions(target)
            }
            if (fallback != null) {
                openResolved("Opening another verified source…", fallbackError = error) { scope ->
                    fallback.movie.copy(videoUrl = playerMedia.resolve(fallback.entry, scope))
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
        val movie = current.copy(handoff = fragment?.let {
            FireTvFailureRecovery.retryHandoff(current, it.playbackPrepared, it.markerSeekInProgress,
                it.playbackPosition, it.playbackDuration, it.speed)
        } ?: current.handoff)
        val ref = TorBoxRef.parse(playerMedia.currentSource)
        if (ref == null) {
            replaceVideo(movie, "Try again")
            return
        }
        val scope = RequestScope()
        cancelEpisodeRequest()
        episodeRequest = scope
        resolvingEpisode = true
        revealControls()
        episodeWorker.execute {
            val result = runCatching { OrbitMediaProvider.prepare(applicationContext, scope, ref) }
            runOnUiThread {
                if (isDestroyed || isFinishing || episodeRequest !== scope) return@runOnUiThread
                resolvingEpisode = false
                episodeRequest = null
                result.onSuccess { uri ->
                    replaceVideo(movie.copy(videoUrl = uri), "Try again (TorBox source reopened)")
                }.onFailure { failure ->
                    AlertDialog.Builder(this).setMessage((failure as? ProviderFailure)?.message
                        ?: "Orbit could not reopen this source.")
                        .setPositiveButton("Back") { _, _ -> finish() }.showOrbitDialog()
                }
            }
        }
    }

    private fun replaceVideo(movie: Movie, reason: String) {
        if (BuildConfig.FIRE_TV) OrbitMpvDiag.log("replaceVideo reason=$reason")
        fragment?.releasePlayback("replaceVideo: $reason")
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
        if (tvPlayerLayout) return fireTvVideoTime(position)
        val seconds = position.coerceAtLeast(0) / 1000
        return "%d:%02d".format(seconds / 60, seconds % 60)
    }
    private fun panelBackground(radius: Int, selected: Boolean = false, focus: Boolean = false) =
        playbackGlass.fallbackSurface(this, GlassRole.PLAYBACK, orbitControlAccent).apply {
            cornerRadius = dp(radius).toFloat()
            if (selected) setColor(0xf0303139.toInt())
            if (focus || selected) setStroke(dp(if (focus) 2 else 1), if (focus) Color.WHITE else 0x45ffffff)
        }

    internal fun playbackGlassSurface(role: GlassRole, radius: Int, tinted: Boolean = true,
                                      emphasized: Boolean = false): GradientDrawable {
        val material = if (tinted) playbackGlass else playbackGlass.copy(tvTintStrength = 0f)
        return material.fallbackSurface(this, role, paintedGlassAccent ?: tvColors?.fixedAccent
            ?: orbitControlAccent, emphasized = emphasized).apply { cornerRadius = dp(radius).toFloat() }
    }

    internal fun refreshPlaybackGlass(surface: View?) {
        val accent = paintedGlassAccent ?: return
        (surface?.background as? GradientDrawable)?.refreshTvGlass(playbackGlass, accent)
    }

    private fun tvTransportRow() = row().apply {
        val step = styling.videoSeekStepMillis()
        val seconds = (step / 1_000).toString()
        addView(control("Rewind $seconds seconds", OrbitStyle.rewind, 42, seekLabel = seconds) {
            seekOnTelevision(-step)
        }.apply { background = null })
        val transport = control("Play", OrbitStyle.play, 46) {
            toggleTvPlayback()
            revealControls()
        }.apply {
            background = playbackGlassSurface(GlassRole.PLAYBACK, 23, emphasized = true)
            setImageDrawable(OrbitIcon(OrbitStyle.play, dp(26), Color.WHITE, fill = true))
        }
        transportButton = transport
        addView(transport, LinearLayout.LayoutParams(dp(46), dp(46)).apply { setMargins(dp(12), 0, dp(12), 0) })
        addView(control("Forward $seconds seconds", OrbitStyle.forward, 42, seekLabel = seconds) {
            seekOnTelevision(step)
        }.apply { background = null })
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
    private fun control(name: String, vector: String, size: Int = 46, seekLabel: String = "10", click: () -> Unit) =
        ImageButton(this).apply {
            contentDescription = name
            isFocusable = true
            if (tvPlayerLayout) {
                background = playbackGlassSurface(GlassRole.PLAYBACK, size / 2, tinted = false)
                showOrbitTvFocus(size / 2)
            } else background = buttonBackground()
            scaleType = android.widget.ImageView.ScaleType.CENTER
            val seekButton = vector == OrbitStyle.rewind || vector == OrbitStyle.forward
            setImageDrawable(OrbitIcon(vector, dp(when {
                tvPlayerLayout && seekButton -> 25
                size > 56 || seekButton -> 32
                else -> 22
            }), Color.WHITE, number = seekLabel.takeIf { seekButton }))
            layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
            setOnClickListener { click() }
        }

    private fun shade(top: Boolean) = GradientDrawable(
        if (top) GradientDrawable.Orientation.TOP_BOTTOM else GradientDrawable.Orientation.BOTTOM_TOP,
        intArrayOf(0xe6000000.toInt(), Color.TRANSPARENT)
    )
}
