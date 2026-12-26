package com.example.orbittv

import android.content.SharedPreferences
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/** Optional scene choices leave the established palette and backdrop preferences intact. */
internal data class ReactiveAppearance(
    val background: ReactiveBackground = ReactiveBackground.EXISTING,
    val audioReactive: Boolean = false,
    val effects: Boolean = true,
    val intensity: Int = 80,
    val sensitivity: Int = 100,
    val quality: VisualQuality = VisualQuality.AUTO,
    val glassLight: Int = 50,
    val jelly: Int = 50,
    val palette: DimensionPalette = DimensionPalette.ORIGINAL,
) {
    fun save(settings: SharedPreferences, glass: GlassPreferences) {
        settings.edit()
            .putString("reactive-background", background.id)
            .putBoolean("reactive-audio", audioReactive)
            .putBoolean("reactive-effects", effects)
            .putInt("reactive-intensity", intensity)
            .putInt("reactive-sensitivity", sensitivity)
            .putString("reactive-quality", quality.name)
            .putInt(glass.key(GlassAdjustment.LIGHT), glassLight)
            .putInt(glass.key(GlassAdjustment.JELLY), jelly)
            .putString("reactive-palette", palette.name)
            .apply()
    }

    companion object {
        val qualities = listOf(VisualQuality.AUTO, VisualQuality.LOW, VisualQuality.BALANCED, VisualQuality.HIGH)

        fun read(settings: SharedPreferences, glass: GlassPreferences): ReactiveAppearance {
            val background = ReactiveBackground.saved(settings.getString("reactive-background", null))
            return ReactiveAppearance(
                background = background,
                audioReactive = settings.getBoolean("reactive-audio", background != ReactiveBackground.EXISTING),
                effects = settings.getBoolean("reactive-effects", true),
                intensity = settings.getInt("reactive-intensity", 80).coerceIn(0, 100),
                sensitivity = settings.getInt("reactive-sensitivity", 100).coerceIn(20, 200),
                quality = qualities.firstOrNull { it.name == settings.getString("reactive-quality", null) }
                    ?: VisualQuality.AUTO,
                glassLight = glass.value(GlassAdjustment.LIGHT),
                jelly = glass.value(GlassAdjustment.JELLY),
                palette = DimensionPalette.saved(settings.getString("reactive-palette", null)),
            )
        }
    }
}

