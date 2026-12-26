package com.example.orbittv

import androidx.core.graphics.ColorUtils

internal class WebsiteXboxFrame {
    val wave = ByteArray(WebsiteXboxMath.xboxWaveSize) { 128.toByte() }
    var time = 0f
    var bass = 0f
    var level = 0f
    var beat = 0f
    var waveLevel = 0f
    var hue = 0f
    var throttled = false
    var dt = 0f
    var brightness = 1f
    var terrainMode = false
    var terrainPalette = DimensionPalette.ORIGINAL
    var targetSeconds = 1f / 60f
    val terrain by lazy(LazyThreadSafetyMode.NONE) { ReactiveTerrainFrame() }

    fun copyFrom(source: WebsiteXboxFrame) {
        source.wave.copyInto(wave)
        throttled = source.throttled
        terrainMode = source.terrainMode
        terrainPalette = source.terrainPalette
        targetSeconds = source.targetSeconds
        if (terrainMode) terrain.copyFrom(source.terrain)
        time = source.time; bass = source.bass; level = source.level; beat = source.beat
        waveLevel = source.waveLevel; hue = source.hue; dt = source.dt; brightness = source.brightness
    }
}

internal class WebsiteXboxMotion {
    val frame = WebsiteXboxFrame()
    private val hsl = FloatArray(3)
    private var lastColor = 0

    fun advance(signal: WebsiteXboxSignal, seconds: Float, color: Int, options: MusicVisualOptions): WebsiteXboxFrame {
        val dt = WebsiteXboxMath.xboxDelta(seconds)
        if (dt > 0) {
            val sensitivity = options.sensitivity
            val attack = WebsiteXboxMath.xboxAttack(dt)
            val release = WebsiteXboxMath.xboxRelease(dt)
            val bass = WebsiteXboxMath.xboxBass(signal.bass, sensitivity)
            val level = WebsiteXboxMath.xboxLevel(signal.mids, signal.treble, signal.intensity, sensitivity)
            frame.bass += (bass - frame.bass) * if (bass > frame.bass) attack else release
            frame.level += (level - frame.level) * if (level > frame.level) attack else release
            frame.beat = WebsiteXboxMath.xboxBeat(frame.bass)
            frame.waveLevel += (WebsiteXboxMath.xboxBass(signal.intensity, sensitivity) - frame.waveLevel) * attack
            frame.time += WebsiteXboxMath.xboxAdvance(dt, frame.level, options.speed)
            for (index in frame.wave.indices) {
                val sample = signal.wave[index * signal.wave.size / frame.wave.size].toInt() and 255
                frame.wave[index] = WebsiteXboxMath.xboxWaveByte(sample.toFloat(), sensitivity).toInt().toByte()
            }
        }
        if (color != lastColor) {
            lastColor = color
            ColorUtils.colorToHSL(color, hsl)
            frame.hue = hsl[0] / 360f
        }
        frame.dt = dt
        frame.brightness = options.brightness
        return frame
    }
}
