package com.example.orbittv

import android.app.AlertDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.text.InputFilter
import android.text.TextUtils
import android.view.Gravity
import android.view.FocusFinder
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.core.view.doOnPreDraw
import com.bumptech.glide.Glide
import java.util.Locale
import java.util.concurrent.Executors

/** The web player's three menus, presented over the existing native playback session. */
internal class PlaybackPanels(
    private val host: PlaybackActivity,
    private val chrome: FrameLayout,
    private val media: PlayerMedia,
    private val player: () -> PlaybackVideoFragment?,
    private val overlayChanged: (Boolean) -> Unit,
) {
    private val settings = OrbitLibrary(host).preferences
    private val art = OrbitArtwork(host.applicationContext)
    private val worker = Executors.newFixedThreadPool(2)
    private var panel: LinearLayout? = null
    private var shade: View? = null
    private var departing: Pair<View, View?>? = null
    private var kind: String? = null
    private var maxPanelHeight = 0
    private var request: RequestScope? = null
    private var captionDraft: CaptionStyle? = null
    private var captionActions: LinearLayout? = null
    private var renderSubtitleResults: (() -> Unit)? = null
    private var audioDetailsView: TextView? = null
    private var audioModeView: Button? = null
    private var displayedTracks: List<PlaybackVideoFragment.Track>? = null
    private var selectedSeason: Int? = null
    private val seasonCache = mutableMapOf<Int, List<CatalogueEpisode>>()
    private var origin: View? = null
    private val accent get() = host.orbitControlAccent
    private val accentTargets = mutableMapOf<View, (Int) -> Unit>()
    private val focus = OrbitTvFocus()
    private val easing = PathInterpolator(.16f, .80f, .25f, 1f)
    val open get() = panel != null

    init {
        chrome.addOnLayoutChangeListener { _, l, t, r, b, oldL, oldT, oldR, oldB ->
            if (r - l != oldR - oldL || b - t != oldB - oldT) resize()
        }
    }

    fun close(restoreFocus: Boolean = true) {
        removeDeparting()
        request?.cancel()
        request = null
        if (captionDraft != null) applyCaption(CaptionStyle.load(settings))
        captionDraft = null
        captionActions = null
        renderSubtitleResults = null
        audioDetailsView = null
        audioModeView = null
        displayedTracks = null
        accentTargets.clear()
        val wrapper = panel
        val backdrop = shade
        val returnTo = origin
        if (restoreFocus && host.tvPlayerLayout && host.playerMotionAllowed && wrapper?.isLaidOut == true) {
            wrapper.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            wrapper.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            wrapper.isClickable = false
            wrapper.clearFocus()
            backdrop?.isClickable = false
            departing = wrapper to backdrop
            backdrop?.animate()?.alpha(0f)?.setDuration(135)?.start()
            wrapper.animate().alpha(0f).translationY(dp(8).toFloat()).setDuration(135).setInterpolator(easing)
                .withEndAction { if (departing?.first === wrapper) removeDeparting() }.start()
        } else {
            wrapper?.animate()?.cancel()
            backdrop?.animate()?.cancel()
            wrapper?.let(chrome::removeView)
            backdrop?.let(chrome::removeView)
        }
        panel = null
        shade = null
        maxPanelHeight = 0
        kind = null
        origin = null
        if (restoreFocus) returnTo?.requestFocus()
        overlayChanged(false)
    }

    private fun removeDeparting() {
        val (wrapper, backdrop) = departing ?: return
        departing = null
        wrapper.animate().cancel()
        backdrop?.animate()?.cancel()
        chrome.removeView(wrapper)
        backdrop?.let(chrome::removeView)
    }

    fun refreshTelevisionGlass() = host.refreshPlaybackGlass(panel)

    fun updateAccent(color: Int) {
        accentTargets.entries.removeAll { (view, tint) ->
            if (!view.isAttachedToWindow) true else {
                tint(color)
                false
            }
        }
    }

    fun destroy() {
        close(false)
        art.close()
        worker.shutdownNow()
    }

    private fun show(section: String, title: String? = null, toggle: Boolean = true): LinearLayout? {
        if (toggle && (kind == section || section == "tracks" && kind == "captions")) {
            close()
            return null
        }
        val focus = origin ?: chrome.findFocus()
        close(false)
        origin = focus
        kind = section
        val tv = host.tvPlayerLayout
        val animated = tv && host.playerMotionAllowed
        shade = View(host).apply {
            setBackgroundColor(if (tv) 0x54000000 else 0x52000000)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            if (tv) {
                setOnClickListener { close() }
                isFocusable = false
            }
            if (animated) alpha = 0f
            chrome.addView(this, FrameLayout.LayoutParams(-1, -1))
        }
        val wrapper = object : LinearLayout(host) {
            override fun focusSearch(focused: View?, direction: Int): View? {
                if (!tv) return super.focusSearch(focused, direction)
                return FocusFinder.getInstance().findNextFocus(this, focused, direction) ?: focused
            }

            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val cap = maxPanelHeight
                val height = if (cap > 0 && MeasureSpec.getMode(heightMeasureSpec) != MeasureSpec.EXACTLY) {
                    MeasureSpec.makeMeasureSpec(minOf(cap, MeasureSpec.getSize(heightMeasureSpec)), MeasureSpec.AT_MOST)
                } else heightMeasureSpec
                super.onMeasure(widthMeasureSpec, height)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            background = if (tv) host.playbackGlassSurface(GlassRole.MENU, 23)
                else surface(22, if (section == "episodes") 0xfc17181b.toInt() else 0xf717181b.toInt(), 0x32ffffff)
            setPadding(dp(16), dp(12), dp(16), dp(13))
            isClickable = true
            accessibilityPaneTitle = title ?: if (section == "tracks") "Audio and subtitles" else "Source and quality"
            if (animated) {
                alpha = 0f
                translationY = dp(8).toFloat()
                scaleX = .985f
                scaleY = .985f
            }
        }
        panel = wrapper
        chrome.addView(wrapper, FrameLayout.LayoutParams(-1, -2))
        if (section == "captions") {
            wrapper.addView(row().apply {
                addView(choice("Back to tracks", pill = true) { tracks(toggle = false) })
                addView(View(host), LinearLayout.LayoutParams(0, 1, 1f))
                addView(icon("Close panel", OrbitStyle.close) { close() })
            })
        } else if (title != null) {
            wrapper.addView(row().apply {
                addView(column().apply {
                    addView(text(title, 23, bold = true))
                    if (section == "episodes") {
                        addView(text(media.identity?.title.orEmpty(), 14, muted = true))
                    }
                }, LinearLayout.LayoutParams(0, -2, 1f))
                addView(icon("Close $title", OrbitStyle.close) { close() })
            })
        }
        val items = column()
        wrapper.addView(ScrollView(host).apply {
            addView(items)
            isVerticalScrollBarEnabled = true
        }, LinearLayout.LayoutParams(-1, -2, if (section == "captions") 1f else 0f))
        if (section == "captions") {
            captionActions = row()
            wrapper.addView(captionActions, LinearLayout.LayoutParams(-1, dp(46)).apply { topMargin = dp(7) })
        }
        if (title == null && section != "captions") {
            items.addView(row().apply {
                if (tv) addView(text(wrapper.accessibilityPaneTitle.toString(), 20, bold = true))
                addView(View(host), LinearLayout.LayoutParams(0, 1, 1f))
                addView(icon("Close panel", OrbitStyle.close) { close() })
            }, LinearLayout.LayoutParams(-1, dp(44)).apply { bottomMargin = dp(2) })
        }
        overlayChanged(true)
        resize()
        if (tv) wrapper.doOnPreDraw {
            if (panel !== wrapper) return@doOnPreDraw
            wrapper.getFocusables(View.FOCUS_DOWN)
                .firstOrNull { it !== wrapper && it.isShown && it.isEnabled && it.isClickable }?.requestFocus()
            if (animated) {
                shade?.animate()?.alpha(1f)?.setDuration(180)?.start()
                wrapper.pivotX = if (host.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL)
                    0f else wrapper.width.toFloat()
                wrapper.pivotY = 0f
                wrapper.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f)
                    .setDuration(180).setInterpolator(easing).start()
            }
        }
        return items
    }

    private fun resize() {
        val wrapper = panel ?: return
        val width = chrome.width - chrome.paddingLeft - chrome.paddingRight
        val height = chrome.height - chrome.paddingTop - chrome.paddingBottom
        if (width <= 0 || height <= 0) return
        val wide = width > height && width > dp(580)
        val episodes = kind == "episodes"
        val tvWide = host.tvPlayerLayout && wide
        val panelWidth = when {
            tvWide -> (width * .48f).toInt().coerceAtMost(dp(540))
            episodes && wide -> (width * 0.48f).toInt().coerceAtMost(dp(550))
            episodes -> width.coerceAtMost(dp(610))
            else -> (width - dp(28)).coerceAtMost(dp(if (wide) 610 else 490))
        }
        val maxHeight = when {
            tvWide -> minOf((height * .80f).toInt(), height - dp(76))
            episodes && wide -> height - dp(64)
            episodes -> (height * 0.58f).toInt().coerceAtLeast(dp(300)).coerceAtMost(height - dp(58))
            wide -> height - dp(66)
            else -> height - dp(142)
        }.coerceAtLeast(dp(110))
        val position = when {
            tvWide -> Gravity.END or Gravity.TOP
            episodes && wide -> Gravity.END or Gravity.TOP
            episodes -> Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            wide -> Gravity.TOP or Gravity.CENTER_HORIZONTAL
            else -> Gravity.CENTER
        }
        maxPanelHeight = maxHeight
        wrapper.layoutParams = FrameLayout.LayoutParams(panelWidth, if (episodes && wide) maxHeight else -2, position).apply {
            if (wide) topMargin = dp(55) else if (!episodes) topMargin = dp(20)
            if (tvWide || episodes && wide) marginEnd = dp(10)
        }
    }

    fun episodes() {
        val show = media.identity?.takeIf { it.season != null && it.episode != null } ?: return
        val body = show("episodes", "Episodes") ?: return
        val season = selectedSeason ?: show.season ?: return
        fun feature(label: String, key: String, default: Boolean = false) = Switch(host).apply {
            text = label
            textSize = 14f
            setTextColor(Color.WHITE)
            minHeight = dp(44)
            switchPadding = dp(12)
            isChecked = settings.getBoolean(key, default)
            thumbTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(accent, Color.WHITE))
            setOnCheckedChangeListener { _, enabled -> settings.edit().putBoolean(key, enabled).apply() }
        }
        body.addView(feature("Auto next", "player-auto-next"), LinearLayout.LayoutParams(-2, -2))
        body.addView(feature("Automatically skip intros", "player-auto-skip-intros"), LinearLayout.LayoutParams(-2, -2))
        body.addView(feature("Look up episode markers", "player-episode-markers", true), LinearLayout.LayoutParams(-2, -2))
        if (host.tvPlayerLayout) {
            fun seconds(label: String, key: String, default: Int, values: List<Int>) {
                fun title() = "$label · ${settings.getInt(key, default)}"
                lateinit var button: Button
                button = choice(title(), pill = true) {
                    AlertDialog.Builder(host).setTitle(label)
                        .setSingleChoiceItems(values.map { it.toString() }.toTypedArray(),
                            values.indexOf(settings.getInt(key, default))) { dialog, index ->
                            settings.edit().putInt(key, values[index]).apply()
                            button.text = title()
                            dialog.dismiss()
                        }.setNegativeButton("Cancel", null).showOrbitDialog()
                }
                body.addView(button, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
            }
            seconds("Up Next countdown (seconds)", "player-up-next-countdown", 10, listOf(5, 10, 15, 20, 30))
            seconds("Credits lead time when unknown (seconds)", "player-up-next-lead", 45, listOf(15, 30, 45, 60, 90))
        }
        body.addView(text("Contains data from IntroDB (introdb.app), available under the ODbL.", 11))
        val tabs = row()
        body.addView(HorizontalScrollView(host).apply {
            isHorizontalScrollBarEnabled = false
            addView(tabs)
        }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
        val rows = column()
        body.addView(rows)
        fun pick(value: Int) {
            selectedSeason = value
            retainTelevisionFocus(tabs) {
                tabs.removeAllViews()
                for (number in media.seasons()) {
                    val name = if (number == 0) "Specials" else "Season $number"
                    tabs.addView(choice(name, value == number, pill = true) { pick(number) },
                        LinearLayout.LayoutParams(-2, dp(44)).apply { marginEnd = dp(7) })
                }
            }
            fun render(metadata: List<CatalogueEpisode>, status: String? = null) {
                val list = media.episodes(value, metadata)
                host.episodeCatalogueChanged(value, list)
                retainTelevisionFocus(rows) {
                    rows.removeAllViews()
                    list.forEach { episode -> episodeRow(rows, episode) }
                    if (status != null) {
                        rows.addView(text(status, 14, muted = true).apply { setPadding(0, dp(8), 0, dp(8)) })
                        if (status != "Loading episodes…") rows.addView(choice("Retry season") { pick(value) })
                    } else if (list.isEmpty()) rows.addView(text("No episodes available.", 14, muted = true))
                }
            }
            val cached = seasonCache[value]
            val shouldLoad = cached == null && media.canLoadMetadata()
            render(cached.orEmpty(), "Loading episodes…".takeIf { shouldLoad })
            if (shouldLoad) load({ scope -> media.seasonMetadata(value, scope) }) { result ->
                if (kind != "episodes" || selectedSeason != value) return@load
                result.onSuccess { metadata ->
                    seasonCache[value] = metadata
                    render(metadata)
                }.onFailure {
                    render(emptyList(), (it as? ProviderFailure)?.message ?: "Episode details are unavailable.")
                }
            } else {
                request?.cancel()
                request = null
            }
        }
        pick(season)
    }

    private fun episodeRow(parent: LinearLayout, item: PlayerEpisode) {
        val series = media.identity ?: return
        val current = series.season == item.identity.season && series.episode == item.identity.episode
        val liveProgress = player()?.takeIf { current && it.playbackDuration > 0 && it.playbackPosition > 0 }
            ?.let { (it.playbackPosition.toFloat() / it.playbackDuration).coerceIn(0f, 1f) }
        val progressFraction = liveProgress ?: item.entry?.let(media::progress)
        val watched = item.entry?.let(media::watched) == true && progressFraction == null
        val card = column().apply {
            setPadding(dp(9), dp(8), dp(9), dp(8))
            background = surface(13, if (current) 0xff292c34.toInt() else 0xff1e1f23.toInt(),
                if (current) accent else 0x16ffffff)
        }
        val main = row().apply {
            isFocusable = true
            isClickable = true
            if (host.tvPlayerLayout) showOrbitTvFocus(9) else background = states(9, Color.TRANSPARENT)
            contentDescription = item.title + if (current) ", now playing" else ""
        }
        val thumbnail = ImageView(host).apply {
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            background = surface(8, 0xff252935.toInt())
            clipToOutline = true
            setImageDrawable(OrbitIcon(OrbitStyle.film, dp(24), OrbitStyle.muted))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        main.addView(thumbnail, LinearLayout.LayoutParams(dp(104), dp(59)).apply { marginEnd = dp(10) })
        val still = item.metadata?.still
        if (still != null) {
            thumbnail.scaleType = ImageView.ScaleType.CENTER_CROP
            Glide.with(host).load("https://image.tmdb.org/t/p/w500$still")
                .error(OrbitIcon(OrbitStyle.film, dp(24), OrbitStyle.muted)).into(thumbnail)
        } else item.entry?.let { art.load(thumbnail, it) }
        main.addView(column().apply {
            addView(text(item.title, 15, bold = true).apply { maxLines = 2; ellipsize = TextUtils.TruncateAt.END })
            val note = listOfNotNull("S${item.identity.season} E${item.currentNumber}",
                item.metadata?.runtime?.let { "${it}m" }, when {
                    current -> "Now playing"
                    watched -> "Watched"
                    !item.playable -> "Upcoming"
                    else -> null
                }).joinToString(" · ")
            addView(text(note, 12, muted = !current).apply {
                if (current) {
                    setTextColor(accent)
                    if (host.tvPlayerLayout) accentTargets[this] = { next -> setTextColor(next) }
                }
            })
            if (progressFraction != null) addView(ProgressBar(host, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 1000
                progress = (progressFraction * 1000).toInt()
                progressTintList = ColorStateList.valueOf(accent)
            }, LinearLayout.LayoutParams(-1, dp(5)).apply { topMargin = dp(4) })
        }, LinearLayout.LayoutParams(0, -2, 1f))
        val chevron = OrbitIcon("M7,10l5,5 5,-5", dp(18), OrbitStyle.muted)
        val arrow = ImageView(host).apply { setImageDrawable(chevron); scaleType = ImageView.ScaleType.CENTER }
        main.addView(arrow, LinearLayout.LayoutParams(dp(40), dp(44)))
        val details = column().apply {
            visibility = View.GONE
            setPadding(0, dp(6), 0, 0)
            item.metadata?.overview?.takeIf(String::isNotBlank)?.let { addView(text(it, 14, muted = true)) }
            if (!current && item.playable) addView(choice(if (progressFraction != null) "Resume episode" else "Play episode",
                selected = true) { host.openEpisode(item) }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
            if (!item.playable) addView(text("This episode is not available yet.", 14, muted = true))
            if (current && childCount == 0) addView(text("This episode is playing.", 14, muted = true))
        }
        main.setOnClickListener {
            val expand = details.visibility != View.VISIBLE
            details.visibility = if (expand) View.VISIBLE else View.GONE
            arrow.rotation = if (expand) 180f else 0f
        }
        card.addView(main)
        card.addView(details)
        parent.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(7) })
    }

    fun sourceSettings() {
        val video = player() ?: return
        val tv = host.tvPlayerLayout
        val body = show("sources", if (tv) "Source and speed" else null) ?: return
        val sources = column()
        if (tv) {
            body.addView(text(video.resolution?.let { "Current resolution · $it" } ?: "Resolution unknown", 15, muted = true))
            body.addView(sources)
        } else {
            val columns = row().apply { gravity = Gravity.TOP }
            val playbackQuality = PlaybackQuality.load(settings)
            columns.addView(column().apply {
                addView(sectionLabel("Quality"))
                addView(text(video.resolution ?: "Resolution unknown", 16, bold = true))
                addView(choice(playbackQuality.label) {
                    AlertDialog.Builder(host).setTitle("Automatic source selection")
                        .setSingleChoiceItems(PlaybackQuality.entries.map { it.label }.toTypedArray(), playbackQuality.ordinal) { dialog, selected ->
                            PlaybackQuality.entries[selected].save(settings)
                            dialog.dismiss()
                            close()
                            sourceSettings()
                        }.setNegativeButton("Cancel", null).showOrbitDialog()
                })
            }, LinearLayout.LayoutParams(0, -2, 0.6f))
            columns.addView(sources, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(12) })
            body.addView(columns)
        }
        divider(body)
        body.addView(sectionLabel("Speed"))
        body.addView(HorizontalScrollView(host).apply {
            isHorizontalScrollBarEnabled = false
            val speeds = row()
            addView(speeds)
            val choices = listOf(0.5, 0.75, 1.0, 1.25, 1.5, 2.0)
            fun refresh(): Unit = retainTelevisionFocus(speeds) {
                speeds.removeAllViews()
                choices.forEach { speed ->
                    val name = "${if (speed == 1.0 || speed == 2.0) speed.toInt().toString() else speed.toString()}×"
                    speeds.addView(choice(name, video.speed == speed, pill = true) {
                        video.setPlaybackSpeed(speed)
                        refresh()
                    }, LinearLayout.LayoutParams(-2, dp(44)).apply { marginEnd = dp(4) })
                }
            }
            refresh()
        })
        val target = media.identity
        val local = target?.let { media.localSources(it, includeActive = true) }.orEmpty().ifEmpty { listOf(media.current()) }
        fun render(extra: List<PlayerSource>) {
            sources.removeAllViews()
            sources.addView(sectionLabel("Source"))
            val choices = (local + extra).distinctBy { it.entry.uri }
            choices.take(12).forEachIndexed { index, source ->
                val active = source.entry.uri == media.currentSource
                val label = if (active) source.label + " · Current" else source.label
                val detail = listOf(if (active) "" else source.detail, if (!active && choices.count { it.label == source.label } > 1)
                    "Copy ${index + 1}" else "").filter(String::isNotBlank).joinToString(" · ")
                sources.addView(choice(if (detail.isEmpty()) label else "$label\n$detail", active) {
                    if (active) close() else host.switchSource(source)
                })
            }
        }
        render(target?.let(media::savedSourceOptions).orEmpty())
    }

    fun tracks(toggle: Boolean = true) {
        val video = player() ?: return
        val items = show("tracks", toggle = toggle) ?: return
        val subtitles = host.subtitles
        fun render(): Unit = retainTelevisionFocus(items) {
            // Leave the close button in place while mpv confirms the newly selected track.
            if (items.childCount > 1) items.removeViews(1, items.childCount - 1)
            val tracks = video.tracks
            displayedTracks = tracks
            val audio = tracks.filter { it.kind == "audio" }
            val captions = tracks.filter { it.kind == "sub" }
            val sideBySide = host.resources.configuration.screenWidthDp >= 520
            val columns = if (sideBySide) row().apply { gravity = Gravity.TOP } else column()
            for ((name, group) in listOf("Audio" to audio, "Subtitles" to captions)) {
                val groupView = column()
                groupView.addView(sectionLabel(name))
                if (group.isEmpty()) groupView.addView(text("No tracks available", 14, muted = true))
                if (name == "Subtitles") {
                    groupView.addView(choice("Off", group.none { it.selected }) { subtitles.choose(null); render() })
                }
                group.forEach { track ->
                    val detail = if (track.kind == "sub") {
                        if (track.externalFile == null) "Embedded" else "External"
                    } else track.audioDescription
                    val label = listOfNotNull(track.label, detail).distinct().joinToString(" · ")
                    groupView.addView(choice(label, track.selected) {
                        if (track.kind == "sub") subtitles.choose(track.id) else video.chooseTrack(track.kind, track.id)
                        render()
                    }.apply {
                        contentDescription = "${if (track.kind == "audio") "Audio" else "Subtitle"} track ${track.label}"
                    })
                }
                val layout = if (sideBySide) LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (name == "Subtitles") marginStart = dp(12)
                } else LinearLayout.LayoutParams(-1, -2)
                columns.addView(groupView, layout)
            }
            items.addView(columns)
            divider(items)
            items.addView(sectionLabel("Audio output"))
            audioDetailsView = text("", 14, muted = true).also(items::addView)
            audioModeView = choice("") {
                val modes = VideoAudioMode.entries
                AlertDialog.Builder(host).setTitle("Audio output")
                    .setSingleChoiceItems(modes.map(VideoAudioMode::label).toTypedArray(), video.audioDetails.requestedMode.ordinal) { dialog, index ->
                        settings.edit().putString("video-audio-output", modes[index].key).apply()
                        video.refreshAudioPreferences()
                        dialog.dismiss()
                    }.setNegativeButton("Cancel", null).showOrbitDialog()
            }.also(items::addView)
            updateAudioDetails(video.audioDetails)
            divider(items)
            items.addView(choice("Find subtitles") { subtitles.find() })
            items.addView(choice("Load subtitle file") { host.pickSubtitle() })
            items.addView(choice("Timing and appearance") { captions() })
            subtitles.status?.takeIf { it.isNotBlank() }?.let { items.addView(text(it, 14, muted = true)) }
            subtitles.files.forEach { file ->
                val label = if (file.optString("provider") == "local") "Saved local subtitle" else "Saved OpenSubtitles"
                val language = file.optString("language").takeUnless { it.isBlank() || it == "und" }
                items.addView(choice(listOfNotNull(label, language).joinToString(" · ")) { subtitles.chooseCached(file) })
            }
            subtitles.choices.forEach { candidate ->
                val evidence = when (candidate.optString("match")) {
                    "hash" -> "File fingerprint"
                    "release" -> "Release match"
                    "episode" -> "Episode match"
                    else -> "Title match"
                }
                val detail = listOfNotNull(candidate.optString("language"), evidence,
                    "SDH".takeIf { candidate.optBoolean("sdh") }, "Forced".takeIf { candidate.optBoolean("forced") })
                    .joinToString(" · ")
                items.addView(choice("$detail\n${candidate.optString("label")}") { subtitles.download(candidate) })
            }
        }
        renderSubtitleResults = ::render
        render()
        subtitles.listCached()
    }

    fun subtitleResultsChanged() { renderSubtitleResults?.invoke() }

    fun updateAudioDetails(details: VideoAudioDetails) {
        val view = audioDetailsView ?: return
        if (displayedTracks != player()?.tracks) {
            renderSubtitleResults?.invoke()
            return
        }
        val description = listOfNotNull(details.sourceAudio?.let { "Source audio: $it" }, "Output: ${details.output}",
            details.route?.let { "Route: $it" }, details.note).joinToString("\n")
        if (view.text.toString() != description) view.text = description
        audioModeView?.let { button ->
            if (button.text.toString() != details.requestedMode.label) button.text = details.requestedMode.label
        }
    }

    private fun captions() {
        val body = show("captions", toggle = false) ?: return
        captionDraft = CaptionStyle.load(settings)
        val preview = text("Subtitle preview", 18, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(7), dp(10), dp(7))
        }
        body.addView(FrameLayout(host).apply {
            background = surface(11, 0xff292b31.toInt())
            addView(preview, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        }, LinearLayout.LayoutParams(-1, dp(84)).apply { topMargin = dp(12) })
        lateinit var syncControls: (CaptionStyle) -> Unit
        fun update(style: CaptionStyle) {
            captionDraft = style
            preview.textSize = style.size.toFloat().coerceAtMost(35f)
            preview.setTextColor(style.color)
            preview.background = surface(4, style.background)
            applyCaption(style)
        }
        val size = slider(body, "Font size", 12, 48, { "${it} px" }) { value ->
            captionDraft?.let { update(it.copy(size = value)) }
        }
        val opacity = slider(body, "Background opacity", 0, 100, { "$it%" }) { value ->
            captionDraft?.let { update(it.copy(opacity = value)) }
        }
        body.addView(sectionLabel("Text color"))
        val colorLabel = choice("", pill = true) {
            val style = captionDraft ?: return@choice
            val field = EditText(host).apply {
                setSingleLine(true)
                filters = arrayOf(InputFilter.LengthFilter(7))
                hint = "#FFFFFF"
                setText(colorHex(style.color))
                selectAll()
                contentDescription = "Hex subtitle color"
            }
            val container = column().apply {
                setPadding(dp(22), dp(5), dp(22), 0)
                addView(field)
            }
            val dialog = AlertDialog.Builder(host).setTitle("Subtitle text color").setView(container)
                .setNegativeButton("Cancel", null).setPositiveButton("Apply", null).showOrbitDialog()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val value = field.text.toString().trim().removePrefix("#")
                if (!value.matches(Regex("[0-9A-Fa-f]{6}"))) {
                    field.error = "Enter six hexadecimal digits."
                } else {
                    syncControls(style.copy(color = Color.parseColor("#$value")))
                    dialog.dismiss()
                }
            }
        }.apply { contentDescription = "Custom subtitle color" }
        val colors = row()
        body.addView(colors)
        val swatches = listOf("White" to Color.WHITE, "Warm white" to 0xffffe6bc.toInt(),
            "Yellow" to 0xffffe567.toInt(), "Cyan" to 0xff9bf1ff.toInt())
        fun showColors(selected: Int) {
            colors.removeAllViews()
            swatches.forEach { (name, color) ->
                colors.addView(View(host).apply {
                    contentDescription = "Subtitle color $name"
                    isFocusable = true
                    isSelected = color == selected
                    background = StateListDrawable().apply {
                        addState(intArrayOf(android.R.attr.state_focused), surface(22, color, accent, 3))
                        addState(intArrayOf(), surface(22, color, if (isSelected) accent else Color.TRANSPARENT, 3))
                    }
                    setOnClickListener { captionDraft?.let { syncControls(it.copy(color = color)) } }
                }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(7) })
            }
            colorLabel.text = colorHex(selected)
            colors.addView(colorLabel, LinearLayout.LayoutParams(-2, dp(44)))
        }
        val position = slider(body, "Vertical position", 10, 95, { "$it%" }) { value ->
            captionDraft?.let { update(it.copy(position = value)) }
        }
        body.addView(sectionLabel("Subtitle timing"))
        val delay = text("", 15).apply { gravity = Gravity.CENTER; contentDescription = "Subtitle delay" }
        fun setTiming(value: Int) {
            host.subtitles.setDelay(value)
            delay.text = String.format(Locale.ROOT, "%+.1f s", host.subtitles.delayTenths() / 10.0)
        }
        body.addView(row().apply {
            addView(choice("Earlier", pill = true) { setTiming(host.subtitles.delayTenths() - 1) })
            addView(delay, LinearLayout.LayoutParams(0, -2, 1f))
            addView(choice("Later", pill = true) { setTiming(host.subtitles.delayTenths() + 1) })
        })
        body.addView(choice("Reset timing") { setTiming(0) })
        captionActions?.apply {
            addView(choice("Reset", pill = true) { syncControls(CaptionStyle()) },
                LinearLayout.LayoutParams(0, -1, 1f).apply { marginEnd = dp(8) })
            addView(choice("Save to device", selected = true, pill = true) {
                captionDraft?.save(settings)
                tracks(toggle = false)
            }, LinearLayout.LayoutParams(0, -1, 2f))
        }
        syncControls = { style ->
            update(style)
            size(style.size)
            opacity(style.opacity)
            position(style.position)
            showColors(style.color)
            delay.text = String.format(Locale.ROOT, "%+.1f s", host.subtitles.delayTenths() / 10.0)
        }
        syncControls(requireNotNull(captionDraft))
    }

    private fun colorHex(color: Int) = "#%06X".format(Locale.ROOT, color and 0xffffff)

    private fun applyCaption(style: CaptionStyle) {
        player()?.applyCaptionAppearance(style)
        player()?.useCaptionPosition(true, style.position)
    }

    private fun slider(body: LinearLayout, name: String, min: Int, max: Int, format: (Int) -> String,
                       onInput: (Int) -> Unit): (Int) -> Unit {
        val value = text("", 14)
        body.addView(row().apply {
            addView(sectionLabel(name), LinearLayout.LayoutParams(0, -2, 1f))
            addView(value)
        })
        val slider = SeekBar(host).apply {
            contentDescription = name
            this.max = max - min
            val tint: (Int) -> Unit = { color ->
                val list = ColorStateList.valueOf(color)
                thumbTintList = list
                progressTintList = list
            }
            tint(accent)
            accentTargets[this] = tint
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(view: SeekBar) = Unit
                override fun onStopTrackingTouch(view: SeekBar) = Unit
                override fun onProgressChanged(view: SeekBar, progress: Int, user: Boolean) {
                    if (!user) return
                    val next = progress + min
                    value.text = format(next)
                    onInput(next)
                }
            })
        }
        body.addView(slider, LinearLayout.LayoutParams(-1, dp(44)))
        return { next -> slider.progress = next - min; value.text = format(next) }
    }

    private fun <T> load(work: (RequestScope) -> T, done: (Result<T>) -> Unit) {
        request?.cancel()
        val scope = RequestScope()
        request = scope
        worker.execute {
            val result = runCatching { work(scope) }
            host.runOnUiThread {
                if (request !== scope || host.isDestroyed || host.isFinishing) return@runOnUiThread
                request = null
                done(result)
            }
        }
    }

    private fun divider(body: LinearLayout) {
        body.addView(View(host).apply { setBackgroundColor(0x2affffff) },
            LinearLayout.LayoutParams(-1, dp(1)).apply { topMargin = dp(12); bottomMargin = dp(10) })
    }

    private fun retainTelevisionFocus(area: ViewGroup, render: () -> Unit) {
        if (host.tvPlayerLayout) focus.update(area, change = render) else render()
    }

    private fun sectionLabel(value: String) = text(value, 12, bold = true, muted = true).apply {
        letterSpacing = if (host.tvPlayerLayout) 0.08f else 0.10f
        setPadding(0, dp(8), 0, dp(6))
    }

    private fun choice(title: String, selected: Boolean = false, pill: Boolean = false, action: () -> Unit) =
        Button(host).apply {
            val tv = host.tvPlayerLayout
            text = title
            textSize = if (tv) orbitTvTextSize(14) else 14f
            setAllCaps(false)
            isSelected = selected
            setTextColor(if (selected && !tv) OrbitStyle.accentActionText else OrbitStyle.text)
            gravity = Gravity.CENTER_VERTICAL or if (pill) Gravity.CENTER_HORIZONTAL else Gravity.START
            minHeight = dp(44)
            minimumHeight = dp(44)
            minWidth = 0
            minimumWidth = 0
            setPadding(dp(11), dp(4), dp(11), dp(4))
            val radius = if (pill) 24 else 10
            if (tv) {
                background = when {
                    selected -> {
                        val face = GradientDrawable().apply {
                            cornerRadius = dp(radius).toFloat()
                            orientation = GradientDrawable.Orientation.TL_BR
                        }
                        val tint: (Int) -> Unit = { tone ->
                            face.colors = intArrayOf(
                                ColorUtils.blendARGB(0xff152329.toInt(), tone, .24f),
                                ColorUtils.blendARGB(0xff151726.toInt(), tone, .10f),
                            )
                            face.setStroke(dp(1), ColorUtils.setAlphaComponent(tone, 140))
                        }
                        tint(accent)
                        accentTargets[this] = tint
                        face
                    }
                    pill -> host.playbackGlassSurface(GlassRole.CONTROL, radius, tinted = false)
                    else -> null
                }
                showOrbitTvFocus(radius)
            } else {
                val color = if (selected) OrbitGlass.accentActionSurface(accent) else if (pill) 0xff24262b.toInt() else Color.TRANSPARENT
                val focused = surface(radius, color, if (selected) OrbitStyle.text else accent, 2)
                val normal = surface(radius, color)
                background = StateListDrawable().apply {
                    addState(intArrayOf(android.R.attr.state_focused), focused)
                    addState(intArrayOf(), normal)
                }
                accentTargets[this] = { next ->
                    if (selected) {
                        val fill = OrbitGlass.accentActionSurface(next)
                        normal.setColor(fill)
                        focused.setColor(fill)
                    } else focused.setStroke(dp(2), next)
                }
            }
            setOnClickListener { action() }
        }

    private fun icon(name: String, path: String, action: () -> Unit) = ImageButton(host).apply {
        contentDescription = name
        setImageDrawable(OrbitIcon(path, dp(21), Color.WHITE))
        scaleType = ImageView.ScaleType.CENTER
        if (host.tvPlayerLayout) {
            background = host.playbackGlassSurface(GlassRole.CONTROL, 22, tinted = false)
            showOrbitTvFocus(22)
        } else background = states(24, 0xff313238.toInt())
        layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
        setOnClickListener { action() }
    }

    private fun states(radius: Int, fill: Int) = StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), surface(radius, fill, accent, 2))
        addState(intArrayOf(), surface(radius, fill))
    }

    private fun surface(radius: Int, fill: Int, border: Int = Color.TRANSPARENT, size: Int = 1) =
        GradientDrawable().apply { cornerRadius = dp(radius).toFloat(); setColor(fill); setStroke(dp(size), border) }

    private fun column() = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(host).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun dp(value: Int) = (value * host.resources.displayMetrics.density + 0.5f).toInt()
    private fun text(value: String, size: Int, bold: Boolean = false, muted: Boolean = false) = TextView(host).apply {
        text = value
        textSize = if (host.tvPlayerLayout) orbitTvTextSize(size) else size.toFloat()
        setTextColor(if (!muted) Color.WHITE else if (host.tvPlayerLayout) OrbitStyle.muted else 0xffbcbec6.toInt())
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }
}
