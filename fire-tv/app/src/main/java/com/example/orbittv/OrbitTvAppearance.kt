package com.example.orbittv

import android.app.AlertDialog
import android.content.Context
import android.content.SharedPreferences
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView

internal fun tvAmbientStyle(settings: SharedPreferences): TvAmbientStyle =
    TvAmbientStyle.entries.find { it.name == settings.getString("tv-background-style", null) }
        ?: if (settings.getBoolean("animated-background", true)) TvAmbientStyle.AURORA
        else TvAmbientStyle.STATIC_GRADIENT

internal data class TvBackdropPreferences(
    val style: TvAmbientStyle = TvAmbientStyle.AURORA,
    val speed: Int = 100,
    val brightness: Int = 100,
) {
    fun save(settings: SharedPreferences) {
        settings.edit().putString("tv-background-style", style.name)
            .putInt("background-speed", speed).putInt("background-intensity", brightness).apply()
    }

    companion object {
        fun read(settings: SharedPreferences) = TvBackdropPreferences(
            style = tvAmbientStyle(settings),
            speed = settings.getInt("background-speed", 100).coerceIn(0, 150),
            brightness = settings.getInt("background-intensity", 100).coerceIn(0, 150),
        )
    }
}

/** TV-only controls. The shell renders the preview on its existing ambient layer. */
internal class TvAppearancePanel(
    private val context: Context,
    private val settings: SharedPreferences,
    private val glassPreferences: GlassPreferences,
    private val lookChanged: () -> Unit,
) {
    var applied = TvColorSettings.read(settings)
        private set
    private var draft: TvColorSettings? = null
    private var previewPhase: TvRgbPhase? = null
    val active get() = draft ?: applied
    private var savedBackdrop = TvBackdropPreferences.read(settings)
    private var backdropDraft: TvBackdropPreferences? = null
    val backdrop get() = backdropDraft ?: savedBackdrop
    private var backdropOpener: View? = null
    private var backdropEditor: LinearLayout? = null
    private var backdropSummary: TextView? = null
    private var editor: LinearLayout? = null
    private var opener: View? = null
    private var summary: TextView? = null
    private var repaint: (() -> Unit)? = null
    private var previewFill: TextView? = null
    private var previewAccent: TextView? = null
    private var latestAccent = active.fixedAccent

    fun accent(now: Long, motion: Boolean): Int {
        val current = TvRgbClock.appliedAccent(applied, now, motion)
        val pending = draft ?: return current
        return pending.withPhase(previewPhase?.step(pending, now, motion) ?: 0.0)
    }

    fun paintAccent(value: Int) {
        latestAccent = value
        previewAccent?.setTextColor(OrbitGlass.readableAccent(value))
        val filled = OrbitGlass.accentActionSurface(value)
        (previewFill?.background as? GradientDrawable)?.setColor(filled)
        previewFill?.setTextColor(OrbitStyle.onAccent(filled))
    }

    fun addTo(parent: LinearLayout, glass: SettingsGlass) {
        glass.addCard(parent, "Appearance") {
            summary = glass.label(summary(), 13, color = OrbitStyle.muted).also(::addView)
            opener = glass.command("Theme and colors", trailing = SettingsGlass.chevron) {
                if (draft == null) {
                    if (backdropDraft != null) closeBackdrop(restoreFocus = false)
                    open(glass)
                } else cancel()
            }.also(::addView)
            editor = glass.column().also(::addView)
        }

        glass.addCard(parent, "Background") {
            backdropSummary = glass.label(savedBackdrop.style.label, 13, color = OrbitStyle.muted).also(::addView)
            backdropOpener = glass.command("Background style", trailing = SettingsGlass.chevron) {
                if (backdropDraft == null) {
                    cancel(restoreFocus = false)
                    openBackdrop(glass)
                } else closeBackdrop(restoreFocus = true)
            }.also(::addView)
            backdropEditor = glass.column().apply { visibility = View.GONE }.also(::addView)
        }

        glass.addCard(parent, "Glass and motion") {
            range(this, glass, "Glass transparency", 0, 100,
                glassPreferences.value(GlassAdjustment.TRANSPARENCY), 5) {
                glassPreferences.adjust(GlassAdjustment.TRANSPARENCY, it)
                lookChanged()
            }
            glass.toggle(this, "Reduced transparency", glassPreferences.reducedTransparency) {
                glassPreferences.reducedTransparency = it
                lookChanged()
            }
            glass.toggle(this, "Reduced motion", settings.getBoolean("reduced-motion", false),
                "Pauses decorative movement and RGB while keeping your choices.") {
                settings.edit().putBoolean("reduced-motion", it).apply()
                repaint?.invoke()
                lookChanged()
            }
        }
    }

    fun cancel(restoreFocus: Boolean = true): Boolean {
        if (backdropDraft != null) {
            closeBackdrop(restoreFocus)
            return true
        }
        if (draft == null) return false
        close(restoreFocus)
        return true
    }

    fun detach() {
        cancel(restoreFocus = false)
        editor = null
        opener = null
        summary = null
        backdropEditor = null
        backdropOpener = null
        backdropSummary = null
    }

    private fun openBackdrop(glass: SettingsGlass) {
        val panel = backdropEditor ?: return
        backdropDraft = savedBackdrop
        panel.visibility = View.VISIBLE
        backdropOpener?.isSelected = true
        backdropOpener?.stateDescription = "Expanded"

        val styles = linkedMapOf<TvAmbientStyle, View>()
        val colors = applied
        fun showPreference(value: TvBackdropPreferences) {
            backdropDraft = value
            styles.forEach { (style, view) -> selected(view, style == value.style) }
            backdropSummary?.text = value.style.label
            lookChanged()
        }
        for (line in TvAmbientStyle.entries.chunked(3)) {
            panel.addView(glass.row().apply {
                for (style in line) {
                    val item = choice(glass, style.label) { showPreference(backdrop.copy(style = style)) }
                    item.addView(TvAmbientThumbnail(context, style, colors.backgroundPrimary ?: colors.fixedAccent,
                        colors.backgroundSecondary, colors.theme.backdrop, followsAccent = !colors.customBackground), 0,
                        LinearLayout.LayoutParams(glass.dp(48), glass.dp(30)).apply { marginEnd = glass.dp(8) })
                    styles[style] = item
                    addView(item, weight(glass))
                }
                repeat(3 - line.size) { addView(View(context), weight(glass)) }
            })
        }
        val speed = range(panel, glass, "Background movement", 0, 150, backdrop.speed, 5,
            display = { value ->
                when (value) {
                    0 -> "Off"
                    100 -> "Normal"
                    else -> "$value%"
                }
            }) {
            showPreference(backdrop.copy(speed = it))
        }
        val brightness = range(panel, glass, "Background brightness", 0, 150, backdrop.brightness, 5) {
            showPreference(backdrop.copy(brightness = it))
        }
        panel.addView(glass.row().apply {
            addView(glass.command("Apply", outlined = true) {
                savedBackdrop = backdrop
                savedBackdrop.save(settings)
                closeBackdrop(restoreFocus = true)
            }, weight(glass))
            addView(glass.command("Cancel") { closeBackdrop(restoreFocus = true) }, weight(glass))
            addView(glass.command("Reset backdrop") {
                val defaults = TvBackdropPreferences()
                speed.progress = defaults.speed
                brightness.progress = defaults.brightness
                showPreference(defaults)
            }, weight(glass))
        })
        showPreference(backdrop)
        styles[backdrop.style]?.requestFocus()
    }

    private fun closeBackdrop(restoreFocus: Boolean) {
        backdropDraft = null
        backdropEditor?.removeAllViews()
        backdropEditor?.visibility = View.GONE
        backdropSummary?.text = savedBackdrop.style.label
        backdropOpener?.isSelected = false
        backdropOpener?.stateDescription = "Collapsed"
        lookChanged()
        if (restoreFocus) backdropOpener?.requestFocus()
    }

    private fun close(restoreFocus: Boolean) {
        draft = null
        previewPhase = null
        repaint = null
        previewFill = null
        previewAccent = null
        editor?.animate()?.cancel()
        editor?.alpha = 1f
        editor?.translationY = 0f
        editor?.removeAllViews()
        editor?.visibility = View.GONE
        opener?.isSelected = false
        opener?.stateDescription = "Collapsed"
        summary?.text = summary()
        lookChanged()
        if (restoreFocus) opener?.requestFocus()
    }

    private fun summary(): String {
        val accent = if (applied.customAccent != null) " · Custom accent" else ""
        val rgb = if (applied.rgbEnabled) " · RGB on" else ""
        return applied.theme.label + accent + rgb
    }

    private fun open(glass: SettingsGlass) {
        val panel = editor ?: return
        draft = applied
        previewPhase = TvRgbClock.begin(applied, SystemClock.elapsedRealtime(),
            !settings.getBoolean("reduced-motion", false) && android.animation.ValueAnimator.areAnimatorsEnabled())
        panel.visibility = View.VISIBLE
        opener?.isSelected = true
        opener?.stateDescription = "Expanded"
        val actions = glass.row().apply {
            addView(glass.command("Apply", outlined = true) {
                val colors = draft ?: return@command
                val now = SystemClock.elapsedRealtime()
                previewPhase?.let { TvRgbClock.apply(it, now) }
                colors.save(settings)
                applied = colors
                close(restoreFocus = true)
            }, weight(glass))
            addView(glass.command("Cancel") { cancel() }, weight(glass))
            addView(glass.command("Reset colors") { change(TvColorSettings()) }, weight(glass))
        }
        val controls = glass.column()
        val sample = glass.column()
        val split = glass.row().apply {
            gravity = Gravity.TOP
            addView(controls, LinearLayout.LayoutParams(0, -2, 1.45f))
            addView(sample, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = glass.dp(12) })
        }
        panel.addView(split)
        panel.addView(actions)
        val themeRow = glass.column()
        val themes = TvTheme.entries.chunked(2).flatMap { line ->
            val row = glass.row()
            themeRow.addView(row)
            line.map { theme ->
                theme to choice(glass, theme.label, theme.accent) { change(active.preset(theme)) }
                    .also { row.addView(it, weight(glass)) }
            }
        }
        controls.addView(glass.label("Theme", 15, emphasis = true))
        controls.addView(themeRow)

        val accent = glass.label("", 13, color = OrbitStyle.muted)
        controls.addView(accent)
        val accentDefault = choice(glass, "Theme default") { change(active.copy(customAccent = null)) }
        val accentCustom = choice(glass, "Custom accent") {
            colorPicker(glass, "Custom accent", active.fixedAccent) { change(active.copy(customAccent = it)) }
        }
        controls.addView(glass.row().apply {
            addView(accentDefault, weight(glass))
            addView(accentCustom, weight(glass))
        })

        val rgb = choice(glass, "RGB lighting") { change(active.copy(rgbEnabled = !active.rgbEnabled)) }
        controls.addView(rgb)
        val rgbHint = glass.label("", 12, color = OrbitStyle.muted)
        controls.addView(rgbHint)
        controls.addView(glass.label("RGB mode", 14, emphasis = true))
        val spectra = TvSpectrum.entries.map { mode ->
            mode to choice(glass, mode.label) { change(active.copy(spectrum = mode)) }
        }
        controls.addView(glass.row().apply { spectra.forEach { (_, view) -> addView(view, weight(glass)) } })
        val speed = range(controls, glass, "Color speed", 6, 90, active.cycleSeconds, 2,
            display = { "$it s per cycle" }) { change(active.copy(cycleSeconds = it)) }

        controls.addView(glass.label("Background colors", 14, emphasis = true))
        val defaultBackgroundLabel = if (backdrop.style.vivid == null) "Follow app colors" else "Scene colors"
        val follow = choice(glass, defaultBackgroundLabel) { change(active.copy(customBackground = false)) }
        val custom = choice(glass, "Custom palette") { change(active.copy(customBackground = true)) }
        controls.addView(glass.row().apply { addView(follow, weight(glass)); addView(custom, weight(glass)) })
        val palette = glass.column().apply {
            addView(glass.label("Fixed background colors. App accents can still follow RGB.", 12, color = OrbitStyle.muted))
        }
        val primary = glass.command("Primary color") {
            colorPicker(glass, "Primary color", active.primary) { change(active.copy(primary = it)) }
        }
        val secondary = glass.command("Second color") {
            colorPicker(glass, "Second color", active.secondary) { change(active.copy(secondary = it)) }
        }
        palette.addView(glass.row().apply { addView(primary, weight(glass)); addView(secondary, weight(glass)) })
        val twoColors = choice(glass, "Use a second color") { change(active.copy(useSecondary = !active.useSecondary)) }
        palette.addView(twoColors)
        val paletteValue = glass.label("", 12, color = OrbitStyle.muted)
        palette.addView(paletteValue)
        controls.addView(palette)

        val tint = range(controls, glass, "Glass tint strength", 0, 100, active.tintStrength, 5) {
            change(active.copy(tintStrength = it))
        }
        glass.addCard(sample, "Preview", "This panel uses the current background and glass.") {
            minimumHeight = glass.dp(176)
            previewAccent = glass.label("Accent text", 16, emphasis = true).also(::addView)
            addView(glass.label("Focused control", 14, emphasis = true).apply {
                background = glass.surface(12)
                foreground = TvGlassSurfaces.focusForeground(context, 12, preview = true)
                setPadding(glass.dp(10), glass.dp(9), glass.dp(10), glass.dp(9))
            }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = glass.dp(12) })
            previewFill = glass.label("Filled button", 14, emphasis = true).apply {
                background = GradientDrawable().apply { cornerRadius = glass.dp(12).toFloat() }
                gravity = Gravity.CENTER
            }.also { addView(it, LinearLayout.LayoutParams(-1, glass.dp(43)).apply { topMargin = glass.dp(12) }) }
        }

        repaint = {
            val current = active
            themes.forEach { (theme, view) -> selected(view, theme == current.theme) }
            selected(accentDefault, current.customAccent == null)
            selected(accentCustom, current.customAccent != null)
            accentDefault.isEnabled = !current.rgbEnabled
            accentCustom.isEnabled = !current.rgbEnabled
            accentDefault.alpha = if (current.rgbEnabled) .65f else 1f
            accentCustom.alpha = accentDefault.alpha
            val suffix = if (current.rgbEnabled) " · Used when RGB is off." else ""
            accent.text = "Accent color · ${TvColorInput.display(current.fixedAccent)}$suffix"
            accent.compoundDrawablePadding = glass.dp(8)
            accent.setCompoundDrawables(swatch(current.fixedAccent, glass.dp(18)), null, null, null)
            selected(rgb, current.rgbEnabled)
            rgbHint.text = when {
                !current.rgbEnabled -> "Enable RGB to change its mode and speed."
                settings.getBoolean("reduced-motion", false) -> "RGB paused by reduced motion."
                else -> ""
            }
            rgbHint.visibility = if (rgbHint.text.isEmpty()) View.GONE else View.VISIBLE
            spectra.forEach { (mode, view) ->
                selected(view, mode == current.spectrum)
                view.isEnabled = current.rgbEnabled
                view.alpha = if (current.rgbEnabled) 1f else .65f
            }
            speed.isEnabled = current.rgbEnabled
            speed.progress = current.cycleSeconds
            selected(follow, !current.customBackground)
            selected(custom, current.customBackground)
            palette.visibility = if (current.customBackground) View.VISIBLE else View.GONE
            selected(twoColors, current.useSecondary)
            secondary.isEnabled = current.useSecondary
            secondary.alpha = if (current.useSecondary) 1f else .65f
            paletteValue.text = listOfNotNull(current.primary, current.secondary.takeIf { current.useSecondary })
                .joinToString("  ·  ", transform = TvColorInput::display)
            tint.progress = current.tintStrength
        }
        repaint?.invoke()
        lookChanged()
        paintAccent(latestAccent)
        themes.firstOrNull { (theme, _) -> theme == active.theme }?.second?.requestFocus()
        if (android.animation.ValueAnimator.areAnimatorsEnabled() && !settings.getBoolean("reduced-motion", false)) {
            panel.animate().cancel()
            panel.alpha = .58f
            panel.translationY = -glass.dp(7).toFloat()
            panel.animate().alpha(1f).translationY(0f).setDuration(150).start()
        }
    }

    private fun change(colors: TvColorSettings) {
        draft = colors
        repaint?.invoke()
        lookChanged()
    }

    private fun colorPicker(glass: SettingsGlass, title: String, color: Int, choose: (Int) -> Unit) {
        val originalDraft = active
        var hsv = TvColorInput.hsv(color)
        var current = color
        val body = glass.column().apply { setPadding(glass.dp(20), glass.dp(10), glass.dp(20), glass.dp(10)) }
        val hex = EditText(context).apply {
            hint = "#RRGGBB"
            contentDescription = "Hex color"
            setSingleLine(true)
            setTextColor(OrbitStyle.text)
            setText(TvColorInput.display(color))
            showOrbitTvFocus()
        }
        val sample = glass.label(TvColorInput.display(color), 15, emphasis = true)
        fun update(value: Int) {
            current = value
            sample.text = TvColorInput.display(value)
            sample.setCompoundDrawables(swatch(value, glass.dp(24)), null, null, null)
            sample.compoundDrawablePadding = glass.dp(10)
            hex.setText(TvColorInput.display(value))
            hex.error = null
        }
        body.addView(sample)
        val quick = listOf("Emerald" to TvTheme.EMERALD.accent, "Blue" to 0xff63a2fa.toInt(),
            "Purple" to 0xffa278ee.toInt(), "Rose" to TvTheme.ROSE.accent,
            "Amber" to TvTheme.AMBER.accent, "Silver" to 0xffcdd9e5.toInt())
        val swatches = linkedMapOf<Int, View>()
        fun paintSwatches() = swatches.forEach { (value, view) -> selected(view, current == value) }
        lateinit var hue: SeekBar
        lateinit var saturation: SeekBar
        lateinit var brightness: SeekBar
        for (line in quick.chunked(3)) {
            body.addView(glass.row().apply {
                line.forEach { (label, value) ->
                    val chip = choice(glass, label, value) {
                        hsv = TvColorInput.hsv(value)
                        hue.progress = hsv.hue
                        saturation.progress = hsv.saturation
                        brightness.progress = hsv.brightness
                        update(value)
                        paintSwatches()
                        choose(current)
                    }
                    swatches[value] = chip
                    addView(chip, weight(glass))
                }
            })
        }
        fun preview(updated: TvColorInput.Hsv) {
            hsv = updated
            update(updated.color())
            paintSwatches()
            choose(current)
        }
        hue = range(body, glass, "Hue", 0, 359, hsv.hue, 5, { "$it°" }) { preview(hsv.copy(hue = it)) }
        saturation = range(body, glass, "Saturation", 0, 100, hsv.saturation, 5) { preview(hsv.copy(saturation = it)) }
        brightness = range(body, glass, "Brightness", 0, 100, hsv.brightness, 5) { preview(hsv.copy(brightness = it)) }
        body.addView(hex)
        update(current)
        paintSwatches()
        val scroller = ScrollView(context).apply { addView(body) }
        val dialog = AlertDialog.Builder(context).setTitle(title).setView(scroller)
            .setNegativeButton("Cancel") { _, _ -> change(originalDraft) }.setPositiveButton("Use color", null).create()
        dialog.setOnCancelListener { change(originalDraft) }
        dialog.showOrbitDialog()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val valid = TvColorInput.parse(hex.text.toString())
            if (valid == null) hex.error = "Enter six hexadecimal digits, such as #63A2FA."
            else {
                choose(valid)
                dialog.dismiss()
            }
        }
        swatches.values.firstOrNull { it.isSelected }?.requestFocus() ?: swatches.values.firstOrNull()?.requestFocus()
    }

    private fun choice(glass: SettingsGlass, text: String, color: Int? = null, change: () -> Unit): LinearLayout =
        glass.command(text, swatch = color, outlined = true) { change() }.apply {
            addView(glass.label("✓", 14, emphasis = true).apply {
                tag = "tv-selected-mark"
                visibility = View.INVISIBLE
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            })
        }

    private fun selected(view: View, isSelected: Boolean) {
        view.isSelected = isSelected
        view.stateDescription = if (isSelected) "Selected" else "Not selected"
        view.findViewWithTag<View>("tv-selected-mark")?.visibility = if (isSelected) View.VISIBLE else View.INVISIBLE
        // Keep an independent selected marker alongside the remote focus outline.
        view.backgroundTintList = if (isSelected) ColorStateList.valueOf(0xba354b57.toInt()) else null
    }

    private fun range(parent: LinearLayout, glass: SettingsGlass, title: String, min: Int, max: Int,
                      value: Int, step: Int, display: (Int) -> String = { "$it%" }, update: (Int) -> Unit): SeekBar {
        val readout = glass.label(display(value), 13, color = OrbitStyle.muted)
        parent.addView(glass.row().apply {
            setPadding(glass.dp(10), glass.dp(5), glass.dp(8), 0)
            addView(glass.label(title, 14), LinearLayout.LayoutParams(0, -2, 1f))
            addView(readout)
        })
        return SeekBar(context).apply {
            contentDescription = title
            minimumHeight = glass.dp(42)
            this.min = min
            this.max = max
            progress = value.coerceIn(min, max)
            keyProgressIncrement = step
            isFocusable = true
            thumbTintList = ColorStateList.valueOf(OrbitStyle.text)
            progressTintList = ColorStateList.valueOf(OrbitGlass.readableAccent(latestAccent))
            showOrbitTvFocus()
            stateDescription = display(progress)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) = Unit
                override fun onStopTrackingTouch(bar: SeekBar) = Unit
                override fun onProgressChanged(bar: SeekBar, choice: Int, user: Boolean) {
                    readout.text = display(choice)
                    bar.stateDescription = display(choice)
                    if (user) update(choice)
                }
            })
            parent.addView(this, LinearLayout.LayoutParams(-1, -2))
        }
    }

    private fun weight(glass: SettingsGlass) = LinearLayout.LayoutParams(0, -2, 1f).apply {
        marginEnd = glass.dp(5)
    }

    private fun swatch(color: Int, size: Int) = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
        setStroke(1, Color.LTGRAY)
        setBounds(0, 0, size, size)
    }
}
