package com.example.orbittv

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.junit.Assert.*
import org.junit.Test

class VisualizerIdleTest {
    @Test fun deliberateCadenceAndPausedXboxDoNotLowerQuality() {
        for (interval in listOf(.033f, .042f)) {
            val quality = VisualizerFrameQuality(2)
            repeat(600) {
                assertEquals(2, quality.update(MusicVisual.SCOPE, VisualQuality.AUTO, interval, interval))
            }
            repeat(120) { quality.update(MusicVisual.SCOPE, VisualQuality.AUTO, interval * 2, interval) }
            assertEquals(0, quality.update(MusicVisual.SCOPE, VisualQuality.AUTO, interval, interval))
            repeat(600) {
                assertEquals(2, quality.update(MusicVisual.XBOX, VisualQuality.AUTO, interval, throttled = true))
            }
        }
    }

    @Test fun pauseAndQuietNeedThreeSecondsAndHysteresisPreventsChatter() {
        for (level in listOf(0f, .0008f)) {
            val gate = VisualizerIdle()
            assertFalse(gate.update(0, level))
            assertFalse(gate.update(2999, level))
            assertTrue(gate.update(3000, level))
            assertTrue(gate.update(3100, .002f))
            assertFalse(gate.update(3200, .003f))
            assertFalse(gate.update(6300, .002f))
            assertFalse(gate.update(6400, level))
            assertFalse(gate.update(9300, .01f))
            assertFalse(gate.update(9500, level))
        }
    }

    @Test fun settlingClearsEveryRowAndInvalidatesCachedGeometry() {
        val wave = FloatArray(LinuxFallingLines.fallingPoints) { .5f }
        val rows = Array(LinuxFallingLines.fallingRows) { wave.copyOf() }
        val dirty = BooleanArray(rows.size)
        clearFallingHistory(wave, rows, dirty)
        assertTrue(wave.all { it == 0f })
        assertTrue(rows.all { row -> row.all { it == 0f } })
        assertTrue(dirty.all { it })
    }

    @Test fun migrationConsumesLegacyQualityWithoutOverwritingScopeOrUndoingReset() {
        for (existing in listOf(null, "LOW")) {
            val old = "music-visual-NEBULA-quality"
            val key = "music-visual-SCOPE-quality"
            val store = mutableMapOf<String, Any>(old to "HIGH")
            if (existing != null) store[key] = existing
            val prefs = preferences(store)
            val visual = VisualPreferences(prefs)
            assertEquals(existing ?: "HIGH", visual.quality(MusicVisual.SCOPE).name)
            assertFalse(store.containsKey(old))
            visual.restore(MusicVisual.SCOPE)
            assertEquals(VisualQuality.AUTO, VisualPreferences(prefs).quality(MusicVisual.SCOPE))
        }
    }

    @Test fun tubesAndLegacyChoicesKeepTheirRenderer() {
        for (tv in listOf(false, true)) {
            for (mode in MusicVisual.entries) assertEquals(mode, MusicVisual.saved(mode.label, tv))
            assertEquals(MusicVisual.TUBES, MusicVisual.saved(" TUBES ", tv))
            assertEquals(MusicVisual.XBOX, MusicVisual.saved(null, tv))
            assertEquals(MusicVisual.LINES, MusicVisual.saved("lines", tv))
            assertFalse(MusicVisual.TUBES.usesCanvas)
        }
    }

    @Test fun tubesInheritsOnlyMissingXboxSettingsOnce() {
        val prefs = preferences(mutableMapOf(
            "visualizer" to "Xbox",
            "music-visual-XBOX-SPEED" to 125,
            "music-visual-XBOX-SENSITIVITY" to 130,
            "music-visual-XBOX-BRIGHTNESS" to 90,
            "music-visual-XBOX-quality" to "HIGH",
            "music-visual-TUBES-BRIGHTNESS" to 75
        ))
        val visual = VisualPreferences(prefs)
        assertEquals(MusicVisual.XBOX, visual.mode)
        val tubes = MusicVisual.TUBES
        assertEquals(125, visual.value(tubes, VisualAdjustment.SPEED))
        assertEquals(130, visual.value(tubes, VisualAdjustment.SENSITIVITY))
        assertEquals(75, visual.value(tubes, VisualAdjustment.BRIGHTNESS))
        assertEquals(VisualQuality.HIGH, visual.quality(tubes))
        visual.set(tubes, VisualAdjustment.SPEED, 80)
        assertEquals(125, visual.value(MusicVisual.XBOX, VisualAdjustment.SPEED))
        visual.mode = tubes
        visual.restore(tubes)
        val reopened = VisualPreferences(prefs)
        assertEquals(tubes, reopened.mode)
        assertEquals(100, reopened.value(tubes, VisualAdjustment.SPEED))
        assertEquals(VisualQuality.AUTO, reopened.quality(tubes))
    }

    private fun preferences(store: MutableMap<String, Any>): SharedPreferences {
        val editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) {
            proxy, method, args ->
            when (method.name) {
                "putString", "putBoolean", "putInt" -> { store[args[0] as String] = args[1]!!; proxy }
                "remove" -> { store.remove(args[0]); proxy }
                "apply" -> null
                else -> error(method.name)
            }
        }
        return Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) {
            _, method, args ->
            when (method.name) {
                "getString", "getInt" -> store[args[0]] ?: args[1]
                "contains" -> store.containsKey(args[0])
                "edit" -> editor
                else -> error(method.name)
            }
        } as SharedPreferences
    }
}
