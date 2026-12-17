package com.example.orbittv

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class FireTvScrollbarsTest {
    private fun styles(source: String): Map<String, Element> {
        val xml = File("src/$source/res/values/themes.xml")
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(xml).getElementsByTagName("style")
        return (0 until nodes.length).map { nodes.item(it) as Element }.associateBy { it.getAttribute("name") }
    }

    private fun Element.items(): Map<String, String> {
        val nodes = getElementsByTagName("item")
        return (0 until nodes.length).map { nodes.item(it) as Element }
            .associate { it.getAttribute("name") to it.textContent.trim() }
    }

    @Test fun tvWidgetsKeepMaterialParentsAndHideScrollbarsInBothContexts() {
        val styles = styles("fireTv")
        val activity = styles.getValue("OrbitTvScrollbars").items()
        val dialog = styles.getValue(activity.getValue("android:alertDialogTheme").removePrefix("@style/"))
        assertEquals("@style/Theme.Orbit.GlassDialog", dialog.getAttribute("parent"))
        for (widget in listOf("ScrollView", "HorizontalScrollView", "ListView")) {
            val key = "android:" + widget.replaceFirstChar { it.lowercaseChar() } + "Style"
            for (context in listOf(activity, dialog.items())) {
                val style = styles.getValue(context.getValue(key).removePrefix("@style/"))
                assertEquals("@android:style/Widget.Material.$widget", style.getAttribute("parent"))
                assertEquals(mapOf("android:scrollbars" to "none"), style.items())
            }
        }
        for (part in listOf("Thumb", "Track")) {
            assertEquals("@android:color/transparent", dialog.items()["android:scrollbar${part}Vertical"])
        }
    }

    @Test fun sharedActivityAndDialogThemesDoNotEnableTheOverlay() {
        val shared = styles("main")
        assertTrue(shared.getValue("OrbitTvScrollbars").items().isEmpty())
        for (name in listOf("Theme.ORBITTV", "Theme.Orbit.GlassDialog")) {
            assertTrue(shared.getValue(name).items().keys.none {
                it.contains("scroll", ignoreCase = true) || it == "android:listViewStyle"
            })
        }
        val activity = File("src/main/java/com/example/orbittv/MainActivity.kt").readText()
        assertTrue(activity.contains("if (television) theme.applyStyle(R.style.OrbitTvScrollbars, true)"))
    }
}
