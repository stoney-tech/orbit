package com.example.orbittv

import android.content.SharedPreferences
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.roundToInt

internal enum class MusicVisual(val label: String) {
    XBOX("Xbox"), NEBULA("Nebula"), LINES("Falling Lines"), SCOPE("Oscilloscope");

    val usesCanvas get() = this == LINES || this == SCOPE

    companion object {
        fun available(television: Boolean): List<MusicVisual> =
            if (television) listOf(XBOX, LINES, SCOPE) else listOf(XBOX, NEBULA, LINES)

        fun saved(value: String?, television: Boolean = false) = when (value?.trim()?.lowercase()) {
            "nebula", "oscilloscope", "scope" -> if (television) SCOPE else NEBULA
            "lines", "flowing lines", "falling lines" -> LINES
            else -> XBOX
        }
    }
}

internal enum class VisualQuality(val label: String) {
    AUTO("Automatic"), LOW("Low"), BALANCED("Balanced"), HIGH("High"), ULTRA("Ultra")
}

internal enum class VisualOverlay(val label: String) {
    ALWAYS("Always visible"), AUTO_HIDE("Auto-hide controls"), TRACK("Track information only"), IMMERSIVE("Completely immersive");

    companion object {
        fun saved(value: String?) = entries.firstOrNull { it.name == value || it.label == value }
            ?: if (value == "Auto hide") AUTO_HIDE else ALWAYS
    }
}

internal enum class VisualAdjustment(val label: String, val min: Int, val max: Int) {
    SPEED("Movement speed", 25, 200), SENSITIVITY("Audio sensitivity", 20, 300),
    SMOOTHING("Audio smoothing", 0, 100), BASS("Bass responsiveness", 0, 150),
    THICKNESS("Line thickness", 75, 300), BRIGHTNESS("Brightness", 35, 140),
    GLOW("Glow intensity", 0, 100), TRAIL_DENSITY("Pixel density", 0, 100);

    fun default(mode: MusicVisual) = when (this) {
        SPEED -> if (mode == MusicVisual.LINES) (LinuxFallingLines.fallingDefaultSpeed * 100).roundToInt() else 100
        SMOOTHING -> (LinuxFallingLines.fallingDefaultSmoothing * 100).roundToInt()
        THICKNESS -> when (mode) {
            MusicVisual.LINES -> (LinuxFallingLines.fallingDefaultThickness * 100).roundToInt()
            MusicVisual.SCOPE -> 160
            else -> 140
        }
        GLOW -> if (mode == MusicVisual.LINES) (LinuxFallingLines.fallingDefaultGlow * 100).roundToInt() else 50
        TRAIL_DENSITY -> 45
        else -> 100
    }

    fun label(mode: MusicVisual, television: Boolean) = when {
        !television || mode != MusicVisual.SCOPE -> label
        this == SPEED -> "Particle speed"
        this == SENSITIVITY -> "Intensity"
        else -> label
    }

    companion object {
        fun available(mode: MusicVisual, television: Boolean): List<VisualAdjustment> = when (mode) {
            MusicVisual.XBOX -> listOf(SPEED, SENSITIVITY, BRIGHTNESS)
            MusicVisual.SCOPE -> if (television) listOf(SENSITIVITY, SMOOTHING, SPEED, TRAIL_DENSITY, GLOW)
                else entries.filterNot { it == SPEED || it == BASS || it == TRAIL_DENSITY }
            else -> entries.filterNot { it == TRAIL_DENSITY }
        }
    }
}

internal class VisualPreferences(private val preferences: SharedPreferences, private val television: Boolean = false) {
    fun key(mode: MusicVisual, name: String) = "music-visual-${mode.name}-$name"
    var mode: MusicVisual
        get() {
            val saved = preferences.getString("visualizer", null)
            val mode = MusicVisual.saved(saved, television)
            if (saved != null && saved != mode.label) preferences.edit().putString("visualizer", mode.label).apply()
            return mode
        }
        set(value) { preferences.edit().putString("visualizer", value.label).apply() }

