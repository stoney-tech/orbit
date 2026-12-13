package com.example.orbittv

import android.content.SharedPreferences
import org.json.JSONObject

internal enum class NebulaControl(val label: String, val minimum: Int, val maximum: Int, val initial: Int) {
    SENSITIVITY("Overall sensitivity", 20, 260, 100),
    SPEED("Movement speed", 25, 200, 100),
    CAMERA("Camera movement", 0, 150, 63),
    BRIGHTNESS("Brightness", 25, 140, 100),
    BASS("Bass sensitivity", 0, 240, 114),
    MIDS("Midrange sensitivity", 0, 240, 105),
    VOCAL("Vocal sensitivity", 0, 240, 100),
    HIGH("High-frequency sensitivity", 0, 240, 105),
    PERCUSSION("Percussion sensitivity", 0, 200, 102),
    NOTES("Note responsiveness", 0, 200, 102),
    COMPLEXITY("Scene complexity", 20, 100, 82),
    PARTICLES("Particle density", 0, 140, 75),
    TRAILS("Trail length", 0, 100, 65),
    DEPTH("Depth", 0, 150, 90),
    GLOW("Glow", 0, 100, 62),
    SATURATION("Saturation", 0, 100, 86),
    SMOOTHING("Audio smoothing", 0, 100, 46);
}

internal enum class NebulaPreset(val label: String, val tunnel: Float, val ribbons: Float,
                                private val adjustments: Map<NebulaControl,Int> = emptyMap()) {
    DEEP_SPACE("Deep Space", .56f, .54f),
    COSMIC_FLOW("Cosmic Flow", .30f, .92f, mapOf(
        NebulaControl.VOCAL to 145, NebulaControl.TRAILS to 88, NebulaControl.BASS to 91)),
    HARMONIC_DREAM("Harmonic Dream", .43f, .72f, mapOf(
        NebulaControl.NOTES to 164, NebulaControl.MIDS to 141, NebulaControl.SPEED to 77)),
    BASS_UNIVERSE("Bass Universe", .64f, .45f, mapOf(
        NebulaControl.BASS to 177, NebulaControl.DEPTH to 136, NebulaControl.CAMERA to 44)),
    LIQUID_ENERGY("Liquid Energy", .18f, 1f, mapOf(
        NebulaControl.TRAILS to 95, NebulaControl.PARTICLES to 42, NebulaControl.SMOOTHING to 66)),
    INFINITE_TUNNEL("Infinite Tunnel", 1f, .58f, mapOf(
        NebulaControl.CAMERA to 94, NebulaControl.DEPTH to 135, NebulaControl.PARTICLES to 108));

    fun value(control: NebulaControl): Int = adjustments[control] ?: control.initial
}

internal class NebulaTuning(val preset: NebulaPreset = NebulaPreset.DEEP_SPACE,
                            private val values: IntArray = NebulaControl.entries.map(preset::value).toIntArray(),
                            val reducedMotion: Boolean = false, val reducedFlashing: Boolean = true,
                            val stationaryCamera: Boolean = false) {
    fun percent(control: NebulaControl) = values[control.ordinal]
    operator fun get(control: NebulaControl) = percent(control) * .01f
}

internal class NebulaPreferences(private val settings: SharedPreferences) {
    data class Choice(val key: String, val label: String, val preset: NebulaPreset, val saved: Boolean = false)

    private val selectedKey = "nebula-selected"
    private val overrides = "nebula-override-"
    private val savedKey = "nebula-presets"
    private val basic = listOf(NebulaControl.SENSITIVITY, NebulaControl.SPEED, NebulaControl.CAMERA, NebulaControl.BRIGHTNESS)
    val basicControls get() = basic
    val advancedControls get() = NebulaControl.entries.filterNot(basic::contains)

