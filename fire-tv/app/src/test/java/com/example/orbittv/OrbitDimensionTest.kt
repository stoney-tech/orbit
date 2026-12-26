package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class OrbitDimensionTest {
    private val signal = WebsiteXboxSignal()
    private fun step(motion: DimensionMotion, options: MusicVisualOptions, seconds: Float, allowMotion: Boolean = true,
                     now: Long = 0L) = motion.advance(MusicVisual.PRISM, options, signal, seconds, allowMotion,
        true, .2f, 0xff47bfff.toInt(), 1f, now)

    @Test fun journeyRetainsTravelAndVisitsFiveDistinctWorlds() {
        val journey = DimensionMotion()
        val visited = mutableSetOf<Int>()
        var previous = -1f
        repeat(170 * 30) {
            val next = step(journey, MusicVisualOptions(), 1f / 30f)
            visited.add(next.to)
            assertTrue(next.travel >= previous)
            assertTrue(next.blend in 0f..1f)
            previous = next.travel
        }
        assertEquals((0..4).toSet(), visited)
    }

    @Test fun manualAndFrozenRequestsSettleWithNoCameraReset() {
        val m = DimensionMotion()
        val original = step(m, MusicVisualOptions(world = PrismWorld.TUNNEL), .1f).travel
        val transition = step(m, MusicVisualOptions(world = PrismWorld.CATHEDRAL), .1f)
        assertEquals(1, transition.to)
        assertTrue(transition.blend < 1f)
        val before = transition.travel
        val frozen = step(m, MusicVisualOptions(world = PrismWorld.PORTALS), .1f, false)
        assertEquals(3, frozen.to)
        assertEquals(3, frozen.from)
        assertEquals(1f, frozen.blend, 0f)
        assertEquals(before, frozen.travel, 0f)
        assertTrue(before > original)
    }

    @Test fun actualBandsAndReleaseAreBoundedAndPlaybackIndependent() {
        signal.reactive.available = true
        signal.reactive.epoch = 1
        signal.reactive.captureNanos = 10L
        signal.reactive.bands[0] = .8f; signal.reactive.bands[1] = .6f
        signal.reactive.bands[3] = .9f; signal.reactive.bands[5] = .75f
        signal.reactive.onset = .5f
        val model = DimensionMotion()
        val active = step(model, MusicVisualOptions(), .05f, now = 10L)
        assertTrue(active.bass in .6f..1f)
        assertEquals(.75f, active.treble, .00001f)
        val level = active.bass
        signal.silence()
        repeat(30) { step(model, MusicVisualOptions(), .1f, now = 1_000_000_000L) }
        assertTrue(step(model, MusicVisualOptions(), .1f).bass < level * .001f)
    }

    @Test fun longCoordinatesStayBoundedAndQuietHasNoInventedEnergy() {
        val model = DimensionMotion()
        repeat(15000) {
            val frame = step(model, MusicVisualOptions(speed = 2f), .25f)
            assertTrue(frame.travel >= 0f && frame.travel <= DimensionMotion.coordinatePeriod.toFloat())
            assertTrue(frame.time >= 0f && frame.time <= DimensionMotion.coordinatePeriod.toFloat())
            assertEquals(0f, frame.rms, 0f)
            assertEquals(0f, frame.bass, 0f)
        }
    }

    @Test fun existingPresetsMigrateAndNewWorldsRetainStableIdentities() {
        assertEquals(MusicVisual.PLASMA_TERRAIN, MusicVisual.saved("Plasma Terrain"))
        assertEquals(MusicVisual.PLASMA_TERRAIN, MusicVisual.saved("Neon Rift"))
        assertEquals(MusicVisual.OBSIDIAN, MusicVisual.saved("Obsidian"))
        assertEquals(MusicVisual.PRISM, MusicVisual.saved("Prism"))
        assertEquals(MusicVisual.PHOSPHOR, MusicVisual.saved("Phosphor"))
        for (world in PrismWorld.entries) assertEquals(world, PrismWorld.saved(world.name))
        for (background in ReactiveBackground.entries) assertEquals(background, ReactiveBackground.saved(background.id))
        assertEquals(DimensionMotion.artistSeed("Artist", "Album"), DimensionMotion.artistSeed("Artist", "Album"), 0f)
        assertNotEquals(DimensionMotion.artistSeed("Artist", "Album"), DimensionMotion.artistSeed("Other", "Record"))
    }

    @Test fun journeyFlagAndMonoFallbackDoNotAlterTheSavedChoice() {
        val model = DimensionMotion()
        assertTrue(step(model, MusicVisualOptions(world = PrismWorld.JOURNEY), .1f).autoJourney)
        assertFalse(step(model, MusicVisualOptions(world = PrismWorld.LIQUID), .1f).autoJourney)
        val options = MusicVisualOptions(phosphorMode = PhosphorMode.XY)
        signal.stereo.available = true
        signal.stereo.channels = 1
        fun phosphor() = model.advance(MusicVisual.PHOSPHOR, options, signal, .1f, true, true,
            .2f, 0xff47bfff.toInt(), 1f, 0L)
        assertEquals(PhosphorMode.WAVEFORM, phosphor().phosphorMode)
        assertEquals(PhosphorMode.XY, options.phosphorMode)
        signal.stereo.channels = 2
        assertEquals(PhosphorMode.XY, phosphor().phosphorMode)
    }

    @Test fun presentationWaitsForLinkedPairAndAlwaysCompletesTheLatestRequest() {
        val state = DimensionPresentation()
        state.initialize(0, 0f)
        state.advance(1, .2f, false, false, false)
        assertTrue(state.settled)
        assertEquals(0, state.to)
        state.advance(2, .4f, false, true, true)
        assertEquals(0, state.from)
        assertEquals(2, state.to)
        assertEquals(0f, state.blend, 0f)
        state.advance(4, .6f, false, true, true)
        assertEquals(2, state.to)
        assertTrue(state.blend > 0f)
        repeat(20) { state.advance(4, .8f + it * .2f, false, true, true) }
        assertEquals(4, state.to)
        assertEquals(2, state.from)
        state.advance(3, 4.8f, true, true, false)
        assertTrue(state.settled)
        assertEquals(3, state.to)
    }

    @Test fun presentationWrapUsesLocalElapsedAndUnavailableSnapKeepsTheDisplayedWorld() {
        val state = DimensionPresentation()
        state.initialize(4, 3071.6f)
        state.advance(0, 3071.8f, false, true, true)
        state.advance(0, .1f, false, true, true)
        assertTrue(state.blend in .01f.. .1f)
        state.advance(3, .2f, true, false, false)
        assertEquals(0, state.to)
        state.advance(3, .4f, true, true, false)
        assertTrue(state.settled)
        assertEquals(3, state.to)
    }

    @Test fun cameraRateDoesNotDependOnNormalRenderCadence() {
        val a = DimensionMotion()
        val b = DimensionMotion()
        repeat(300) { step(a, MusicVisualOptions(), 1f/30f) }
        repeat(600) { step(b, MusicVisualOptions(), 1f/60f) }
        assertEquals(step(a, MusicVisualOptions(), 0f).travel, step(b, MusicVisualOptions(), 0f).travel, .01f)
    }

    @Test fun manualReversalHonoursTheLastChoiceWithoutWaitingForAJourney() {
        val state = DimensionPresentation()
        state.initialize(0, 0f)
        fun request(to: Int, time: Float) = state.advance(to, time, false, true, true, manual = true)
        request(3, .01f)
        request(3, .19f)
        val halfway = state.blend
        request(2, .22f)
        assertTrue(state.blend < halfway)
        request(4, .35f)
        assertTrue(state.settled)
        assertEquals(0, state.to)
        request(4, .37f)
        request(4, .91f)
        request(4, 1.22f)
        assertTrue(state.settled)
        assertEquals(4, state.to)
    }

    @Test fun firstSurfaceSnapshotRetainsClockAndSelectedWorldWithoutConsumingAudio() {
        val motion = DimensionMotion()
        val before = step(motion, MusicVisualOptions(world = PrismWorld.TUNNEL), .25f)
        val originalTime = before.time
        val out = DimensionFrame()
        motion.prime(out, MusicVisual.PRISM, MusicVisualOptions(world = PrismWorld.LIQUID), .62f)
        assertEquals(4, out.to)
        assertEquals(4, out.from)
        assertEquals(originalTime, out.time, 0f)
        assertEquals(0, before.to)
        assertEquals(.62f, out.seed, 0f)
        step(motion, MusicVisualOptions(world = PrismWorld.PORTALS), .05f)
        step(motion, MusicVisualOptions(world = PrismWorld.MANDALA), .05f)
        assertEquals(4, step(motion, MusicVisualOptions(world = PrismWorld.LIQUID), .01f).to)
    }
}
