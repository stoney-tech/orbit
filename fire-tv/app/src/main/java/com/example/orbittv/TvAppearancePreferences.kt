package com.example.orbittv

import android.content.SharedPreferences
import kotlin.math.roundToInt

internal enum class TvTheme(val label: String, val accent: Int, val backdrop: Int) {
    EMERALD("Emerald", 0xff62dfbf.toInt(), 0xff07141a.toInt()),
    INDIGO("Indigo", 0xffaeb8ff.toInt(), 0xff10101d.toInt()),
    AMBER("Amber", 0xffffbf7b.toInt(), 0xff181216.toInt()),
    ROSE("Rose", 0xffff9bcc.toInt(), 0xff170e19.toInt()),
}

internal enum class TvSpectrum(val label: String) {
    STANDARD("Spectrum"), SOFT("Soft spectrum"),
}

internal data class TvColorSettings(
    val theme: TvTheme = TvTheme.EMERALD,
    val customAccent: Int? = null,
    val rgbEnabled: Boolean = false,
    val spectrum: TvSpectrum = TvSpectrum.STANDARD,
    val cycleSeconds: Int = 18,
    val customBackground: Boolean = false,
    val primary: Int = 0xff7776e8.toInt(),
    val secondary: Int = 0xff6398e7.toInt(),
    val useSecondary: Boolean = false,
    val tintStrength: Int = 50,
) {
    val fixedAccent get() = customAccent ?: theme.accent
    val backgroundPrimary get() = primary.takeIf { customBackground }
    val backgroundSecondary get() = secondary.takeIf { customBackground && useSecondary }

    fun preset(value: TvTheme) = copy(theme = value, customAccent = null)

    fun withPhase(degrees: Double): Int {
        if (!rgbEnabled) return fixedAccent
        val base = TvColorInput.hsv(fixedAccent)
        val saturation = when (spectrum) {
            TvSpectrum.STANDARD -> base.saturation.coerceIn(46, 90)
            TvSpectrum.SOFT -> (base.saturation * .58).roundToInt().coerceIn(28, 48)
        }
        return TvColorInput.Hsv((base.hue + degrees).roundToInt() % 360,
            saturation, base.brightness.coerceAtLeast(80)).color()
    }

    fun save(settings: SharedPreferences) {
        settings.edit().putString("tv-color-theme", theme.name)
            .putBoolean("tv-color-custom-accent", customAccent != null)
            .putInt("tv-color-fixed-accent", fixedAccent)
            .putBoolean("tv-color-rgb", rgbEnabled)
            .putString("tv-color-spectrum", spectrum.name)
            .putInt("tv-color-cycle-seconds", cycleSeconds)
            .putBoolean("tv-color-custom-background", customBackground)
            .putInt("tv-color-background-primary", primary)
            .putInt("tv-color-background-secondary", secondary)
            .putBoolean("tv-color-use-secondary", useSecondary)
            .putInt("tv-color-glass-tint", tintStrength)
            .apply()
    }

    companion object {
        fun read(settings: SharedPreferences): TvColorSettings {
            val legacyAccent = settings.getInt("accent", TvTheme.EMERALD.accent)
            val legacyTheme = TvTheme.entries.find { it.accent == legacyAccent }
            val theme = TvTheme.entries.find { it.name == settings.getString("tv-color-theme", null) }
                ?: return TvColorSettings(theme = legacyTheme ?: TvTheme.EMERALD,
                    customAccent = legacyAccent.takeIf { legacyTheme == null },
                    rgbEnabled = settings.getBoolean("cycle-rgb", false))
            val defaults = TvColorSettings()
            return TvColorSettings(theme,
                settings.getInt("tv-color-fixed-accent", theme.accent).takeIf {
                    settings.getBoolean("tv-color-custom-accent", false)
                }, settings.getBoolean("tv-color-rgb", false),
                TvSpectrum.entries.find { it.name == settings.getString("tv-color-spectrum", null) }
                    ?: TvSpectrum.STANDARD,
                settings.getInt("tv-color-cycle-seconds", defaults.cycleSeconds).coerceIn(6, 90),
                settings.getBoolean("tv-color-custom-background", false),
                settings.getInt("tv-color-background-primary", defaults.primary),
                settings.getInt("tv-color-background-secondary", defaults.secondary),
                settings.getBoolean("tv-color-use-secondary", false),
                settings.getInt("tv-color-glass-tint", defaults.tintStrength).coerceIn(0, 100))
        }
    }
}