    fun value(mode: MusicVisual, adjustment: VisualAdjustment): Int {
        val fallback = if (television && mode == MusicVisual.LINES && adjustment == VisualAdjustment.SPEED) 50
            else adjustment.default(mode)
        val legacy = if (mode == MusicVisual.LINES && adjustment == VisualAdjustment.SPEED &&
            preferences.contains("orbit-visualizer-line-speed")) {
            preferences.all["orbit-visualizer-line-speed"]?.toString()?.toFloatOrNull()
                ?.takeIf { it.isFinite() && it in .25f..2f }?.times(100f)?.roundToInt() ?: fallback
        } else fallback
        return preferences.getInt(key(mode, adjustment.name), legacy).coerceIn(adjustment.min, adjustment.max)
    }

    fun set(mode: MusicVisual, adjustment: VisualAdjustment, value: Int) {
        preferences.edit().putInt(key(mode, adjustment.name), value).apply()
    }

    fun quality(mode: MusicVisual): VisualQuality {
        val saved = preferences.getString(key(mode, "quality"),
            if (mode == MusicVisual.NEBULA) preferences.getString("music-visual-SCOPE-quality", null) else null)
        return VisualQuality.entries.firstOrNull { it.name == saved } ?: VisualQuality.AUTO
    }

    fun setQuality(mode: MusicVisual, quality: VisualQuality) {
        preferences.edit().putString(key(mode, "quality"), quality.name).apply()
    }

    fun options(mode: MusicVisual) = MusicVisualOptions(
        value(mode, VisualAdjustment.SPEED) / 100f, value(mode, VisualAdjustment.SENSITIVITY) / 100f,
        value(mode, VisualAdjustment.SMOOTHING) / 100f, value(mode, VisualAdjustment.BASS) / 100f,
        value(mode, VisualAdjustment.THICKNESS) / 100f, value(mode, VisualAdjustment.BRIGHTNESS) / 100f,
        value(mode, VisualAdjustment.GLOW) / 100f, quality(mode),
        trailDensity = if (television && mode == MusicVisual.SCOPE) value(mode, VisualAdjustment.TRAIL_DENSITY) / 100f
            else 0f
    )

    fun restore(mode: MusicVisual) {
        val edit = preferences.edit()
        VisualAdjustment.entries.forEach { edit.remove(key(mode, it.name)) }
        edit.remove(key(mode, "quality"))
        if (mode == MusicVisual.LINES) edit.remove("orbit-visualizer-line-speed")
        edit.apply()
    }
}

internal data class MusicVisualOptions(
    val speed: Float = 1f, val sensitivity: Float = 1f, val smoothing: Float = .46f, val bass: Float = 1f,
    val thickness: Float = 1.4f, val brightness: Float = 1f, val glow: Float = .5f,
    val quality: VisualQuality = VisualQuality.AUTO, val trailDensity: Float = .45f
)

/** The Linux Canvas scene reads the same full-rate Web Audio PCM window as Xbox. */
internal fun OrbitMusicSignal.readDesktopAudio(source: WebsiteXboxSignal) {
    if (!source.active) {
        silence()
        return
    }
    for (index in waveform.indices) waveform[index] = ((source.wave[index].toInt() and 255) - 128) / 128f
    audioTimeUs = source.audioTimeUs
    sampleRate = source.sampleRate
    bass = source.bass
    mids = source.mids
    treble = source.treble
    intensity = source.intensity
    rms = source.intensity
    peak = source.peak
    active = true
}

/** Canvas adapter for the Falling Lines and Oscilloscope scenes. */
internal class OrbitMusicVisuals(private val density: Float, private val compact: Boolean) {
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val ambientPaint = Paint()
    private val scopeGrid = Path()
    private val scopeWave = Path()
    private val wave = FloatArray(LinuxFallingLines.fallingPoints)
    private val history = Array(LinuxFallingLines.fallingRows) { FloatArray(wave.size) }
    private val paths = Array(history.size) { Path() }
    private val dirtyPaths = BooleanArray(history.size) { true }
    private val frameQuality = VisualizerFrameQuality(if (compact) 1 else 2)
    private var width = 0f
    private var height = 0f
    private var pointStep = 0
    private var front = 0
    private var rowPosition = 0f
    private var bass = 0f
    private var ambientColor = 0
    private var ambientWidth = 0f
    private var ambientHeight = 0f
    private var scopeWidth = 0f
    private var scopeHeight = 0f

