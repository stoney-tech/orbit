package com.example.orbittv

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ReactiveAppearanceTest {
    @Test fun existingPreferencesAreNotReinterpretedDuringUpgrade() {
        val saved = mutableMapOf<String, Any>("visualizer" to "Xbox", "glass-light" to 65,
            "tv-background-style" to "VELVET_NEBULA", "background-speed" to 75)
        val original = saved.toMap()
        val prefs = preferences(saved)
        val look = ReactiveAppearance.read(prefs, GlassPreferences(prefs))
        assertEquals(ReactiveBackground.EXISTING, look.background)
        assertFalse(look.audioReactive)
        assertEquals(65, look.glassLight)
        assertEquals(original, saved)
    }

    @Test fun draftHasNoSideEffectsAndAcceptedValuesRoundTripTogether() {
        val saved = mutableMapOf<String, Any>("visualizer" to "Oscilloscope", "background-speed" to 80)
        val prefs = preferences(saved)
        val glass = GlassPreferences(prefs)
        val original = ReactiveAppearance.read(prefs, glass)
        val preview = original.copy(background = ReactiveBackground.PLASMA_TERRAIN, audioReactive = true,
            quality = VisualQuality.HIGH, intensity = 72, sensitivity = 112, glassLight = 67, jelly = 28)
        assertEquals(original, ReactiveAppearance.read(prefs, glass))
        preview.save(prefs, glass)
        assertEquals(preview, ReactiveAppearance.read(prefs, glass))
        assertEquals("Oscilloscope", saved["visualizer"])
        assertEquals(80, saved["background-speed"])
    }

    @Test fun unknownIdsAndOutOfRangeInputFallBackWithoutOverwritingSavedData() {
        val saved = mutableMapOf<String, Any>("reactive-background" to "future", "reactive-quality" to "future",
            "reactive-intensity" to -9, "reactive-sensitivity" to 350)
        val original = saved.toMap()
        val prefs = preferences(saved)
        val look = ReactiveAppearance.read(prefs, GlassPreferences(prefs))
        assertEquals(ReactiveBackground.EXISTING, look.background)
        assertEquals(VisualQuality.AUTO, look.quality)
        assertEquals(0, look.intensity)
        assertEquals(200, look.sensitivity)
        assertEquals(original, saved)
    }

    private fun preferences(values: MutableMap<String, Any>): SharedPreferences {
        return Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, args ->
            when (method.name) {
                "getString", "getInt", "getBoolean" -> values[args[0]] ?: args[1]
                "contains" -> values.containsKey(args[0])
                "edit" -> {
                    val draft = mutableMapOf<String, Any>()
                    Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { editor, change, input ->
                        when (change.name) {
                            "putString", "putInt", "putBoolean" -> {
                                draft[input[0] as String] = input[1]!!
                                editor
                            }
                            "apply" -> { values.putAll(draft); null }
                            else -> error(change.name)
                        }
                    }
                }
                else -> error(method.name)
            }
        } as SharedPreferences
    }
}
