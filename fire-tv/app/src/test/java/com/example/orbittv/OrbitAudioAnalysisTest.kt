package com.example.orbittv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(UnstableApi::class)
class OrbitAudioAnalysisTest {
    @Test fun acceptsMedia3SentinelWithoutCopyingTheBufferIntoItself() {
        val analysis = OrbitAudioAnalysis()
        analysis.queueInput(AudioProcessor.EMPTY_BUFFER)
        assertEquals(0, analysis.output.remaining())
    }

    @Test fun samplesPcmAndPreservesEveryByte() {
        val analysis = OrbitAudioAnalysis()
        analysis.setEnabled(true)
        analysis.configure(AudioProcessor.AudioFormat(48_000, 1, C.ENCODING_PCM_16BIT))
        analysis.flush()
        val pcm = ByteBuffer.allocateDirect(512).order(ByteOrder.LITTLE_ENDIAN)
        repeat(256) { pcm.putShort(8192) }
        pcm.flip()
        analysis.queueInput(pcm)
        val output = analysis.output.order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(512, output.remaining())
        while (output.hasRemaining()) assertEquals(8192, output.short.toInt())
        val signal = OrbitMusicSignal()
        analysis.copyInto(signal)
        assertTrue(signal.active)
        assertTrue(signal.bass > 0f)
        assertEquals(12000, signal.sampleRate)
        assertEquals(.25f, signal.waveform.last(), .0001f)
        analysis.flush()
        analysis.copyInto(signal)
        assertTrue(!signal.active && signal.waveform.all { it == 0f })
    }

    @Test fun readsAroundPlaybackHeadInsteadOfTheQueuedTail() {
        val analysis = OrbitAudioAnalysis()
        analysis.setEnabled(true)
        analysis.configure(AudioProcessor.AudioFormat(48_000, 1, C.ENCODING_PCM_16BIT))
        analysis.flush()
        analysis.inputPresentationUs = 1_000_000
        for (sample in listOf(8192, -8192)) {
            val pcm = ByteBuffer.allocateDirect(8192).order(ByteOrder.LITTLE_ENDIAN)
            repeat(4096) { pcm.putShort(sample.toShort()) }
            pcm.flip()
            analysis.queueInput(pcm)
            analysis.output
        }
        val signal = OrbitMusicSignal()
        analysis.playbackPositionUs = 1_000_000
        analysis.copyInto(signal)
        assertEquals(.25f, signal.waveform.last(), .0001f)
        analysis.playbackPositionUs = 1_170_000
        analysis.copyInto(signal)
        assertEquals(-.25f, signal.waveform.last(), .0001f)
    }

    @Test fun deterministicSpectrumIdentifiesThreeFrequencyRanges() {
        val analyser = OrbitSpectrum()
        val sample = FloatArray(OrbitSpectrum.size)
        val bins = FloatArray(sample.size / 2)
        for (bin in listOf(3, 30, 135)) {
            for (i in sample.indices) sample[i] = (kotlin.math.sin(2 * Math.PI * bin * i / sample.size) * .4).toFloat()
            analyser.calculate(sample, bins)
            assertEquals(bin, bins.indices.maxBy { bins[it] })
            assertEquals(.4f, bins[bin], .004f)
        }
        sample.fill(0f)
        analyser.calculate(sample, bins)
        assertTrue(bins.all { it == 0f })
    }

    @Test fun sharedRendererClockHasDeterministicScalars() {
        assertEquals(.42f * 540, DesktopVisualCore.scopeBaseline(540f, 0f), .0001f)
        assertEquals(.58f * 540, DesktopVisualCore.scopeBaseline(540f, 2f), .0001f)
        val step = DesktopVisualCore.follow(1f/60f, .1f)
        val half = DesktopVisualCore.follow(1f/120f, .1f)
        assertEquals(step, half + (1 - half) * half, .00001f)
    }

    @Test fun legacyModeAndSpeedDefaultsAreStable() {
        assertEquals(MusicVisual.XBOX, MusicVisual.saved("Old visualizer"))
        assertEquals(MusicVisual.LINES, MusicVisual.saved("Flowing Lines"))
        assertEquals(MusicVisual.SCOPE, MusicVisual.saved("Oscilloscope"))
        assertEquals(MusicVisual.SCOPE, MusicVisual.saved("SCOPE"))
        assertEquals(MusicVisual.SCOPE, MusicVisual.saved("Nebula"))
        assertEquals(listOf("Xbox", "Oscilloscope", "Falling Lines", "Tubes", "Neon Rift", "Obsidian", "Prism", "Phosphor"),
            MusicVisual.available(television = false).map(MusicVisual::label))
        assertEquals(listOf("Xbox", "Falling Lines", "Oscilloscope", "Tubes", "Neon Rift", "Obsidian", "Prism", "Phosphor"),
            MusicVisual.available(television = true).map(MusicVisual::label))
        assertEquals(MusicVisual.SCOPE, MusicVisual.saved("Oscilloscope", television = true))
        assertEquals(75, VisualAdjustment.SPEED.default(MusicVisual.LINES))
    }

    @Test fun reusedWorkerPublishesFreshPlaybackWindowsAndPreservesPcm() {
        val analysis = OrbitAudioAnalysis()
        try {
            analysis.setEnabled(true, xbox = true)
            analysis.configure(AudioProcessor.AudioFormat(48_000, 1, C.ENCODING_PCM_16BIT))
            val signal = WebsiteXboxSignal()
            for (value in listOf(8192, 8, 4096)) {
                analysis.flush()
                analysis.inputPresentationUs = 0L
                analysis.playbackPositionUs = 21_334L
                val data = ByteBuffer.allocateDirect(2048).order(ByteOrder.LITTLE_ENDIAN)
                repeat(1024) { data.putShort(value.toShort()) }
                data.flip()
                analysis.queueInput(data)
                val output = analysis.output.order(ByteOrder.LITTLE_ENDIAN)
                assertEquals(2048, output.remaining())
                while (output.hasRemaining()) assertEquals(value, output.short.toInt())
                analysis.copyXboxInto(signal)
                assertTrue(!signal.active)
                val until = System.nanoTime() + 2_000_000_000L
                while (!signal.active && System.nanoTime() < until) {
                    Thread.sleep(1)
                    analysis.copyXboxInto(signal)
                }
                assertTrue(signal.active)
                assertEquals(21_334L, signal.audioTimeUs)
                assertEquals(value / 32768f, signal.pcmRms, .000001f)
            }
        } finally { analysis.close() }
    }
}