    fun savePhase() = floatArrayOf(0f, rowPosition)

    fun restorePhase(state: FloatArray?) {
        rowPosition = state?.getOrNull(1)?.takeIf { it.isFinite() }?.coerceIn(0f, .999999f) ?: 0f
    }

    fun draw(canvas: Canvas, width: Float, height: Float, color: Int, mode: MusicVisual,
             signal: OrbitMusicSignal, elapsed: Float, options: MusicVisualOptions, animate: Boolean) {
        check(mode.usesCanvas)
        if (width <= 0f || height <= 0f) return
        val dt = LinuxFallingLines.fallingFrameSeconds(elapsed)
        val quality = frameQuality.update(mode, options.quality, if (animate) dt else 0f)
        if (dt > 0f) advance(signal, dt, options, animate && mode == MusicVisual.LINES)
        paintBackground(canvas, width, height, color, options)
        if (mode == MusicVisual.SCOPE) paintScope(canvas, width, height, color, options, quality)
        else paintLines(canvas, width, height, color, options, quality)
    }

    private fun advance(signal: OrbitMusicSignal, dt: Float, options: MusicVisualOptions, animate: Boolean) =
        with(LinuxFallingLines) {
            val source = signal.waveform
            val window = fallingWindow(signal.sampleRate.toFloat(), source.size.toFloat())
            val available = source.size - window.toInt()
            val start = alignedStart(source, available, fallingTriggerRange(available.toFloat(), window).toInt())
            val attack = fallingAttack(dt, options.smoothing)
            val release = fallingRelease(dt, options.smoothing)
            for (point in wave.indices) {
                val index = start + fallingSampleOffset(point.toFloat(), window).toInt()
                val target = if (signal.active) (source[index] * options.sensitivity).coerceIn(-1f, 1f) else 0f
                val current = wave[point]
                wave[point] = current + (target - current) * if (abs(target) > abs(current)) attack else release
            }
            val targetBass = if (signal.active) (signal.bass * options.sensitivity * options.bass).coerceIn(0f, 1f) else 0f
            bass += (targetBass - bass) * if (targetBass > bass) attack else release
            if (animate) rowPosition += fallingAdvance(dt, options.speed)
            while (rowPosition >= 1f) {
                rowPosition -= 1f
                front = (front + history.lastIndex) % history.size
                wave.copyInto(history[front])
                dirtyPaths[front] = true
            }
        }

    private fun paintBackground(canvas: Canvas, width: Float, height: Float, color: Int,
                                options: MusicVisualOptions) = with(LinuxFallingLines) {
        if (ambientWidth != width || ambientHeight != height || ambientColor != color || ambientPaint.shader == null) {
            ambientWidth = width
            ambientHeight = height
            ambientColor = color
            val centerX = width * .5f
            val centerY = height * fallingAmbientY
            ambientPaint.shader = RadialGradient(centerX, centerY, minOf(width, height) * fallingAmbientRadius,
                color, color and 0xffffff, Shader.TileMode.CLAMP)
        }
        canvas.drawColor(0xff080b11.toInt())
        ambientPaint.alpha = (fallingAmbientAlpha(bass, options.brightness) * 255).roundToInt()
        canvas.drawRect(0f, 0f, width, height, ambientPaint)
    }

