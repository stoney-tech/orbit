package com.example.orbittv

import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin

/** A mutable frame travels from the shell's clock to the GLES renderer without queued allocations. */
internal class NebulaFrame {
    val accent = FloatArray(3)
    val lowBands = FloatArray(4)
    val upperBands = FloatArray(4)
    val rhythm = FloatArray(4)
    val atmospheric = FloatArray(4)
    val pitches = FloatArray(3)
    val pitchStrength = FloatArray(3)
    val camera = FloatArray(4)
    val material = FloatArray(4)
    val preset = FloatArray(4)
    var time = 0f
    var seed = .173f
    var complexity = .8f
    var moving = true

    fun copyFrom(source: NebulaFrame) {
        source.accent.copyInto(accent)
        source.lowBands.copyInto(lowBands)
        source.upperBands.copyInto(upperBands)
        source.rhythm.copyInto(rhythm)
        source.atmospheric.copyInto(atmospheric)
        source.pitches.copyInto(pitches)
        source.pitchStrength.copyInto(pitchStrength)
        source.camera.copyInto(camera)
        source.material.copyInto(material)
        source.preset.copyInto(preset)
        time = source.time
        seed = source.seed
        complexity = source.complexity
        moving = source.moving
    }
}

internal class NebulaMotion {
    val frame = NebulaFrame()
    var phase = 0.0
    var travel = 0.0
    private var charge = 0f
    private var pulseAge = 1f
    private var formerOnset = 0f
    private var formerTimestamp = -1L
    private var energy = 0f
    private var cameraMotion = 0f
    private var initialized = false

    fun advance(signal: NebulaSignal, delta: Float, color: Int, animate: Boolean, tuning: NebulaTuning): NebulaFrame {
        val dt = delta.coerceIn(0f, .09f)
        val calm = !animate || tuning.reducedMotion
        val move = if (!animate) 0f else if (calm) .24f else 1f
        val flash = if (calm || tuning.reducedFlashing) .38f else .64f
        val sensitivity = tuning[NebulaControl.SENSITIVITY]
        val smooth = tuning[NebulaControl.SMOOTHING]
        val attack = response(dt, .05f + smooth * .14f)
        val release = response(dt, .21f + smooth * .46f)
        val position = response(dt,.28f)
        energy += (signal.intensity - energy) * release
        cameraMotion += ((if (calm || tuning.stationaryCamera) 0f else tuning[NebulaControl.CAMERA]) - cameraMotion) * position
        phase += dt * move * tuning[NebulaControl.SPEED] * (.54 + .18 * energy)
        travel += dt * move * cameraMotion * tuning[NebulaControl.SPEED] * (.83 + .27 * energy)
        if (signal.timeUs != formerTimestamp) {
            if (signal.onset > .22f && pulseAge > .25f &&
                (formerOnset <= .16f || signal.onset > formerOnset + .15f)) {
                charge = (signal.onset * sensitivity * tuning[NebulaControl.PERCUSSION]).coerceIn(0f, 1f) * flash
                pulseAge = 0f
            }
            formerTimestamp = signal.timeUs
            formerOnset = signal.onset
        }
        pulseAge = (pulseAge + dt * if (calm) 1.06f else .8f).coerceAtMost(1f)
        charge *= (1f - dt * (if (calm) 3f else 1.8f)).coerceAtLeast(0f)

        val bass = tuning[NebulaControl.BASS] * sensitivity
        val mids = tuning[NebulaControl.MIDS] * sensitivity
        val highs = tuning[NebulaControl.HIGH] * sensitivity
        for (band in 0..3) {
            val input = (signal.bands[band] * if (band < 2) bass else mids).coerceIn(0f,1.15f)
            val value = frame.lowBands[band]
            frame.lowBands[band] = value + (input - value) * if (input > value) attack else release
        }
        for (band in 0..3) {
            val input = if (band < 3) signal.bands[band+4]*highs
                else signal.vocalActivity*tuning[NebulaControl.VOCAL]*sensitivity
            val value = frame.upperBands[band]
            frame.upperBands[band] = value + (input.coerceIn(0f,1.15f) - value) * if (input > value) attack else release
        }
        val notes = tuning[NebulaControl.NOTES] * sensitivity
        for (index in frame.pitches.indices) {
            val confidence = (signal.confidence[index] * notes).coerceIn(0f, 1f)
            if (signal.notes[index] >= 0f) {
                val previous = frame.pitches[index]
                val pitch = signal.notes[index]
                val deltaPitch = (pitch - previous + 126f) % 12f - 6f
                frame.pitches[index] = if (!initialized) pitch else previous + deltaPitch * response(dt,.23f)
            }
            frame.pitchStrength[index] += (confidence - frame.pitchStrength[index]) * release
        }
        frame.accent[0] += (((color ushr 16) and 255) / 255f - frame.accent[0]) * if (initialized) position else 1f
        frame.accent[1] += (((color ushr 8) and 255) / 255f - frame.accent[1]) * if (initialized) position else 1f
        frame.accent[2] += ((color and 255) / 255f - frame.accent[2]) * if (initialized) position else 1f
        frame.rhythm[0] = charge
        frame.rhythm[1] = pulseAge
        frame.rhythm[2] += ((signal.noteOnset * notes).coerceIn(0f, 1f) - frame.rhythm[2]) * release
        frame.rhythm[3] += (signal.chordChange * notes.coerceAtMost(1.25f) - frame.rhythm[3]) * release
        frame.atmospheric[0] += ((signal.bassNote / 90f).coerceIn(0f, 1.6f) - frame.atmospheric[0]) * release
        frame.atmospheric[1] += (signal.stereo - frame.atmospheric[1]) * release
        frame.atmospheric[2] += (((if (signal.tempo > 0f) .56f + signal.dynamics*.26f else 0f)*flash) -
            frame.atmospheric[2]) * release
        frame.atmospheric[3] = signal.beatPhase
        frame.camera[0] = (sin(phase * .109) * (.065 + energy*.035) * cameraMotion).toFloat()
        frame.camera[1] = (cos(phase * .143) * (.055 + energy*.022) * cameraMotion).toFloat()
        frame.camera[2] = (sin(phase * .078) * .11 * cameraMotion).toFloat()
        frame.camera[3] = travel.toFloat()
        frame.material[0] = tuning[NebulaControl.GLOW]
        frame.material[1] = tuning[NebulaControl.TRAILS]
        frame.material[2] = tuning[NebulaControl.SATURATION]
        frame.material[3] = tuning[NebulaControl.BRIGHTNESS] * if (calm) .82f else 1f
        val sceneBlend = if (initialized) response(dt,.45f) else 1f
        frame.preset[0] += (tuning.preset.tunnel - frame.preset[0]) * sceneBlend
        frame.preset[1] += (tuning.preset.ribbons - frame.preset[1]) * sceneBlend
        frame.preset[2] = tuning[NebulaControl.PARTICLES] * (.32f + energy*.16f)
        frame.preset[3] = tuning[NebulaControl.DEPTH]
        frame.complexity = tuning[NebulaControl.COMPLEXITY]
        frame.time = phase.toFloat()
        frame.moving = animate
        initialized = true
        return frame
    }

    private fun response(dt: Float, duration: Float) = 1f - exp(-dt / duration)
}