    fun choices(): List<Choice> {
        val userPresets = savedPresets()
        return NebulaPreset.entries.map { Choice(it.name, it.label, it) } + userPresets.keys().asSequence()
            .sortedWith(String.CASE_INSENSITIVE_ORDER).mapNotNull { name ->
                val row = userPresets.optJSONObject(name) ?: return@mapNotNull null
                val base = NebulaPreset.entries.firstOrNull { it.name == row.optString("base") } ?: return@mapNotNull null
                Choice("custom:$name", name, base, true)
            }.toList()
    }

    fun selected(): Choice {
        val key = settings.getString(selectedKey, NebulaPreset.DEEP_SPACE.name)
        return choices().firstOrNull { it.key == key } ?: Choice(NebulaPreset.DEEP_SPACE.name, "Deep Space", NebulaPreset.DEEP_SPACE)
    }

    fun select(choice: Choice) {
        val edit = settings.edit().putString(selectedKey, choice.key)
        NebulaControl.entries.forEach { edit.remove(overrides + it.name) }
        edit.remove(overrides + "motion").remove(overrides + "flashing").remove(overrides + "stationary").apply()
    }

    fun set(control: NebulaControl, value: Int) {
        settings.edit().putInt(overrides + control.name, value.coerceIn(control.minimum, control.maximum)).apply()
    }

    fun setReducedMotion(value: Boolean) { settings.edit().putBoolean(overrides + "motion", value).apply() }
    fun setReducedFlashing(value: Boolean) { settings.edit().putBoolean(overrides + "flashing", value).apply() }
    fun setStationaryCamera(value: Boolean) { settings.edit().putBoolean(overrides + "stationary", value).apply() }

    fun tuning(): NebulaTuning {
        val choice = selected()
        val custom = if (choice.saved) savedPresets().optJSONObject(choice.label) else null
        val values = IntArray(NebulaControl.entries.size) { index ->
            val control = NebulaControl.entries[index]
            val initial = custom?.optInt(control.name, choice.preset.value(control)) ?: choice.preset.value(control)
            val legacy = if (!settings.contains(selectedKey) && control in legacyControls)
                settings.getInt("music-visual-SCOPE-${control.name}", initial) else initial
            settings.getInt(overrides + control.name, legacy).coerceIn(control.minimum, control.maximum)
        }
        return NebulaTuning(choice.preset, values, settings.getBoolean(overrides + "motion",
            custom?.optBoolean("motion", false) ?: false), settings.getBoolean(overrides + "flashing",
            custom?.optBoolean("flashing", true) ?: true), settings.getBoolean(overrides + "stationary",
            custom?.optBoolean("stationary", false) ?: false))
    }

    fun save(raw: String): Boolean {
        val name = raw.filterNot(Char::isISOControl).trim().take(48)
        if (name.isBlank()) return false
        val active = tuning()
        val value = JSONObject().put("base", active.preset.name)
            .put("motion", active.reducedMotion).put("flashing", active.reducedFlashing).put("stationary", active.stationaryCamera)
        NebulaControl.entries.forEach { value.put(it.name, active.percent(it)) }
        val all = savedPresets().put(name, value)
        settings.edit().putString(savedKey, all.toString()).apply()
        select(Choice("custom:$name", name, active.preset, true))
        return true
    }

    fun delete(choice: Choice) {
        if (!choice.saved) return
        val all = savedPresets()
        all.remove(choice.label)
        settings.edit().putString(savedKey, all.toString()).apply()
        restore()
    }

    fun restore() = select(Choice(NebulaPreset.DEEP_SPACE.name, NebulaPreset.DEEP_SPACE.label, NebulaPreset.DEEP_SPACE))

    private fun savedPresets() = runCatching { JSONObject(settings.getString(savedKey, "{}").orEmpty()) }.getOrElse { JSONObject() }

    companion object {
        private val legacyControls = setOf(NebulaControl.SENSITIVITY, NebulaControl.BASS, NebulaControl.GLOW,
            NebulaControl.SMOOTHING, NebulaControl.BRIGHTNESS)
    }
}
