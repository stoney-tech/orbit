package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class VisualizerLifecycleTest {
    private val events = mutableListOf<Pair<Boolean, MusicVisual>>()
    private val lifecycle = VisualizerLifecycle { enabled, mode -> events.add(enabled to mode) }
    private val scope = MusicVisual.SCOPE

    @Test fun hideThenDetachDisablesOnceWithoutAnotherDraw() {
        lifecycle.drawn(scope, true)
        repeat(2) { assertFalse(lifecycle.visibilityChanged(true, true, false, true)) }
        lifecycle.deactivateVisualizer()
        assertEquals(listOf(true to scope, false to scope), events)
        assertNull(lifecycle.mode)
    }

    @Test fun directDetachIsIdempotentForEveryMode() {
        for (mode in MusicVisual.values()) {
            events.clear()
            lifecycle.drawn(mode, true)
            repeat(2) { lifecycle.deactivateVisualizer() }
            assertEquals(listOf(true to mode, false to mode), events)
        }
    }

    @Test fun visibilityRestoresOnlyAfterUsableDraw() {
        lifecycle.drawn(scope, true)
        lifecycle.visibilityChanged(true, true, false, true)
        assertTrue(lifecycle.visibilityChanged(true, true, true, true))
        lifecycle.drawn(scope, false)
        assertNull(lifecycle.mode)
        repeat(2) { lifecycle.drawn(scope, true) }
        assertEquals(listOf(true to scope, false to scope, true to scope), events)
    }

    @Test fun screenAndWindowMustBothReturn() {
        val mode = MusicVisual.LINES
        lifecycle.drawn(mode, true)
        assertFalse(lifecycle.visibilityChanged(true, false, true, true))
        assertFalse(lifecycle.visibilityChanged(true, true, true, false))
        assertTrue(lifecycle.visibilityChanged(true, true, true, true))
        lifecycle.drawn(mode, true)
        assertFalse(lifecycle.visibilityChanged(true, true, true, false))
        assertEquals(listOf(true to mode, false to mode, true to mode, false to mode), events)
    }

    @Test fun reconnectRejectsStaleSlotAndReplaysOnlyCurrentState() {
        val mode = MusicVisual.XBOX
        lifecycle.drawn(mode, true)
        lifecycle.sync(mode, usable = false, reconnect = true)
        assertNull(lifecycle.mode)
        events.clear()
        lifecycle.sync(mode, usable = false, reconnect = true)
        lifecycle.sync(mode, usable = true, reconnect = false)
        assertEquals(listOf(false to mode), events)
        lifecycle.drawn(mode, true)
        events.clear()
        lifecycle.sync(mode, usable = true, reconnect = true)
        assertEquals(listOf(true to mode), events)
    }

    @Test fun modeChangeBeforeRebindCannotEnableReplacement() {
        lifecycle.drawn(scope, true)
        lifecycle.sync(MusicVisual.XBOX, usable = true, reconnect = true)
        assertEquals(listOf(true to scope, false to scope), events)
        assertNull(lifecycle.mode)
    }
}
