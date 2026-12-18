package com.example.orbittv

import android.content.SharedPreferences
import java.io.File
import java.lang.reflect.Proxy
import java.nio.file.Files
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TvVividBackdropTest {
    private val manifest = File("../scripts/vivid-assets.txt").readLines()
    private val loader = File("src/main/java/com/example/orbittv/TvVividBackdrop.kt").readText()

    @Test fun manifestMatchesTheAtlasOrderAndFullSizeAssetPaths() {
        assertEquals(TvVividScene.entries.map { "${it.id}.webp" } + "thumbnails.webp", manifest)
        assertEquals(11, manifest.distinct().size)
        // Guard the runtime contract without initializing Android's Looper or BitmapFactory.
        assertTrue(loader.contains("context.assets.open(\"vivid-tv/\$name\")"))
        assertTrue(loader.contains("Shared.read(app, \"\${scene.id}.webp\")"))
        assertTrue(loader.contains("read(context, \"thumbnails.webp\")"))
    }

    @Test fun atlasTilesCoverTwoRowsOfFiveAndMissingImagesLeaveTheGroundAndLights() {
        assertTrue(loader.contains("val x = (next.ordinal % 5) * 128"))
        assertTrue(loader.contains("val y = (next.ordinal / 5) * 72"))
        assertTrue(loader.contains("source.set(x, y, x + 128, y + 72)"))
        val tiles = TvVividScene.entries.map {
            val x = it.ordinal % 5 * 128
            val y = it.ordinal / 5 * 72
            assertTrue(x >= 0 && x + 128 <= 640 && y >= 0 && y + 72 <= 144)
            x to y
        }
        assertEquals(10, tiles.distinct().size)
        assertTrue(loader.contains("if (!thumbnail) art.request(next)"))
        assertTrue(loader.contains("val artwork = bitmap ?: art.preview"))
        assertTrue(loader.contains("if (artwork != null)"))
        assertTrue(loader.contains("if (!thumbnail) light.draw("))
        assertTrue(loader.substringAfter("fun read(context: Context, name: String)").contains("}.getOrNull()"))
    }

    private fun stage(source: File, output: File, error: String? = null) {
        val process = ProcessBuilder("python3", "../scripts/stage-vivid-assets.py",
            source.path, "--output", output.path).redirectErrorStream(true).start()
        val message = process.inputStream.bufferedReader().use { it.readText() }
        val status = process.waitFor()
        if (error == null) assertEquals(message, 0, status)
        else {
            assertNotEquals(0, status)
            assertTrue(message, message.contains(error))
        }
    }

    @Test fun stagingValidatesTheFullPackBeforeCopyingOnlyCanonicalNames() {
        val temp = Files.createTempDirectory("vivid-pack-").toFile()
        try {
            val root = temp.resolve("source")
            val dir = root.resolve("vivid-tv").apply { mkdirs() }
            val output = temp.resolve("output")
            val header = "RIFF\u0004\u0000\u0000\u0000WEBP".toByteArray()
            for (name in manifest.dropLast(1)) dir.resolve(name).writeBytes(header)
            val atlas = dir.resolve("thumbnails.webp")
            stage(root, output, "missing Vivid asset")
            atlas.writeBytes(byteArrayOf())
            stage(dir, output, "empty Vivid asset")
            atlas.writeText("RIFF1234JPEG")
            stage(dir, output, "invalid WebP header")
            assertTrue(!output.exists())
            atlas.writeBytes(header)
            dir.resolve("extra.webp").writeBytes(header)
            stage(root, output)
            assertEquals(manifest.sorted(), output.resolve("vivid-tv").list()!!.sorted())
        } finally {
            temp.deleteRecursively()
        }
    }

    @Test fun apkRecoveryChecksEntriesAndIgnoresUnrelatedFiles() {
        val temp = Files.createTempDirectory("vivid-apk-").toFile()
        try {
            val apk = temp.resolve("source.apk")
            val output = temp.resolve("output")
            fun pack(names: List<String>) {
                ZipOutputStream(apk.outputStream()).use { zip ->
                    for (name in names) {
                        zip.putNextEntry(ZipEntry("assets/vivid-tv/$name"))
                        zip.write("RIFF1234WEBP".toByteArray())
                        zip.closeEntry()
                    }
                }
            }
            pack(manifest.drop(1))
            stage(apk, output, "missing or duplicate Vivid asset")
            pack(manifest + "extra.webp")
            stage(apk, output)
            assertEquals(manifest.sorted(), output.resolve("vivid-tv").list()!!.sorted())
        } finally {
            temp.deleteRecursively()
        }
    }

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
