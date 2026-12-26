package com.example.orbittv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

@OptIn(UnstableApi::class)
class PlaybackPowerTest {
    private val worker = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, LinkedBlockingQueue())
    private val analysis = OrbitAudioAnalysis(worker)
    private val sample = WebsiteXboxSignal()
    private val gate = VisualizerIdle()

    init {
        analysis.setEnabled(true, xbox = true)
        analysis.configure(AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT))
        analysis.flush()
        analysis.inputPresentationUs = 0
    }

    @org.junit.After fun close() = analysis.close()

    private fun queue(frames: Int, left: (Int) -> Int, right: (Int) -> Int) {
        val pcm = ByteBuffer.allocateDirect(frames * 4).order(ByteOrder.LITTLE_ENDIAN)
        repeat(frames) { pcm.putShort(left(it).toShort()).putShort(right(it).toShort()) }
        pcm.flip()
        val expected = pcm.duplicate()
        analysis.queueInput(pcm)
        assertEquals(expected, analysis.output)
    }

    @Test fun parkedPollSkipsWorkerAndWakesOnFirstAudibleWindow() {
        val period = VisualizerIdle.pollMs
        assertEquals(125L, period)
        // Settle and publish an actual silent window before parking.
        queue(1024, { 0 }, { 0 })
        analysis.playbackPositionUs = 21_334
        analysis.copyXboxInto(sample)
        assertFalse(gate.update(0, sample.pcmRms))
        worker.submit {}.get(2, TimeUnit.SECONDS)
        assertTrue(gate.update(3000, sample.pcmRms))
        val before = worker.taskCount
        var frames = 1024L
        repeat(41) { tick ->
            // More than one ring wrap. The last poll is in the hysteresis band.
            val value = if (tick == 40) 65 else 0
            queue(6000, { value }, { value })
            frames += 6000
            analysis.playbackPositionUs = (frames * 1000000 + 47999) / 48000
            analysis.copyXboxInto(sample, gate.idle)
            assertTrue(gate.update(3000 + (tick + 1) * period, sample.pcmRms))
        }
        val parkedJobs = worker.taskCount - before
        assertEquals(0L, parkedJobs)
        // Queue future audio while the playback head still points at silence.
        queue(6000, { 8192 }, { 8192 })
        analysis.copyXboxInto(sample, gate.idle)
        val lastQuietMs = 3000 + 41 * period
        assertTrue(gate.update(lastQuietMs, sample.pcmRms))
        assertEquals(0L, worker.taskCount - before)
        // One sample of 0.25 in a 1024-frame window is already above 0.003 RMS.
        val firstLiveUs = analysis.playbackPositionUs
        val start = System.nanoTime()
        analysis.playbackPositionUs += period * 1000
        analysis.copyXboxInto(sample, gate.idle)
        val parked = gate.update(lastQuietMs + period, sample.pcmRms)
        val micros = (System.nanoTime() - start) / 1000
        assertFalse(parked)
        val wakeJobs = worker.taskCount - before
        assertEquals(1L, wakeJobs)
        assertEquals(.25f, sample.pcmRms, .000001f)
        assertTrue(sample.active && sample.wave.all { (it.toInt() and 255) == 160 })
        assertEquals(analysis.playbackPositionUs, sample.audioTimeUs)
        val latencyUs = sample.audioTimeUs - firstLiveUs
        assertEquals(125000L, latencyUs)
        println("PARKED silentPolls=40 hysteresisPolls=1 jobs=$parkedJobs wakeJobs=$wakeJobs " +
            "elapsedAudioUs=$latencyUs pollUs=$micros")
    }

    @Test fun reactiveSnapshotComesFromTheExistingPlaybackWindowOnlyOnRequest() {
        sample.wantsReactive = true
        val tone: (Int) -> Int = { (sin(2 * PI * 100 * it / 48000) * 14000).toInt() }
        queue(1024, tone, tone)
        analysis.playbackPositionUs = 21_334L
        analysis.copyXboxInto(sample)
        worker.submit {}.get(2, TimeUnit.SECONDS)
        analysis.copyXboxInto(sample)
        assertTrue(sample.reactive.available)
        assertEquals(48_000, sample.reactive.sampleRate)
        assertEquals(21_334L, sample.reactive.positionUs)
        assertEquals(sample.pcmRms, sample.reactive.rms, .00001f)
        assertTrue(sample.reactive.bands[1] > 0f)
        sample.wantsReactive = false
        queue(1024, tone, tone)
        analysis.playbackPositionUs = 42_667L
        analysis.copyXboxInto(sample)
        worker.submit {}.get(2, TimeUnit.SECONDS)
        analysis.copyXboxInto(sample)
        assertFalse(sample.reactive.available)
        assertTrue(sample.active)
    }

    @Test fun oppositeChannelsAndWideStereoKeepTheGateAwakeWithoutChangingTheDownmix() {
        for (ratio in listOf(-1.0, -.8, 1.0)) {
            analysis.flush()
            analysis.inputPresentationUs = 0
            val left = IntArray(1024) { (sin(2 * PI * 44 * it / 48000) * 14000).toInt() }
            val right = IntArray(1024) { (left[it] * ratio).toInt() }
            queue(1024, { left[it] }, { right[it] })
            analysis.playbackPositionUs = 21_334
            gate.update(0, 0f)
            assertTrue(gate.update(3000, 0f))
            analysis.copyXboxInto(sample, gate.idle)
            assertFalse(gate.update(3125, sample.pcmRms))
            assertTrue(sample.pcmRms > .2f)
            val expected = ByteArray(1024) {
                ((1f + (left[it] + right[it]) / 65536f) * 128).toInt().toByte()
            }
            assertArrayEquals(expected, sample.wave)
            worker.submit {}.get(2, TimeUnit.SECONDS)
            analysis.copyXboxInto(sample)
            assertArrayEquals(expected, sample.wave)
            assertFalse(gate.update(7125, sample.pcmRms))
            if (ratio == -1.0) assertTrue(sample.wave.all { it == 128.toByte() })
            else assertTrue(sample.peak > 0f)
        }
        analysis.flush()
        analysis.copyXboxInto(sample, parked = true)
        assertEquals(0f, sample.pcmRms, 0f)
        assertFalse(sample.active)
    }
}
