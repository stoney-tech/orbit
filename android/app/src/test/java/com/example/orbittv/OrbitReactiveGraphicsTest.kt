package com.example.orbittv

import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

class OrbitReactiveGraphicsTest {
    @Test fun representativeEqualLevelTonesPeakInTheirSixBands() {
        val size = WebsiteXboxMath.xboxFftSize
        val fft = OrbitSpectrum(size, webAudio = true)
        val samples = FloatArray(size)
        val bins = FloatArray(size / 2)
        for (rate in listOf(44_100, 48_000)) {
            for ((expected, frequency) in listOf(45, 100, 250, 800, 2400, 8000).withIndex()) {
                for (index in samples.indices) samples[index] = (.2 * sin(2 * PI * frequency * index / rate)).toFloat()
                fft.calculate(samples, bins)
                val analysis = ReactiveAudioFeatures()
                val frame = ReactiveAudioFrame()
                repeat(100) { index ->
                    analysis.measure(bins, rate, 1, index * 16_667L, .14f, .2f, index * 16_667_000L, frame)
                }
                assertEquals("rate=$rate frequency=$frequency bands=${frame.bands.contentToString()}",
                    expected, frame.bands.indices.maxBy { frame.bands[it] })
                assertTrue(frame.bands[expected] > .20f)
                assertTrue(frame.spectrum.all { it.isFinite() && it in 0f..1f })
                assertEquals(0f, frame.flux, .0001f)
            }
        }
    }

    @Test fun silenceDiscontinuitiesAndNonFiniteValuesCannotCreateGhostOnsets() {
        val analysis = ReactiveAudioFeatures()
        val frame = ReactiveAudioFrame()
        val bins = FloatArray(WebsiteXboxMath.xboxFftSize / 2)
        analysis.measure(bins, 48_000, 1, 0L, 0f, 0f, 0L, frame)
        assertTrue(frame.bands.all { it == 0f })
        bins[2] = .2f
        analysis.measure(bins, 48_000, 1, 16_000L, .3f, .4f, 16_000_000L, frame)
        assertTrue(frame.flux > 0f && frame.onset > 0f)
        analysis.measure(bins, 48_000, 2, 300_000L, .3f, .4f, 32_000_000L, frame)
        assertEquals(0f, frame.flux, 0f)
        assertEquals(0f, frame.onset, 0f)
        analysis.measure(bins, 48_000, 2, 300_001L, .3f, .4f, 2_000_000_000L, frame)
        assertEquals(0f, frame.flux, 0f)
        assertEquals(0f, frame.onset, 0f)
        assertFalse(frame.current(3_000_000_000L))
        bins[2] = Float.NaN
        bins[3] = Float.POSITIVE_INFINITY
        repeat(150) { index ->
            analysis.measure(bins, 48_000, 2, 300_001L + index * 16_667L, 0f, 0f,
                2_000_000_000L + index * 16_667_000L, frame)
        }
        assertTrue(frame.bands.all { it in 0f..0.005f })
        assertTrue(frame.spectrum.all { it in 0f..0.005f })
        assertEquals(0f, frame.flux, 0f)
    }

    @Test fun mediaTimestampedTerrainRowsAgreeAtDifferentRenderCadences() {
        fun history(hz: Int): ReactiveTerrainFrame {
            val model = ReactiveTerrainHistory()
            val signal = ReactiveAudioFrame().apply { epoch = 1; rms = .25f; available = true }
            for (step in 0..(hz * 3)) {
                val seconds = step.toFloat() / hz
                signal.positionUs = (seconds * 1e6f).toLong()
                signal.captureNanos = signal.positionUs * 1000L
                signal.bands[1] = (seconds / 3f).coerceIn(0f, 1f)
                model.advance(signal, signal.captureNanos, 1f / hz, 1f, 1f, 1f, true, true)
            }
            return model.frame
        }
        val a = history(30)
        val b = history(60)
        for (age in listOf(2f, 8f, 18f, 32f, 48f)) {
            assertEquals(a.feature(age, 1), b.feature(age, 1), .028f)
        }
        assertTrue(a.feature(5f, 1) > a.feature(45f, 1))
    }

