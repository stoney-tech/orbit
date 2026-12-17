package com.example.orbittv

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.core.view.doOnPreDraw

internal enum class SettingsSection(val title: String, val glyph: String) {
    GENERAL("General", OrbitStyle.settings),
    INTERFACE("Interface Mode", OrbitStyle.tracks),
    APPEARANCE("Appearance & RGB", OrbitStyle.album),
    PLAYBACK("Playback", OrbitStyle.play),
    SYNCHRONIZATION("Synchronization", SettingsGlass.connections),
    VISUALIZERS("Visualizers", OrbitStyle.waves),
    STORAGE("Storage & Downloads", SettingsGlass.download),
    PROVIDERS("Providers", SettingsGlass.connections),
    PLUGINS("Plugins", SettingsGlass.connections),
    PROFILE("Profile", OrbitStyle.profile),
    LIBRARY("Library", OrbitStyle.library),
    ABOUT("About", OrbitStyle.info),
}

/** Native settings controls drawn with Orbit's glass surfaces and active accent. */
internal class SettingsGlass(
    private val context: Context,
    private val accent: Int,
    private val observeAccent: (((Int) -> Unit) -> Unit)? = null,
) {
    private val glassMaterial get() = (context as? MainActivity)?.orbitGlassMaterial ?: GlassMaterial()
    private val television = BuildConfig.FIRE_TV && context.isOrbitTelevision()

    fun dp(value: Int) = (value * context.resources.displayMetrics.density + .5f).toInt()

    fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    fun row() = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }

    fun label(value: String, size: Int = 15, emphasis: Boolean = false, color: Int = OrbitStyle.text) =
        TextView(context).apply {
            text = value
            textSize = if (television) orbitTvTextSize(size) else size.toFloat()
            setTextColor(color)
            if (emphasis) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        }

    fun heading(parent: LinearLayout, title: String, description: String? = null) {
        parent.addView(label(title, 22, true))
        description?.let {
            parent.addView(label(it, 14, color = OrbitStyle.muted).apply { setPadding(0, dp(4), 0, dp(2)) })
        }
    }

    fun surface(radius: Int = 18, opaque: Boolean = false) = glassMaterial.fallbackSurface(
        context, if (opaque) GlassRole.MENU else GlassRole.CONTROL, accent, liveTint = opaque).apply {
        cornerRadius = dp(radius).toFloat()
    }

    fun card() = column().apply {
        background = surface()
        setPadding(dp(14), dp(13), dp(14), dp(12))
    }

    fun addCard(parent: LinearLayout, title: String, description: String? = null, content: LinearLayout.() -> Unit) {
        val panel = card()
        panel.addView(label(title, 17, true).apply { setPadding(dp(4), 0, dp(4), dp(5)) })
        description?.let {
            panel.addView(label(it, 13, color = OrbitStyle.muted).apply { setPadding(dp(4), 0, dp(4), dp(8)) })
        }
        panel.content()
        parent.addView(panel, LinearLayout.LayoutParams(-1, -2).apply {
            if (parent.childCount > 0) topMargin = dp(12)
        })
    }

    fun divider() = View(context).apply {
        setBackgroundColor(if (television) 0x18ffffff else 0x24ffffff)
        layoutParams = LinearLayout.LayoutParams(-1, dp(1)).apply {
            marginStart = dp(6)
            marginEnd = dp(6)
        }
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun command(title: String, icon: String? = null, subtitle: String? = null, selected: Boolean = false,
                trailing: String? = null, accessLabel: String = title, swatch: Int? = null, outlined: Boolean = false,
                inlineValue: String? = null,
                action: (View) -> Unit): LinearLayout =
        row().apply {
            minimumHeight = dp(48)
            contentDescription = accessLabel
            if (selected) stateDescription = "Selected"
            isFocusable = true
            isSelected = selected
            background = pressedSurface(selected, outlined)
            if (television) showOrbitTvFocus(12)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            val selectedTone = if (television) TvPillColors.ink else OrbitGlass.readableAccent(accent)
            val titleView = label(title, 14, true, if (selected) selectedTone else OrbitStyle.text)
            val accents = mutableListOf<OrbitIcon>()
            if (swatch != null) {
                addView(View(context).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(swatch)
                    }
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(8) })
            }
            icon?.let {
                val vector = OrbitIcon(it, dp(20), if (selected) selectedTone else OrbitStyle.muted)
                if (selected) accents.add(vector)
                addView(ImageView(context).apply {
                    setImageDrawable(vector)
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(dp(22), dp(22)).apply { marginEnd = dp(10) })
            }
            addView(column().apply {
                addView(titleView)
                subtitle?.let { addView(label(it, 12, color = OrbitStyle.muted)) }
            }, LinearLayout.LayoutParams(0, -2, 1f))
            inlineValue?.let {
                addView(label(it, 13, color = OrbitStyle.muted).apply {
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.END
                    maxWidth = dp(158)
                }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(10) })
            }
            trailing?.let {
                val vector = OrbitIcon(it, dp(17), if (selected) selectedTone else OrbitStyle.muted)
                if (selected) accents.add(vector)
                addView(ImageView(context).apply {
                    setImageDrawable(vector)
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginStart = dp(7) })
            }
            if (selected && !television) observeAccent?.invoke { color ->
                if (isAttachedToWindow) {
                    val tone = OrbitGlass.readableAccent(color)
                    titleView.setTextColor(tone)
                    accents.forEach { it.tint(tone) }
                }
            }
            setOnClickListener { action(it) }
        }

    private fun paintTvPress(pressed: GradientDrawable, selected: Boolean) {
        TvGlassSurfaces.trackPress(context, pressed, selected, 0x5449838b)
    }

    private fun pressedSurface(selected: Boolean, outlined: Boolean = false): StateListDrawable {
        fun state() = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
        }
        val pressed = state()
        val rest = state()
        if (television) {
            paintTvPress(pressed, selected)
            val quietOrGlass = if (selected || outlined) {
                glassMaterial.fallbackSurface(context, GlassRole.CONTROL, accent, emphasized = selected,
                    liveTint = selected).apply { cornerRadius = dp(12).toFloat() }
            } else rest.apply { setColor(Color.TRANSPARENT) }
            return StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_pressed, android.R.attr.state_enabled), pressed)
                if (selected) addState(intArrayOf(android.R.attr.state_enabled),
                    TvGlassSurfaces.activePill(context, 12, glassMaterial, accent))
                addState(intArrayOf(), quietOrGlass)
            }
        }
        val focused = state()
        fun paint(color: Int) {
            val edge = dp(1)
            focused.setColor(ColorUtils.blendARGB(0xff303745.toInt(), color, .16f))
            focused.setStroke(edge, color)
            pressed.setColor(ColorUtils.blendARGB(0xff343e4b.toInt(), color, .22f))
            pressed.setStroke(edge, color)
            if (selected) {
                rest.setColor(ColorUtils.blendARGB(0x77233036, color, .22f))
                rest.setStroke(edge, ColorUtils.setAlphaComponent(color, 106))
            } else if (outlined) {
                rest.setColor(0x162b3548)
                rest.setStroke(edge, 0x42a2afbf)
            } else rest.setColor(Color.TRANSPARENT)
        }
        paint(accent)
        if (selected) observeAccent?.invoke(::paint)
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focused)
            addState(intArrayOf(android.R.attr.state_pressed), pressed)
            addState(intArrayOf(), rest)
        }
    }

    fun option(parent: LinearLayout, title: String, value: String, select: (View) -> Unit) {
        val inline = television && value.length <= 25 && context.resources.configuration.screenWidthDp >= 680 &&
            context.resources.configuration.fontScale <= 1.15f
        parent.addView(command(title, subtitle = value.takeUnless { inline }, trailing = chevron, outlined = television,
            inlineValue = value.takeIf { inline }, action = select),
            LinearLayout.LayoutParams(-1, -2))
    }

    fun toggle(parent: LinearLayout, title: String, checked: Boolean, description: String? = null, change: (Boolean) -> Unit) {
        val control = Switch(context).apply {
            isChecked = checked
            minHeight = dp(48)
            textSize = if (television) orbitTvTextSize(14) else 14f
            text = title
            setTextColor(OrbitStyle.text)
            thumbTintList = ColorStateList(states, intArrayOf(OrbitStyle.text, OrbitStyle.muted))
            trackTintList = switchTrack(accent)
            switchPadding = dp(10)
            background = pressedSurface(false)
            if (television) showOrbitTvFocus(12)
            setPadding(dp(10), dp(3), dp(9), dp(3))
            setOnCheckedChangeListener { _, value -> change(value) }
        }
        parent.addView(control, LinearLayout.LayoutParams(-1, -2))
        observeAccent?.invoke { color -> control.trackTintList = switchTrack(color) }
        description?.let {
            parent.addView(label(it, 12, color = OrbitStyle.muted).apply {
                setPadding(dp(10), 0, dp(8), dp(8))
            })
        }
    }

    private fun switchTrack(color: Int) = ColorStateList(states, intArrayOf(color, 0xff3b4554.toInt()))

    fun range(parent: LinearLayout, title: String, value: Int, lower: Int, upper: Int, update: (Int) -> Unit) {
        val readout = label("$value%", 13, color = OrbitStyle.muted)
        parent.addView(row().apply {
            setPadding(dp(10), dp(8), dp(10), 0)
            addView(label(title, 14), LinearLayout.LayoutParams(0, -2, 1f))
            addView(readout)
        }, LinearLayout.LayoutParams(-1, -2))
        parent.addView(SeekBar(context).apply {
            contentDescription = title
            minHeight = dp(42)
            setPadding(dp(10), 0, dp(10), 0)
            min = lower
            max = upper
            progress = value.coerceIn(lower, upper)
            progressTintList = ColorStateList.valueOf(accent)
            thumbTintList = ColorStateList.valueOf(accent)
            if (television) showOrbitTvFocus()
            observeAccent?.invoke { color ->
                progressTintList = ColorStateList.valueOf(color)
                thumbTintList = ColorStateList.valueOf(color)
            }
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) = Unit
                override fun onStopTrackingTouch(bar: SeekBar) = Unit
                override fun onProgressChanged(bar: SeekBar, selected: Int, user: Boolean) {
                    readout.text = "$selected%"
                    if (user) update(selected)
                }
            })
        }, LinearLayout.LayoutParams(-1, -2))
    }

    fun popup(anchor: View, title: String, hint: String? = null, preserveScroll: Boolean = false, animate: Boolean = true,
              content: (LinearLayout, GlassMenu) -> Unit) {
        val scroller = if (preserveScroll) generateSequence(anchor.parent) { it.parent }
            .filterIsInstance<ScrollView>().firstOrNull() else null
        val scrollPosition = scroller?.scrollY ?: 0
        if (!anchor.isAttachedToWindow) return
        val panelWidth = dp(minOf(342, (context.resources.configuration.screenWidthDp - 24).coerceAtLeast(164)))
        val controls = column().apply { setPadding(dp(9), dp(9), dp(9), dp(9)) }
        val scroll = ScrollView(context).apply {
            isFillViewport = false
            if (television) isFocusable = false
            addView(controls, FrameLayout.LayoutParams(-1, -2))
        }
        val frame = FrameLayout(context).apply { addView(scroll, FrameLayout.LayoutParams(-1, -1)) }
        controls.addView(column().apply {
            setPadding(dp(11), dp(8), dp(10), dp(10))
            addView(label(title, 17, true))
            hint?.let { addView(label(it, 13, color = OrbitStyle.muted)) }
        })
        controls.addView(divider())
        var close: (() -> Unit)? = null
        content(controls, GlassMenu { close?.invoke() })
        val firstControl = if (television) null else controls.getChildAt(2)
        controls.measure(View.MeasureSpec.makeMeasureSpec(panelWidth, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        val scene = anchor.orbitGlassScene()?.takeIf { it.allowMenus && it.isLaidOut }
        if (scene != null) {
            val menu = OrbitAnchoredMenu(scene, anchor, frame, scroller, animate)
            close = menu::dismiss
            menu.show(panelWidth, controls.measuredHeight, dp(6), title, firstControl)
            return
        }
        val popup = PopupWindow(frame, panelWidth, ViewGroup.LayoutParams.WRAP_CONTENT, true).apply {
            setBackgroundDrawable(surface(19, true))
            elevation = dp(14).toFloat()
            isOutsideTouchable = true
            isClippingEnabled = true
            inputMethodMode = PopupWindow.INPUT_METHOD_NOT_NEEDED
            animationStyle = 0
        }
        close = popup::dismiss
        val viewportHeight = anchor.rootView.height.takeIf { it > 0 } ?: dp(context.resources.configuration.screenHeightDp)
        popup.height = minOf(controls.measuredHeight, (viewportHeight - dp(20)).coerceAtLeast(dp(72)))
        if (preserveScroll) {
            val root = anchor.rootView
            val window = android.graphics.Rect()
            root.getWindowVisibleDisplayFrame(window)
            val position = IntArray(2).also(anchor::getLocationOnScreen)
            val rootPosition = IntArray(2).also(root::getLocationOnScreen)
            val margin = dp(6)
            val above = position[1] - window.top - margin
            val below = window.bottom - (position[1] + anchor.height) - margin
            val opensBelow = below >= popup.height || below >= above
            popup.height = minOf(popup.height, (if (opensBelow) below else above).coerceAtLeast(dp(72)))
            val y = if (opensBelow) position[1] + anchor.height + margin else position[1] - popup.height - margin
            val x = (position[0] + anchor.width - panelWidth).coerceIn(window.left,
                maxOf(window.left, window.right - panelWidth))
            popup.showAtLocation(root, Gravity.TOP or Gravity.LEFT, x - rootPosition[0],
                y.coerceIn(window.top, maxOf(window.top, window.bottom - popup.height)) - rootPosition[1])
            if (animate && android.animation.ValueAnimator.areAnimatorsEnabled()) {
                frame.alpha = .7f
                frame.animate().alpha(1f).setDuration(150).start()
            }
        } else popup.showAsDropDown(anchor, 0, dp(6), Gravity.END)
        frame.post { if (popup.isShowing) frame.hideOrbitSystemBars() }
        popup.setOnDismissListener {
            if (anchor.isAttachedToWindow) {
                anchor.hideOrbitSystemBars()
                if (!anchor.isInTouchMode) {
                    val bounds = android.graphics.Rect()
                    if (!preserveScroll || (anchor.getGlobalVisibleRect(bounds) && bounds.height() == anchor.height)) {
                        anchor.requestFocus()
                    }
                }
                scroller?.doOnPreDraw {
                    // Replacing popup focus can scroll the title before the new episode list is drawn.
                    if (scroller.isAttachedToWindow && scroller.scrollY != scrollPosition) scroller.scrollTo(scroller.scrollX, scrollPosition)
                }
            }
        }
        if (!anchor.isInTouchMode) {
            if (television) frame.doOnPreDraw {
                if (popup.isShowing) frame.focusInitialTvMenuAction()
            } else firstControl?.requestFocus()
        }
    }

    companion object {
        private val states = arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf())
        const val download = "M12,3v12m-5,-5l5,5 5,-5M4,15v5h16v-5"
        const val connections = "M12,3a9,9 0,1 1,0 18a9,9 0,1 1,0 -18M3,12h18M12,3c-4,5 -4,13 0,18m0,-18c4,5 4,13 0,18"
        const val chevron = "M9,5l7,7 -7,7"
        const val history = "M4,10a8,8 0,1 1,0 5M4,4v6h6m2,-2v4l3,2"
        const val check = "M4,12l5,5L20,6"
    }
}
