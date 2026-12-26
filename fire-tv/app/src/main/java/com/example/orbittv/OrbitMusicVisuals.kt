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
    XBOX("Xbox"), LINES("Falling Lines"), SCOPE("Oscilloscope"), TUBES("Tubes"), PLASMA_TERRAIN("Neon Rift"), OBSIDIAN("Obsidian"), PRISM("Prism"), PHOSPHOR("Phosphor");

    val usesCanvas get() = this == LINES || this == SCOPE
    val dimensionGpu get() = this == OBSIDIAN || this == PRISM || this == PHOSPHOR
    val dimensionFamily get() = dimensionGpu || this == PLASMA_TERRAIN

    companion object {
        fun available(television: Boolean): List<MusicVisual> =
            if (television) listOf(XBOX, LINES, SCOPE, TUBES, PLASMA_TERRAIN, OBSIDIAN, PRISM, PHOSPHOR) else listOf(XBOX, SCOPE, LINES, TUBES, PLASMA_TERRAIN, OBSIDIAN, PRISM, PHOSPHOR)

        fun saved(value: String?, television: Boolean = false) = when (value?.trim()?.lowercase()) {
            // Nebula was removed; anyone who had it selected moves to the restored Oscilloscope.
            "nebula", "oscilloscope", "scope" -> SCOPE
            "lines", "flowing lines", "falling lines" -> LINES
            "tubes" -> TUBES
            "plasma-terrain", "plasma_terrain", "plasma terrain", "neon rift", "neon-rift", "neon_rift" -> PLASMA_TERRAIN
            "obsidian" -> OBSIDIAN
            "prism" -> PRISM
            "phosphor" -> PHOSPHOR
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
    GLOW("Glow intensity", 0, 100);

    fun default(mode: MusicVisual) = when (this) {
        SPEED -> if (mode == MusicVisual.LINES) (LinuxFallingLines.fallingDefaultSpeed * 100).roundToInt() else 100
        SMOOTHING -> (LinuxFallingLines.fallingDefaultSmoothing * 100).roundToInt()
        THICKNESS -> when (mode) {
            MusicVisual.LINES -> (LinuxFallingLines.fallingDefaultThickness * 100).roundToInt()
            MusicVisual.SCOPE -> (OrbitScopeCore.scopeDefaultThickness * 100).roundToInt()
            else -> 140
        }
        GLOW -> if (mode == MusicVisual.LINES) (LinuxFallingLines.fallingDefaultGlow * 100).roundToInt() else 50
        else -> 100
    }

    companion object {
        fun available(mode: MusicVisual, television: Boolean): List<VisualAdjustment> = when (mode) {
            MusicVisual.XBOX, MusicVisual.TUBES, MusicVisual.PLASMA_TERRAIN, MusicVisual.OBSIDIAN, MusicVisual.PRISM -> listOf(SPEED, SENSITIVITY, BRIGHTNESS)
            MusicVisual.PHOSPHOR -> listOf(SENSITIVITY, BRIGHTNESS)
            // The TV and phone share one particle-free Oscilloscope, so they offer the same adjustments.
            MusicVisual.SCOPE -> entries.filterNot { it == SPEED || it == BASS }
            MusicVisual.LINES -> entries
        }
    }
}

internal class VisualPreferences(private val preferences: SharedPreferences, private val television: Boolean = false) {
    init {
        // Seed Tubes once. Restoring its defaults must never re-import Xbox settings.
        val migrated = key(MusicVisual.TUBES, "migrated")
        if (!preferences.contains(migrated)) {
            val editor = preferences.edit()
            for (adjustment in VisualAdjustment.entries) {
                val source = key(MusicVisual.XBOX, adjustment.name)
                val target = key(MusicVisual.TUBES, adjustment.name)
                if (preferences.contains(source) && !preferences.contains(target)) {
                    editor.putInt(target, preferences.getInt(source, adjustment.default(MusicVisual.XBOX)))
                }
            }
            val quality = key(MusicVisual.TUBES, "quality")
            if (!preferences.contains(quality)) {
                preferences.getString(key(MusicVisual.XBOX, "quality"), null)?.let { editor.putString(quality, it) }
            }
            editor.putBoolean(migrated, true).apply()
        }

        // Consume the legacy override once so restoring defaults cannot resurrect it.
        val oldKey = "music-visual-NEBULA-quality"
        val scopeKey = key(MusicVisual.SCOPE, "quality")
        val legacy = preferences.getString(oldKey, null)
        if (legacy != null && VisualQuality.entries.any { it.name == legacy }) {
            val editor = preferences.edit()
            if (!preferences.contains(scopeKey)) editor.putString(scopeKey, legacy)
            editor.remove(oldKey).apply()
        }
    }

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
        val saved = preferences.getString(key(mode, "quality"), null)
        return VisualQuality.entries.firstOrNull { it.name == saved } ?: VisualQuality.AUTO
    }

    fun setQuality(mode: MusicVisual, quality: VisualQuality) {
        preferences.edit().putString(key(mode, "quality"), quality.name).apply()
    }

    fun world() = PrismWorld.saved(preferences.getString(key(MusicVisual.PRISM, "world"), null))
    fun setWorld(world: PrismWorld) {
        preferences.edit().putString(key(MusicVisual.PRISM, "world"), world.name).apply()
    }

    fun palette(mode: MusicVisual) = DimensionPalette.saved(preferences.getString(key(mode, "palette"), null))
    fun setPalette(mode: MusicVisual, palette: DimensionPalette) {
        preferences.edit().putString(key(mode, "palette"), palette.name).apply()
    }

    fun phosphorMode(): PhosphorMode {
        val value = preferences.getString(key(MusicVisual.PHOSPHOR, "trace"), null)
        return PhosphorMode.entries.firstOrNull { it.name == value } ?: PhosphorMode.XY
    }

    fun setPhosphorMode(mode: PhosphorMode) {
        preferences.edit().putString(key(MusicVisual.PHOSPHOR, "trace"), mode.name).apply()
    }

    fun ambientWhenPaused(mode: MusicVisual) = preferences.getBoolean(key(mode, "ambient-when-paused"), true)
    fun setAmbientWhenPaused(mode: MusicVisual, value: Boolean) {
        preferences.edit().putBoolean(key(mode, "ambient-when-paused"), value).apply()
    }

    fun options(mode: MusicVisual) = MusicVisualOptions(
        value(mode, VisualAdjustment.SPEED) / 100f, value(mode, VisualAdjustment.SENSITIVITY) / 100f,
        value(mode, VisualAdjustment.SMOOTHING) / 100f, value(mode, VisualAdjustment.BASS) / 100f,
        value(mode, VisualAdjustment.THICKNESS) / 100f, value(mode, VisualAdjustment.BRIGHTNESS) / 100f,
        value(mode, VisualAdjustment.GLOW) / 100f, quality(mode), world(), palette(mode), phosphorMode(), ambientWhenPaused(mode)
    )

    fun restore(mode: MusicVisual) {
        val edit = preferences.edit()
        VisualAdjustment.entries.forEach { edit.remove(key(mode, it.name)) }
        edit.remove(key(mode, "quality"))
        if (mode.dimensionFamily) {
            edit.remove(key(mode, "palette"))
            edit.remove(key(mode, "ambient-when-paused"))
        }
        if (mode == MusicVisual.PRISM) edit.remove(key(mode, "world"))
        if (mode == MusicVisual.PHOSPHOR) edit.remove(key(mode, "trace"))
        if (mode == MusicVisual.LINES) edit.remove("orbit-visualizer-line-speed")
        edit.apply()
    }
}