    @Test fun depthCoversBothEdgesAndRespondsToActualBass() {
        val mesh = ReactiveTerrainMesh(64, 32)
        val frame = ReactiveTerrainFrame()
        mesh.update(frame)
        val top = (mesh.rows - 1) * mesh.columns * 6
        assertTrue(mesh.points[top] < 0f)
        assertTrue(mesh.points[top + (mesh.columns - 1) * 6] > 1f)
        assertEquals(.5275f, mesh.points[top + 1], .0001f)
        val near = mesh.columns / 2 * 6 + 1
        val quiet = mesh.points[near]
        frame.latest[0] = .8f
        frame.latest[1] = .6f
        frame.push(frame.latest, frame.latest, 1f)
        mesh.update(frame)
        assertTrue(quiet - mesh.points[near] > .08f)
        assertEquals(.5275f, mesh.points[top + 1], .0001f)
        assertTrue(mesh.points.all(Float::isFinite))
    }

    @Test fun cachedRowAndDynamicVertexStreamsRetainExactTerrainGeometry() {
        val frame = ReactiveTerrainFrame()
        val count = 6 + OrbitReactiveCore.reactiveSpectrumSize
        val source = FloatArray(count)
        val destination = FloatArray(count)
        repeat(OrbitReactiveCore.reactiveHistoryRows + 12) { row ->
            for (i in source.indices) {
                source[i] = (sin(row * .19f + i * .11f) + 1f) * .5f
                destination[i] = (cos(row * .24f - i * .08f) + 1f) * .5f
            }
            frame.push(source, destination, .31f)
        }
        destination.copyInto(frame.latest)
        frame.fraction = .37f
        frame.travel = 1.938f
        frame.decay = .79f
        frame.sensitivity = 1.17f
        val samples = FloatArray(count)
        for (age in listOf(0f, .2f, .37f, .6f, 1.2f, 20.8f, 87f)) {
            frame.features(age, samples)
            repeat(count) { assertEquals(frame.feature(age, it), samples[it], 0f) }
        }
        val mesh = ReactiveTerrainMesh(64, 32)
        mesh.update(frame)
        val steps = mesh.rows - 1
        val distance = frame.travel * steps
        val offset = (distance - distance.toInt()) / steps
        val sway = .055f * sin(PI.toFloat() * frame.travel)
        for (row in 0 until mesh.rows) {
            val depth = if (row == steps) 1f else maxOf(0f, row.toFloat() / steps - offset)
            val scale = 1f / (.44f + depth * (1.8f + 5.76f * depth))
            val angle = PI.toFloat() * ((distance.toInt() + row) % (2 * steps)) / steps
            val age = maxOf(0f, 1f - 2f * depth) * (OrbitReactiveCore.reactiveHistoryRows - 1)
            val far = ((1f - depth) * 4f).coerceIn(0f, 1f)
            val fade = far * far * (3f - 2f * far)
            fun signal(k: Int) = .52f * frame.feature(0f, k) + .48f * frame.feature(age, k)
            for (column in 0 until mesh.columns) {
                val index = row * mesh.columns + column
                val u = column.toFloat() / (mesh.columns - 1) * 2f - 1f
                val world = u * (.92f + (OrbitReactiveCore.reactiveWorldHalfWidth - .92f) * u * u)
                val x = .5f + (world - sway) * scale
                val last = OrbitReactiveCore.reactiveSpectrumSize - 1
                val frequency = (.5f + atan(world * 4f) / PI.toFloat()) * last
                val first = frequency.toInt()
                val a = signal(6 + first)
                val b = signal(6 + minOf(last, first + 1))
                val local = a + (b - a) * (frequency - first)
                val broad = .5f + .5f * sin(world * 5.6f + 2f * angle)
                val shoulder = .5f + .5f * sin(world * 8.4f - 3f * angle + .8f)
                val detail = .5f + .5f * cos(world * 13.8f + 5f * angle)
                val upper = signal(4)
                val high = signal(5)
                val displacement = OrbitReactiveCore.reactiveDisplacement(signal(0), signal(1),
                    signal(2), signal(3), upper, high, local, broad, shoulder, detail)
                val lift = (displacement * (.67f + 2.14f * broad * shoulder)).coerceAtMost(.54f)
                val y = OrbitReactiveCore.reactiveHorizon + OrbitReactiveCore.reactiveNearHeight * scale -
                    lift * ((.30f + .70f * minOf(1f, scale)) * fade)
                val light = (lift * 2f + upper * .18f + high * .14f).coerceIn(0f, 1f) * fade
                assertEquals(x, mesh.points[index * 6], 0f)
                assertEquals(y, mesh.points[index * 6 + 1], 0f)
                assertEquals(depth, mesh.points[index * 6 + 2], 0f)
                assertEquals(light, mesh.points[index * 6 + 5], 0f)
                assertEquals(y, mesh.response[index * 2], 0f)
                assertEquals(light, mesh.response[index * 2 + 1], 0f)
            }
        }
    }

