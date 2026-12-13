package com.example.orbittv

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TvAppearancePreferencesTest {
    @Test fun legacyAccentAndCycleMigrateWithoutWritingPreferences() {
        val preset = Store(mapOf("accent" to TvTheme.INDIGO.accent, "cycle-rgb" to true))
        assertEquals(TvColorSettings(theme = TvTheme.INDIGO, rgbEnabled = true), TvColorSettings.read(preset.prefs))
        val custom = Store(mapOf("accent" to blue, "cycle-rgb" to false))
        assertEquals(TvColorSettings(customAccent = blue), TvColorSettings.read(custom.prefs))
        assertEquals(0, preset.commits + custom.commits)
    }

    @Test fun draftAndResetOnlyWriteColorStateOnApply() {
        val unrelated = mapOf("tv-background-style" to "ORBITAL_WAVES", "background-speed" to 70,
            "reduced-motion" to true, "background-intensity" to 95, "autoplay" to false)
        val store = Store(unrelated)
        val initial = TvColorSettings.read(store.prefs)
        val draft = initial.copy(theme = TvTheme.ROSE, customAccent = blue, rgbEnabled = true,
            cycleSeconds = 24, spectrum = TvSpectrum.SOFT, customBackground = true,
            primary = purple, secondary = blue, useSecondary = true, tintStrength = 73)
        assertEquals(initial, TvColorSettings.read(store.prefs))
        assertEquals(unrelated, store.values)
        draft.save(store.prefs)
        assertEquals(1, store.commits)
        assertEquals(draft, TvColorSettings.read(store.prefs))

        val reset = TvColorSettings()
        assertEquals(draft, TvColorSettings.read(store.prefs))
        reset.save(store.prefs)
        assertEquals(2, store.commits)
        assertEquals(reset, TvColorSettings.read(store.prefs))
        assertEquals(unrelated, store.values.filterKeys { it in unrelated })
    }

    @Test fun paletteAndFixedAccentRemainIndependentOfSpectrum() {
        val fixed = TvColorSettings(customAccent = blue, customBackground = true, primary = purple,
            secondary = blue, useSecondary = true)
        assertEquals(blue, fixed.withPhase(180.0))
        val cycling = fixed.copy(rgbEnabled = true)
        assertNotEquals(cycling.withPhase(0.0), cycling.withPhase(85.0))
        assertEquals(blue, cycling.copy(rgbEnabled = false).fixedAccent)
        val newTheme = cycling.preset(TvTheme.AMBER)
        assertEquals(TvTheme.AMBER.accent, newTheme.fixedAccent)
        assertTrue(newTheme.rgbEnabled)
        assertEquals(purple, newTheme.backgroundPrimary)
        assertEquals(blue, newTheme.backgroundSecondary)
        val follows = newTheme.copy(customBackground = false)
        assertNull(follows.backgroundPrimary)
        assertNull(follows.backgroundSecondary)
        assertEquals(newTheme, follows.copy(customBackground = true))
        assertNull(newTheme.copy(useSecondary = false).backgroundSecondary)
        assertTrue(TvColorInput.hsv(cycling.copy(spectrum = TvSpectrum.SOFT).withPhase(8.0)).saturation <
            TvColorInput.hsv(cycling.withPhase(8.0)).saturation)
    }

    @Test fun rateChangesAndReducedMotionPreservePhase() {
        val phase = TvRgbPhase()
        val normal = TvColorSettings(rgbEnabled = true, cycleSeconds = 18)
        val faster = normal.copy(cycleSeconds = 9)
        assertEquals(0.0, phase.step(normal, 0, true), .01)
        assertEquals(90.0, phase.step(normal, 4500, true), .01)
        assertEquals(90.0, phase.step(faster, 4500, true), .01)
        assertEquals(180.0, phase.step(faster, 6750, false), .01)
        assertEquals(180.0, phase.step(faster, 15000, false), .01)
        assertTrue(faster.rgbEnabled)
        assertEquals(180.0, phase.step(faster, 15000, true), .01)
        assertEquals(270.0, phase.step(faster, 17250, true), .01)
    }

    @Test fun previewCanBeDroppedWhileAppliedRgbAdvances() {
        val applied = TvColorSettings(rgbEnabled = true, cycleSeconds = 18)
        val faster = applied.copy(cycleSeconds = 6)
        val before = TvRgbClock.appliedAccent(applied, 1000, true)
        val draftClock = TvRgbClock.begin(applied, 1000, true)
        val initialDegrees = draftClock.degrees
        draftClock.step(faster, 1000, true)
        val draft = faster.withPhase(draftClock.step(faster, 3500, true))
        val after = TvRgbClock.appliedAccent(applied, 3500, true)
        assertEquals(applied.withPhase((initialDegrees + 50.0) % 360), after)
        assertNotEquals(before, after)
        assertNotEquals(draft, after)
    }

    @Test fun hexColorsAreOpaqueAndRejectIncompleteOrInvalidInput() {
        assertEquals(blue, TvColorInput.parse("  #4393eC  "))
        assertEquals(blue, TvColorInput.parse("4393ec"))
        assertEquals("#4393EC", TvColorInput.display(blue))
        for (bad in listOf("", "#123", "#FF4393EC", "13GGEC", "#-123AB", "##4393EC")) {
            assertNull(bad, TvColorInput.parse(bad))
        }
        assertFalse(TvColorSettings().rgbEnabled)
    }

    private class Store(initial: Map<String, Any>) {
        val values = initial.toMutableMap()
        var commits = 0
        val prefs = Proxy.newProxyInstance(SharedPreferences::class.java.classLoader,
            arrayOf(SharedPreferences::class.java)) { _, method, args ->
            when (method.name) {
                "getString", "getBoolean", "getInt" -> values[args[0]] ?: args[1]
                "edit" -> editor()
                else -> error("Unexpected read: ${method.name}")
            }
        } as SharedPreferences

        private fun editor(): SharedPreferences.Editor {
            val updates = mutableMapOf<String, Any>()
            return Proxy.newProxyInstance(SharedPreferences.Editor::class.java.classLoader,
                arrayOf(SharedPreferences.Editor::class.java)) { proxy, method, args ->
                when (method.name) {
                    "putString", "putBoolean", "putInt" -> {
                        updates[args[0] as String] = args[1]
                        proxy
                    }
                    "apply" -> {
                        values.putAll(updates)
                        commits++
                        null
                    }
                    else -> error("Unexpected write: ${method.name}")
                }
            } as SharedPreferences.Editor
        }
    }

    private companion object {
        const val blue = 0xff4393ec.toInt()
        const val purple = 0xff885fe3.toInt()
    }
}