/** One reversible appearance preview, with no writes until Apply. */
internal class ReactiveAppearancePanel(
    private val settings: SharedPreferences,
    private val glass: GlassPreferences,
    private val lookChanged: () -> Unit,
) {
    private var draft: ReactiveAppearance? = null
    private var audioEdited = false
    val active get() = draft ?: ReactiveAppearance.read(settings, glass)
    private var editor: LinearLayout? = null
    private var opener: View? = null
    private var summary: TextView? = null

    fun addTo(parent: LinearLayout, ui: SettingsGlass) {
        ui.addCard(parent, "Reactive graphics") {
            summary = ui.label(summary(), 13, color = OrbitStyle.muted).also(::addView)
            opener = ui.command("Customize reactive graphics", trailing = SettingsGlass.chevron) {
                if (draft != null) cancel() else open(ui)
            }.also(::addView)
            editor = ui.column().apply { visibility = View.GONE }.also(::addView)
        }
    }

    private fun summary(): String = active.background.label + if (active.effects && active.audioReactive) " · Music reactive" else ""

    private fun update(value: ReactiveAppearance) {
        draft = value
        summary?.text = summary()
        lookChanged()
    }

    private fun open(ui: SettingsGlass) {
        draft = active
        audioEdited = settings.contains("reactive-audio")
        opener?.isSelected = true
        opener?.stateDescription = "Expanded"
        editor?.visibility = View.VISIBLE
        rebuild(ui, focusFirst = true)
    }

    private fun rebuild(ui: SettingsGlass, focusFirst: Boolean) {
        val panel = editor ?: return
        panel.removeAllViews()
        var audioToggle: android.widget.Switch? = null
        val styleValue = ui.label(active.background.label, 13, color = OrbitStyle.muted)
        val styleButton = ui.command("Background layer", trailing = SettingsGlass.chevron) { anchor ->
            ui.popup(anchor, "Background layer") { choices, popup ->
                ReactiveBackground.entries.forEach { mode ->
                    choices.addView(ui.command(mode.label, selected = active.background == mode) {
                        popup.dismiss()
                        // A newly selected reactive scene is live by default until the user chooses otherwise.
                        val enableAudio = !audioEdited &&
                            active.background == ReactiveBackground.EXISTING && mode != ReactiveBackground.EXISTING
                        update(active.copy(background = mode, audioReactive = active.audioReactive || enableAudio))
                        styleValue.text = mode.label
                        if (enableAudio) audioToggle?.isChecked = true
                    })
                }
            }
        }
        panel.addView(styleButton)
        panel.addView(styleValue)
        ui.toggle(panel, "Graphics effects", active.effects) { update(active.copy(effects = it)) }
        ui.toggle(panel, "React to music", active.audioReactive) {
            audioEdited = true
            update(active.copy(audioReactive = it))
        }
        audioToggle = panel.getChildAt(panel.childCount - 1) as? android.widget.Switch
        ui.range(panel, "Reactive intensity", active.intensity, 0, 100) { update(active.copy(intensity = it)) }
        ui.range(panel, "Audio sensitivity", active.sensitivity, 20, 200) { update(active.copy(sensitivity = it)) }
        val qualityValue = ui.label(active.quality.label, 13, color = OrbitStyle.muted)
        panel.addView(ui.command("Scene quality", trailing = SettingsGlass.chevron) { anchor ->
            ui.popup(anchor, "Scene quality") { choices, popup ->
                ReactiveAppearance.qualities.forEach { quality ->
                    choices.addView(ui.command(quality.label, selected = active.quality == quality) {
                        popup.dismiss()
                        update(active.copy(quality = quality))
                        qualityValue.text = quality.label
                    })
                }
            }
        })
        panel.addView(qualityValue)
        val paletteValue = ui.label(active.palette.label, 13, color = OrbitStyle.muted)
        panel.addView(ui.command("Dimension palette", trailing = SettingsGlass.chevron) { anchor ->
            ui.popup(anchor, "Dimension palette") { choices, popup ->
                DimensionPalette.entries.forEach { palette ->
                    choices.addView(ui.command(palette.label, selected = active.palette == palette) {
                        popup.dismiss()
                        update(active.copy(palette = palette))
                        paletteValue.text = palette.label
                    })
                }
            }
        })
        panel.addView(paletteValue)
        ui.range(panel, "Glass illumination", active.glassLight, 0, 100) { update(active.copy(glassLight = it)) }
        ui.range(panel, "Glass elasticity", active.jelly, 0, 100) { update(active.copy(jelly = it)) }
        panel.addView(ui.row().apply {
            fun weight() = LinearLayout.LayoutParams(0, -2, 1f)
            addView(ui.command("Apply", outlined = true) {
                active.save(settings, glass)
                close(restoreFocus = true)
            }, weight())
            addView(ui.command("Cancel") { cancel() }, weight())
            addView(ui.command("Reset") {
                audioEdited = false
                update(ReactiveAppearance())
                rebuild(ui, focusFirst = true)
            }, weight())
        })
        if (focusFirst) styleButton.requestFocus()
    }

    fun cancel(): Boolean {
        if (draft == null) return false
        close(restoreFocus = true)
        return true
    }

    private fun close(restoreFocus: Boolean) {
        draft = null
        editor?.removeAllViews()
        editor?.visibility = View.GONE
        summary?.text = summary()
        opener?.isSelected = false
        opener?.stateDescription = "Collapsed"
        lookChanged()
        if (restoreFocus) opener?.requestFocus()
    }

    fun detach() {
        // A route rebuild discards its unsaved preview; no preference is written.
        draft = null
        editor = null
        opener = null
        summary = null
    }
}