    @Test fun flightHasNoBottomOrSideHolesEvenAtPeakLiftAndWhenRecycling() {
        val frame = ReactiveTerrainFrame()
        frame.latest.fill(1f)
        repeat(OrbitReactiveCore.reactiveHistoryRows) { frame.push(frame.latest, frame.latest, 1f) }
        for (rows in listOf(16, 32, 48, 56, 88)) {
            val mesh = ReactiveTerrainMesh(2 * rows, rows)
            val steps = rows - 1
            // Every recycled row, both at the boundary and between two row crossings.
            repeat(4 * steps) { tick ->
                frame.travel = tick / (2f * steps)
                mesh.update(frame)
                for (col in 0 until mesh.columns) {
                    assertTrue(mesh.points[col * 6 + 1] > 1f)
                    if (col > 0) assertTrue(mesh.points[col * 6] > mesh.points[(col - 1) * 6])
                }
                for (row in 0 until rows) {
                    val start = row * mesh.columns * 6
                    assertTrue(mesh.points[start] < 0f)
                    assertTrue(mesh.points[start + (mesh.columns - 1) * 6] > 1f)
                    val depth = mesh.points[start + 2]
                    assertTrue(depth in 0f..1f)
                    assertTrue(.44f + depth * (1.8f + 5.76f * depth) > 0f)
                }
            }
            frame.travel = 1.999999f
            mesh.update(frame)
            val before = mesh.points.copyOf()
            frame.travel = 0f
            mesh.update(frame)
            // The same world row becomes its near neighbor, including at a full phase wrap.
            for (r in 2 until steps) for (c in 0 until mesh.columns) {
                val i = (r * mesh.columns + c) * 6
                for (f in listOf(0, 1, 2, 5))
                    assertEquals(before[i + f], mesh.points[i - mesh.columns * 6 + f], .0001f)
            }
        }
    }

    @Test fun cameraAdvancesTowardViewerOnlyOnEligibleMediaSamples() {
        val history = ReactiveTerrainHistory()
        val input = ReactiveAudioFrame().apply { available = true; epoch = 1; rms = .1f }
        val mesh = ReactiveTerrainMesh(64, 32)
        fun present(time: Long, speed: Float = 1f, moving: Boolean = true) {
            input.positionUs = time
            input.captureNanos = time * 1000
            history.advance(input, input.captureNanos, .016f, speed, 1f, 1f, true, moving)
            mesh.update(history.frame)
        }
        present(0L)
        val near = (9 * mesh.columns + 32) * 6
        val far = (21 * mesh.columns + 32) * 6
        val nearY = mesh.points[near + 1]
        val farY = mesh.points[far + 1]
        present(80_000L)
        val travel = history.frame.travel
        assertTrue(travel > 0f)
        assertTrue(mesh.points[far + 1] > farY)
        assertTrue(mesh.points[near + 1] - nearY > mesh.points[far + 1] - farY)
        val copy = ReactiveTerrainFrame()
        copy.copyFrom(history.frame)
        assertEquals(travel, copy.travel, 0f)
        present(80_000L)
        present(120_000L, 0f)
        input.rms = 0f
        present(150_000L)
        input.rms = .1f
        present(8_000_000L)
        present(8_060_000L, moving = false)
        assertEquals(travel, history.frame.travel, 0f)
    }