internal data class MusicVisualOptions(
    val speed: Float = 1f, val sensitivity: Float = 1f, val smoothing: Float = .46f, val bass: Float = 1f,
    val thickness: Float = 1.4f, val brightness: Float = 1f, val glow: Float = .5f,
    val quality: VisualQuality = VisualQuality.AUTO,
    val world: PrismWorld = PrismWorld.JOURNEY,
    val palette: DimensionPalette = DimensionPalette.ORIGINAL,
    val phosphorMode: PhosphorMode = PhosphorMode.XY,
    val ambientWhenPaused: Boolean = true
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

/** Canvas adapter for the Falling Lines scene. The Oscilloscope lives in [OrbitScopeVisual]. */
internal class OrbitMusicVisuals(private val density: Float, private val compact: Boolean) {
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val ambientPaint = Paint()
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

    private var cleared = false

    fun savePhase() = floatArrayOf(0f, rowPosition)

    fun restorePhase(state: FloatArray?) {
        rowPosition = state?.getOrNull(1)?.takeIf { it.isFinite() }?.coerceIn(0f, .999999f) ?: 0f
    }

    fun draw(canvas: Canvas, width: Float, height: Float, color: Int, mode: MusicVisual,
             signal: OrbitMusicSignal, elapsed: Float, options: MusicVisualOptions, animate: Boolean, idle: Boolean = false) {
        check(mode == MusicVisual.LINES)
        if (width <= 0f || height <= 0f) return
        val dt = LinuxFallingLines.fallingFrameSeconds(elapsed)
        val quality = frameQuality.update(mode, options.quality, if (animate) dt else 0f)
        if (idle && !cleared) {
            clearFallingHistory(wave, history, dirtyPaths)
            bass = 0f
        }
        cleared = idle
        if (!idle && dt > 0f) advance(signal, dt, options, animate)
        paintBackground(canvas, width, height, color, options)
        paintLines(canvas, width, height, color, options, quality)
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