/** Lazily advances from the previous rate. Changing speed never rewinds elapsed phase. */
internal class TvRgbPhase(var degrees: Double = 0.0) {
    private var lastTime: Long? = null
    private var rate = 0.0

    fun step(config: TvColorSettings, now: Long, motionAllowed: Boolean): Double {
        lastTime?.let { previous -> degrees = (degrees + (now - previous).coerceAtLeast(0) * rate) % 360 }
        lastTime = now
        rate = if (config.rgbEnabled && motionAllowed) .36 / config.cycleSeconds else 0.0
        return degrees
    }

    fun adopt(phase: Double, now: Long) {
        degrees = phase
        lastTime = now
    }
}

/** Both TV activities sample the same timeline. It schedules no work while they are hidden. */
internal object TvRgbClock {
    private val applied = TvRgbPhase()

    fun appliedAccent(colors: TvColorSettings, now: Long, motionAllowed: Boolean): Int =
        colors.withPhase(applied.step(colors, now, motionAllowed))

    fun begin(colors: TvColorSettings, now: Long, motionAllowed: Boolean): TvRgbPhase =
        TvRgbPhase(applied.step(colors, now, motionAllowed))

    fun apply(phase: TvRgbPhase, now: Long) = applied.adopt(phase.degrees, now)
}

internal object TvColorInput {
    private val sixDigits = Regex("#?[a-fA-F0-9]{6}")

    fun parse(value: String): Int? = value.trim().takeIf(sixDigits::matches)
        ?.removePrefix("#")?.toInt(16)?.or(0xff000000.toInt())

    fun display(color: Int): String = "#%06X".format(color and 0xffffff)

    data class Hsv(val hue: Int, val saturation: Int, val brightness: Int) {
        fun color(): Int {
            val sector = hue % 360 / 60.0
            val value = brightness / 100.0
            val chroma = value * saturation / 100
            val middle = chroma * (1 - kotlin.math.abs(sector % 2 - 1))
            val neutral = value - chroma
            fun component(level: Double) = ((level + neutral) * 255).roundToInt().coerceIn(0, 255)
            val (red, green, blue) = when (sector.toInt()) {
                0 -> Triple(chroma, middle, 0.0)
                1 -> Triple(middle, chroma, 0.0)
                2 -> Triple(0.0, chroma, middle)
                3 -> Triple(0.0, middle, chroma)
                4 -> Triple(middle, 0.0, chroma)
                else -> Triple(chroma, 0.0, middle)
            }
            return 0xff000000.toInt() or (component(red) shl 16) or (component(green) shl 8) or component(blue)
        }
    }

    fun hsv(color: Int): Hsv {
        val red = color ushr 16 and 255
        val green = color ushr 8 and 255
        val blue = color and 255
        val peak = maxOf(red, green, blue)
        val difference = peak - minOf(red, green, blue)
        val sector = when {
            difference == 0 -> 0.0
            peak == red -> (green - blue).toDouble() / difference
            peak == green -> 2 + (blue - red).toDouble() / difference
            else -> 4 + (red - green).toDouble() / difference
        }
        return Hsv(((sector * 60 + 360) % 360).roundToInt() % 360,
            if (peak == 0) 0 else (100.0 * difference / peak).roundToInt(), (peak / 2.55).roundToInt())
    }
}
