package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class DownloadsShownTest {
    private val saved = OrbitDownload("first", "First", "complete")
    private val queued = OrbitDownload("second", "Second", "queued")
    private val paused = OrbitDownload("third", "Third", "paused")
    private val items = listOf(queued, saved, paused)

    private fun tvStates(items: List<OrbitDownload>) =
        downloadsShown(true, items).associate { it.key to it.status }

    @Test fun tvDropsUnfinishedRecords() {
        assertEquals(listOf(saved), downloadsShown(true, items))
    }

    @Test fun mobileKeepsEveryRecordInOrder() {
        assertEquals(items, downloadsShown(false, items))
    }

    @Test fun addingOrUpdatingUnfinishedRecordsLeavesTvStatesUnchanged() {
        val before = tvStates(listOf(saved))
        assertEquals(before, tvStates(listOf(saved, queued)))
        assertEquals(before, tvStates(listOf(saved, queued.copy(status = "downloading", done = 42))))
    }

    @Test fun completionAndRemovalChangeTvStates() {
        val before = tvStates(items)
        val completed = queued.copy(status = "complete")
        val after = tvStates(listOf(completed, saved, paused))
        assertNotEquals(before, after)
        assertEquals(mapOf(completed.key to "complete", saved.key to "complete"), after)
        assertNotEquals(after, tvStates(listOf(completed, paused)))
    }
}
