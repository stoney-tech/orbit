package com.example.orbittv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WatchingSyncTest {
    private fun response() = JSONObject().put("epoch","one").put("cursor",4)
        .put("records",JSONArray()).put("acknowledgements",JSONArray())

    private fun page(value: JSONObject, queued: Boolean = true) =
        WatchPage(value,"one",4,if (queued) setOf("change") else emptySet())

    private fun record() = JSONObject().put("identity",JSONObject().put("kind","movie").put("imdb","tt9900001"))
        .put("key","movie-1").put("status","progress").put("duration",100).put("position",20)
        .put("updated",1).put("revision",5)

    @Test fun malformedPageCannotAdvanceCursor() {
        for (invalid in listOf(JSONObject.NULL, record().put("position",101),record().put("revision",1.5),
            record().put("key",""),record().put("identity",JSONObject()))) {
            val value = response().put("cursor",6).put("reset",true)
                .put("records",JSONArray().put(record()).put(invalid))
            assertThrows(IllegalArgumentException::class.java) { page(value) }
        }
    }

    @Test fun unchangedCursorWithoutAcknowledgementsStopsTheBatch() {
        assertThrows(IllegalArgumentException::class.java) { page(response()) }
        assertThrows(IllegalArgumentException::class.java) { page(response().put("more",true),false) }
    }

    @Test fun retriesDoubleAndStayBounded() {
        assertEquals(listOf(5000L,10000L,20000L,40000L,80000L,120000L,120000L),(0..6).map(::watchRetryMs))
    }

    @Test fun idlePollAndAcknowledgedWriteNeedNoCursorAdvance() {
        assertEquals(4L,page(response(),false).cursor)
        val ack = JSONObject().put("operation","change").put("accepted",true)
        assertEquals(setOf("change"),page(response().put("acknowledgements",JSONArray().put(ack))).sent)
    }

    @Test fun validRecordAdvancesAndChangedEpochCanResetCursor() {
        assertEquals(5L,page(response().put("cursor",5).put("records",JSONArray().put(record()))).changed.single().revision)
        assertEquals(0L,page(response().put("reset",true).put("epoch","two").put("cursor",0)).cursor)
    }
}