    private fun paintLines(canvas: Canvas, width: Float, height: Float, color: Int,
                           options: MusicVisualOptions, quality: Int) = with(LinuxFallingLines) {
        val step = if (quality == 0) 2 else 1
        val resized = this@OrbitMusicVisuals.width != width || this@OrbitMusicVisuals.height != height
        if (resized || pointStep != step) {
            this@OrbitMusicVisuals.width = width
            this@OrbitMusicVisuals.height = height
            pointStep = step
            dirtyPaths.fill(true)
        }
        val spacing = height * fallingSpacing
        val inset = width * fallingInset
        val span = width - 2f * inset
        val amplitude = spacing * fallingAmplitude
        canvas.save()
        canvas.translate(0f, height * fallingTop + (rowPosition + history.lastIndex) * spacing)
        for (row in history.lastIndex downTo 0) {
            val index = (front + row) % history.size
            val path = paths[index]
            if (dirtyPaths[index]) {
                updatePath(path, history[index], inset, span, amplitude, step)
                dirtyPaths[index] = false
            }
            val depth = row + rowPosition
            val alpha = (fallingOpacity(depth, bass, options.brightness) * 255).roundToInt()
            val thickness = options.thickness * density
            val glow = if (quality > 0) fallingGlow(bass, options.glow) * density else 0f
            if (glow > 0f && canvas.isHardwareAccelerated) {
                stroke.color = color
                stroke.alpha = (alpha * .28f).roundToInt()
                stroke.strokeWidth = thickness + glow
                canvas.drawPath(path, stroke)
            } else if (glow > 0f) {
                stroke.setShadowLayer(glow, 0f, 0f, color)
            }
            stroke.color = color
            stroke.alpha = alpha
            stroke.strokeWidth = thickness
            canvas.drawPath(path, stroke)
            if (glow > 0f && !canvas.isHardwareAccelerated) stroke.clearShadowLayer()
            canvas.translate(0f, -spacing)
        }
        canvas.restore()
    }

    private fun paintScope(canvas: Canvas, width: Float, height: Float, color: Int,
                           options: MusicVisualOptions, quality: Int) {
        val inset = width * .075f
        val span = width - 2f * inset
        if (scopeWidth != width || scopeHeight != height) {
            scopeWidth = width
            scopeHeight = height
            val top = height * .21f
            val bottom = height * .76f
            scopeGrid.rewind()
            for (column in 0..12) {
                val x = inset + span * column / 12
                scopeGrid.moveTo(x, top)
                scopeGrid.lineTo(x, bottom)
            }
            for (row in 0..8) {
                val y = top + (bottom - top) * row / 8
                scopeGrid.moveTo(inset, y)
                scopeGrid.lineTo(inset + span, y)
            }
        }
        stroke.color = 0x30c2cbd9
        stroke.strokeWidth = density
        canvas.drawPath(scopeGrid, stroke)

        updatePath(scopeWave, wave, inset, span, minOf(width, height) * .22f, if (quality == 0) 2 else 1)
        canvas.save()
        canvas.translate(0f, height * .49f)
        val alpha = (255 * (options.brightness * (.74f + bass * .25f)).coerceAtMost(1f)).roundToInt()
        val thickness = options.thickness * density
        stroke.color = color
        if (options.glow > 0f && quality > 0) {
            stroke.alpha = (alpha * .28f).roundToInt()
            stroke.strokeWidth = thickness + options.glow * (2 + bass * 5) * density
            canvas.drawPath(scopeWave, stroke)
        }
        stroke.alpha = alpha
        stroke.strokeWidth = thickness
        canvas.drawPath(scopeWave, stroke)
        canvas.restore()
    }

    private fun updatePath(path: Path, samples: FloatArray, inset: Float, span: Float, amplitude: Float, step: Int) {
        path.rewind()
        path.moveTo(inset, -samples[0] * amplitude)
        val dx = span / samples.lastIndex
        for (point in step until samples.lastIndex step step) {
            path.lineTo(inset + point * dx, -samples[point] * amplitude)
        }
        path.lineTo(inset + span, -samples.last() * amplitude)
    }

    private fun alignedStart(samples: FloatArray, available: Int, search: Int): Int {
        for (i in 1..search) {
            if (LinuxFallingLines.fallingRising(samples[i - 1], samples[i], 0f)) return i
        }
        return available / 2
    }
}