    @Test fun pauseSeekAndReducedMotionClearOldRows() {
        val model = ReactiveTerrainHistory()
        val signal = ReactiveAudioFrame().apply {
            epoch = 1; available = true; rms = .2f; bands[0] = .8f
        }
        for (index in 0..90) {
            signal.positionUs = index * 33_333L
            signal.captureNanos = signal.positionUs * 1000L
            model.advance(signal, signal.captureNanos, 1f / 30f, 1f, 1f, 1f, true, true)
        }
        assertTrue(model.frame.feature(30f, 0) > .5f)
        signal.epoch = 2
        signal.bands.fill(0f)
        signal.positionUs = 500_000L
        signal.captureNanos += 16_000_000L
        model.advance(signal, signal.captureNanos, .016f, 1f, 1f, 1f, true, true)
        assertEquals(0f, model.frame.feature(30f, 0), 0f)
        signal.bands[0] = .9f
        signal.positionUs += 50_000L
        model.advance(signal, signal.captureNanos, .05f, 1f, 1f, 1f, true, true)
        signal.clear()
        repeat(100) { model.advance(signal, 0L, .033f, 1f, 1f, 1f, true, true) }
        assertEquals(0f, model.frame.feature(0f, 0), 0f)
        model.advance(signal, 0L, 0f, 1f, 1f, 1f, true, false)
        assertTrue(model.frame.latest.all { it == 0f })
    }

    @Test fun automaticQualityIgnoresOnlyThrottlingAndRefreshQuantizationWithHysteresis() {
        val quality = ReactiveTerrainQuality(2)
        repeat(200) { assertEquals(2, quality.update(VisualQuality.AUTO, .10f, .033f, true)) }
        repeat(250) { assertEquals(2, quality.update(VisualQuality.AUTO, .0334f, .033f, false)) }
        // A real lost refresh is late, including at a TV's nominal 30 Hz target.
        repeat(70) { assertEquals(2, quality.update(VisualQuality.AUTO, .05f, .033f, false)) }
        repeat(20) { quality.update(VisualQuality.AUTO, .05f, .033f, false) }
        assertEquals(1, quality.update(VisualQuality.AUTO, .05f, .033f, false))
        assertTrue(quality.lastChangeReason.contains("over-budget"))
        repeat(32) { assertEquals(1, quality.update(VisualQuality.AUTO, .05f, .033f, false)) }
        repeat(60) { quality.update(VisualQuality.AUTO, .05f, .033f, false) }
        assertEquals(0, quality.update(VisualQuality.AUTO, .05f, .033f, false))
        // Reset mixed observations before the sustained headroom window.
        assertEquals(0, quality.update(VisualQuality.AUTO, 0f, .033f, true))
        repeat(400) { assertEquals(0, quality.update(VisualQuality.AUTO, .0334f, .033f, false)) }
        repeat(110) { quality.update(VisualQuality.AUTO, .0334f, .033f, false) }
        assertEquals(1, quality.update(VisualQuality.AUTO, .0334f, .033f, false))
        assertTrue(quality.lastChangeReason.contains("headroom"))
        assertEquals(2, quality.update(VisualQuality.HIGH, .1f, .01667f, false))
        assertEquals(0, quality.update(VisualQuality.LOW, .01667f, .01667f, false))
        assertEquals(1, quality.update(VisualQuality.BALANCED, .1f, .01667f, false))
        val mobile = ReactiveTerrainQuality(2)
        repeat(270) { assertEquals(2, mobile.update(VisualQuality.AUTO, .0168f, .01667f, false)) }
        repeat(150) { mobile.update(VisualQuality.AUTO, .0334f, .01667f, false) }
        assertEquals(1, mobile.update(VisualQuality.AUTO, .0334f, .01667f, false))
    }

    @Test fun newSceneIdsDoNotReplaceExistingSavedChoices() {
        assertEquals(MusicVisual.PLASMA_TERRAIN, MusicVisual.saved("plasma-terrain"))
        assertEquals(MusicVisual.XBOX, MusicVisual.saved("legacy unknown"))
        assertEquals(ReactiveBackground.EXISTING, ReactiveBackground.saved("Velvet Nebula"))
        for (background in ReactiveBackground.entries) assertEquals(background, ReactiveBackground.saved(background.id))
    }
}
