package com.example.orbittv

import java.io.File
import org.junit.Assert.*
import org.junit.Test

class DocumentPickerTest {
    @Test fun availableDocumentPickerKeepsTheOriginalMediaContract() {
        for ((music, mime) in listOf(true to "audio/*", false to "video/*")) {
            val picker = DocumentPicker.forMedia(music)
            assertTrue(picker.media)
            assertEquals(mime, picker.mimeType)
            assertTrue(picker.launch { action ->
                assertEquals(PickerAction.OPEN_DOCUMENT, action)
                assertEquals(1, picker.codeFor(action))
                true
            })
        }
    }

    @Test fun failedLaunchTriesContentExactlyOnce() {
        val tried = mutableListOf<PickerAction>()
        val picker = DocumentPicker.MUSIC
        assertTrue(picker.launch {
            tried.add(it)
            it == PickerAction.GET_CONTENT
        })
        assertEquals(listOf(PickerAction.OPEN_DOCUMENT, PickerAction.GET_CONTENT), tried)
        assertEquals(DocumentPicker.CONTENT_MEDIA_RESULT, picker.codeFor(PickerAction.GET_CONTENT))
    }

    @Test fun noPickerOffersMusicSyncOrProviderConnections() {
        for ((music, page) in listOf(true to "music-sync", false to "connections")) {
            val picker = DocumentPicker.forMedia(music)
            assertFalse(picker.launch { false })
            assertEquals(page, picker.recoveryPage)
        }
    }

    @Test fun oneTimeImportsKeepTheirResultHandlersWhenUsingContent() {
        for ((picker, code) in listOf(DocumentPicker.COOKIES to 914, DocumentPicker.CATALOGUE to 915)) {
            assertEquals("*/*", picker.mimeType)
            assertFalse(picker.media)
            assertTrue(picker.launch { it == PickerAction.GET_CONTENT })
            assertEquals(code, picker.codeFor(PickerAction.GET_CONTENT))
            assertFalse(picker.launch { false })
            assertNull(picker.recoveryPage)
        }
    }

    @Test fun folderCannotFallBackToAFile() {
        val actions = mutableListOf<PickerAction>()
        assertFalse(DocumentPicker.FOLDER.launch { actions.add(it); false })
        assertEquals(listOf(PickerAction.OPEN_TREE), actions)
        assertEquals(913, DocumentPicker.FOLDER.codeFor(PickerAction.OPEN_TREE))
    }

    @Test fun androidBoundaryChecksResolutionAndHandlesDisappearingPicker() {
        // The Android framework exception and Activity cannot be instantiated in local JVM tests.
        val source = File("src/main/java/com/example/orbittv/MainActivity.kt").readText()
        val guard = source.substringAfter("private fun tryStartPicker(").substringBefore("private fun showPickerRecovery(")
        val check = guard.indexOf("if (intent.resolveActivity(packageManager) == null) return false")
        val launch = guard.indexOf("startActivityForResult(intent, code)")
        assertTrue(check >= 0 && launch > check)
        assertTrue(guard.indexOf("catch (_: ActivityNotFoundException)") > launch)
        assertEquals(1, source.split("startActivityForResult(").size - 1)
    }
}
