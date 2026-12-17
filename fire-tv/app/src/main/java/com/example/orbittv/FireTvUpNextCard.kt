package com.example.orbittv

import android.graphics.Color
import android.graphics.Typeface
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale
import kotlin.math.roundToInt

internal class FireTvUpNextCard(
    private val host: PlaybackActivity, play: () -> Unit, cancel: () -> Unit,
) : LinearLayout(host) {
    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    private fun label(size: Int) = TextView(host).apply {
        textSize = orbitTvTextSize(size)
        setTextColor(Color.WHITE)
        maxLines = 2
        ellipsize = TextUtils.TruncateAt.END
    }

    private fun action(title: String, primary: Boolean, click: () -> Unit) = Button(host).apply {
        text = title
        isAllCaps = false
        textSize = orbitTvTextSize(14)
        setTextColor(Color.WHITE)
        background = host.playbackGlassSurface(GlassRole.PLAYBACK, 18, emphasized = primary)
        showOrbitTvFocus(18)
        setOnClickListener { click() }
    }

    private val heading = label(15)
    private val episode = label(18)
    val playNow = action("Play now", true, play)
    val cancelButton = action("Cancel", false, cancel)
    private var previous: View? = null
    private var displayed: PlayerEpisode? = null
    private var countdown: Int? = null

    init {
        orientation = VERTICAL
        visibility = GONE
        background = host.playbackGlassSurface(GlassRole.PLAYBACK, 22, emphasized = true)
        setPadding(dp(18), dp(14), dp(18), dp(14))
        heading.text = "Up Next"
        addView(heading)
        episode.setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        addView(episode, LayoutParams(-1, -2).apply { setMargins(0, dp(4), 0, dp(12)) })
        addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(playNow, LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(10) })
            addView(cancelButton, LayoutParams(0, dp(46), 1f))
        }, LayoutParams(-1, -2))
    }

    fun show(next: PlayerEpisode, seconds: Int?, focusPlay: Boolean) {
        if (displayed !== next) {
            displayed = next
            episode.text = "S%02dE%02d · %s".format(Locale.ROOT, next.identity.season, next.currentNumber, next.title)
        }
        if (countdown != seconds) {
            countdown = seconds
            heading.text = if (seconds == null) "Up Next" else "Up Next  ·  Playing in ${seconds}s"
        }
        if (visibility == VISIBLE) return
        previous = host.currentFocus
        visibility = VISIBLE
        if (focusPlay) playNow.requestFocus()
    }

    fun hide(root: View) {
        if (visibility != VISIBLE) return
        if (hasFocus() && previous?.takeIf { it.isShown }?.requestFocus() != true) root.requestFocus()
        previous = null
        visibility = GONE
    }
}
