package com.example.orbittv

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TvVividBackdropTest {
    @Test fun savedSceneIdsRoundTripBesideLegacyAndFallbackSelections() {
        assertEquals(TvAmbientStyle.AURORA, tvAmbientStyle(settings(null)))
        assertEquals(TvAmbientStyle.STATIC_GRADIENT, tvAmbientStyle(settings(null, animated = false)))
        assertEquals(TvAmbientStyle.AURORA, tvAmbientStyle(settings("REMOVED_STYLE")))
        val legacy = listOf("AURORA", "CLOUD_DRIFT", "ORBITAL_WAVES", "STARFIELD", "STATIC_GRADIENT")
        assertEquals(legacy, TvAmbientStyle.entries.filter { it.vivid == null }.map { it.name })
        val vivid = TvAmbientStyle.entries.filter { it.vivid != null }
        assertEquals(10, vivid.mapNotNull { it.vivid?.id }.distinct().size)
        for (style in TvAmbientStyle.entries) {
            assertEquals(style, tvAmbientStyle(settings(style.name, animated = false)))
        }
    }

    @Test fun motionWrapsAtEachScenePeriodWithContinuousPositionAndVelocity() {
        val step = .001
        for (scene in TvVividScene.entries) {
            val start = scene.angle(0.0)
            val wrap = scene.angle(scene.cycleSeconds.toDouble())
            val later = scene.angle(scene.cycleSeconds + step)
            val ahead = scene.angle(step)
            val justBefore = scene.angle(scene.cycleSeconds - step)
            assertEquals(sin(start), sin(wrap), 1e-9)
            assertEquals(sin(ahead), sin(later), 1e-9)
            assertTrue(abs(sin(justBefore) - sin(start)) < .001)
            assertEquals(cos(start), cos(justBefore), 1e-8)
            assertNotEquals(start, scene.angle(scene.cycleSeconds / 4.0), 1e-5)
        }
    }

    @Test fun brightestFixedPaletteAndAllSceneLightsRespectContrastBudget() {
        val inputs = listOf(0xffffffff.toInt(), 0xff00ff00.toInt(), 0xff0000ff.toInt(),
            0xffff0000.toInt(), 0xffffcc00.toInt(), 0xff172031.toInt()) +
            TvVividScene.entries.flatMap { listOf(it.mainLight, it.reflectedLight, it.rimLight) }
        val mutedText = luminance(0xffaabbbd.toInt())
        for (input in inputs) {
            val bounded = vividPigment(input)
            for (shift in listOf(0, 8, 16)) assertTrue((bounded ushr shift and 255) <= vividMaxChannel)
            assertTrue((mutedText + .05) / (luminance(bounded) + .05) >= 4.5)
        }
        assertEquals(0xff172031.toInt(), vividPigment(0xff172031.toInt()))
    }

    private fun luminance(color: Int): Double {
        fun channel(shift: Int): Double {
            val value = (color ushr shift and 255) / 255.0
            return if (value <= .04045) value / 12.92 else ((value + .055) / 1.055).pow(2.4)
        }
        return .2126 * channel(16) + .7152 * channel(8) + .0722 * channel(0)
    }

    private fun settings(style: String?, animated: Boolean = true): SharedPreferences = Proxy.newProxyInstance(
        SharedPreferences::class.java.classLoader, arrayOf(SharedPreferences::class.java),
    ) { _, method, arguments ->
        when (method.name) {
            "getString" -> if (arguments[0] == "tv-background-style") style else arguments[1]
            "getBoolean" -> if (arguments[0] == "animated-background") animated else arguments[1]
            else -> error("Reading a backdrop should not ${method.name}")
        }
    } as SharedPreferences
}
