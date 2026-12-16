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
            val store = mutableMapOf(old to "HIGH")
            if (existing != null) store[key] = existing
            val editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) {
                proxy, method, args ->
                when (method.name) {
                    "putString" -> { store[args[0] as String] = args[1] as String; proxy }
                    "remove" -> { store.remove(args[0]); proxy }
                    "apply" -> null
                    else -> error(method.name)
                }
            }
            val prefs = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) {
                _, method, args ->
                when (method.name) {
                    "getString" -> store[args[0]] ?: args[1]
                    "contains" -> store.containsKey(args[0])
                    "edit" -> editor
                    else -> error(method.name)
                }
            } as SharedPreferences
            val visual = VisualPreferences(prefs)
            assertEquals(existing ?: "HIGH", visual.quality(MusicVisual.SCOPE).name)
            assertFalse(store.containsKey(old))
            visual.restore(MusicVisual.SCOPE)
            assertEquals(VisualQuality.AUTO, VisualPreferences(prefs).quality(MusicVisual.SCOPE))
        }
    }
}
