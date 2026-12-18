package com.example.orbittv

import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.StateListDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.roundToInt

/** Two sibling focus targets per row. Keep the card and Play columns aligned across packs. */
internal class TorBoxTvCards(private val host: MainActivity, private val parent: LinearLayout,
                              private val reducedMotion: Boolean) {
    private val material = host.orbitGlassMaterial
    private val accent = host.orbitDialogAccent
    private val density = host.resources.displayMetrics.density
    private fun dp(value: Int) = (density * value).roundToInt()
    private var lastDetails: View? = null
    private var lastPlay: View? = null

    private fun label(value: String, size: Int, bold: Boolean = false) = TextView(host).apply {
        text = value
        textSize = orbitTvTextSize(size)
        setTextColor(if (bold) OrbitStyle.text else OrbitStyle.muted)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
    }

    private fun badge(value: String) = label(value, 12).apply {
        setTextColor(OrbitStyle.text)
        setPadding(dp(10), dp(3), dp(10), dp(3))
        background = OrbitGlass.surface(dp(14).toFloat(), dp(1), accent, solid = material.reducedTransparency)
    }

    fun header(pack: TorBoxPack) {
        parent.addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), dp(14), dp(4), dp(6))
            addView(label(pack.title, 18, true), LinearLayout.LayoutParams(0, -2, 1f))
            addView(badge("${pack.rows.size} files"))
        }, LinearLayout.LayoutParams(-1, -2))
    }

    fun add(item: TorBoxPresentation, compact: Boolean, play: View, open: () -> Unit,
            poster: (ImageView, Int) -> Unit) {
        val posterWidth = if (compact) 64 else 96
        val cover = FrameLayout(host).apply {
            background = OrbitGlass.surface(dp(10).toFloat(), dp(1), accent, solid = material.reducedTransparency)
            clipToOutline = true
            foreground = orbitTvArtworkEdge(host, 10)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            addView(label(item.initials, if (compact) 16 else 22, true).apply {
                gravity = Gravity.CENTER
                setCompoundDrawablesWithIntrinsicBounds(null, OrbitIcon(OrbitStyle.film, dp(20), OrbitStyle.muted), null, null)
                compoundDrawablePadding = dp(6)
            }, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
            val image = ImageView(host)
            addView(image, FrameLayout.LayoutParams(-1, -1))
            poster(image, posterWidth)
        }
        val description = (listOf(item.display) + item.quality + item.metadata).joinToString(", ")
        val details = object : LinearLayout(host) {
            override fun setPressed(pressed: Boolean) {
                val changed = isPressed != pressed
                super.setPressed(pressed)
                if (changed && !reducedMotion && material.motion > 0f && android.animation.ValueAnimator.areAnimatorsEnabled()) {
                    val scale = if (pressed) .97f else 1f
                    animate().scaleX(scale).scaleY(scale).setDuration(if (pressed) 100L else 180L).start()
                }
            }
        }.apply {
            id = View.generateViewId()
            contentDescription = description
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(10), dp(12), dp(10))
            isFocusable = true
            setOnClickListener { open() }
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_enabled, android.R.attr.state_pressed),
                    OrbitGlass.surface(dp(14).toFloat(), dp(1), accent, solid = true))
                addState(intArrayOf(), ColorDrawable(Color.TRANSPARENT))
            }
            showOrbitTvFocus(14)
            addView(cover, LinearLayout.LayoutParams(dp(posterWidth), dp(posterWidth * 3 / 2)))
            addView(LinearLayout(host).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), 0, 0, 0)
                addView(label(item.display, if (compact) 17 else 20, true).apply { maxLines = 2 })
                if (item.quality.isNotEmpty()) addView(badge(item.quality.joinToString("  ·  ")),
                    LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(6) })
                addView(label(item.metadata.joinToString("  ·  "), 13).apply { setPadding(0, dp(6), 0, 0) })
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        play.id = View.generateViewId()
        play.contentDescription = "Play ${item.display}"
        play.minimumHeight = dp(52)
        details.nextFocusRightId = play.id
        play.nextFocusLeftId = details.id
        lastDetails?.let { link(it, details) }
        lastPlay?.let { link(it, play) }
        lastDetails = details
        lastPlay = play
        parent.addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = material.fallbackSurface(host, GlassRole.CARD, accent, liveTint = false)
            addView(details, LinearLayout.LayoutParams(0, -2, 1f))
            addView(play, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(10); marginEnd = dp(16) })
        }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
    }

    private fun link(above: View, below: View) {
        above.nextFocusDownId = below.id
        below.nextFocusUpId = above.id
    }

    fun footer(buttons: List<View>) {
        val row = LinearLayout(host)
        for (button in buttons) {
            button.id = View.generateViewId()
            button.minimumHeight = dp(52)
            row.addView(button, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(6) })
        }
        lastDetails?.let { link(it, buttons.first()) }
        lastPlay?.let { play ->
            play.nextFocusDownId = buttons.last().id
            if (buttons.size > 1) buttons.last().nextFocusUpId = play.id
        }
        parent.addView(row, LinearLayout.LayoutParams(-1, -2))
    }
}
