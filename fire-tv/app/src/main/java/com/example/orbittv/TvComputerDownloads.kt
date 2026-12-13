package com.example.orbittv

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.LinearLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Executor

internal val tvYoutubeJobId = Regex("(?:audio|video)-[A-Za-z0-9_-]{11}")

internal class TvYoutubeOrder private constructor(private val request: JSONObject) {
    fun payload(): JSONObject = request

    companion object {
        fun create(songs: List<OnlineSong>, music: Boolean, format: String, quality: String): TvYoutubeOrder {
            val choices = songs.distinctBy(OnlineSong::id).take(60)
            require(choices.isNotEmpty() && choices.all { youtubeVideoId.matches(it.id) })
            val entries = JSONArray()
            choices.forEach { song ->
                entries.put(JSONObject().put("id", song.id).put("title", song.title.filterNot(Char::isISOControl).take(140)))
            }
            return TvYoutubeOrder(JSONObject().put("entries", entries).put("kind", if (music) "audio" else "video")
                .put("format", format).put("quality", quality))
        }

        fun restore(value: String?): TvYoutubeOrder? = value?.takeIf { it.toByteArray(Charsets.UTF_8).size <= 48 * 1024 }?.let {
            runCatching { TvYoutubeOrder(JSONObject(it)) }.getOrNull()
        }
    }
}

internal class TvComputerDownloads(
    private val context: Context,
    private val worker: Executor,
    private val settings: SharedPreferences,
    private val openMusicSync: () -> Unit,
) {
    private val key = "tv-pending-youtube-order"
    private val serverKey = "tv-pending-youtube-server"
    private var newRequest = false

    fun enqueue(order: TvYoutubeOrder): Boolean {
        if (settings.contains(key)) return false
        val pairedPin = runCatching { MusicSync(context).computer?.pin }.getOrNull()
        settings.edit().putString(key, order.payload().toString()).putString(serverKey, pairedPin).apply()
        newRequest = true
        return true
    }

    fun addTo(parent: LinearLayout, glass: SettingsGlass) {
        val submitOnOpen = newRequest
        newRequest = false
        glass.addCard(parent, "YouTube downloads", "Files are saved on your paired computer.") {
            val card = this
            val status = glass.label("Checking computer…", 14, color = OrbitStyle.muted).also(::addView)
            val destination = glass.label("", 13, color = OrbitStyle.muted).also(::addView)
            val jobs = glass.label("", 14).also(::addView)
            val handler = Handler(Looper.getMainLooper())
            var current: RequestScope? = null
            val pending = { TvYoutubeOrder.restore(settings.getString(key, null)) }
            lateinit var retry: View
            lateinit var forget: View
            lateinit var refresh: View
            lateinit var retryJob: View
            var retryableJobs = emptyList<Pair<String, String>>()
            lateinit var request: (Boolean, String?) -> Unit
            val checkAgain = Runnable { request(false, null) }

            fun showPending() {
                retry.visibility = if (pending() != null) View.VISIBLE else View.GONE
                forget.visibility = if (settings.contains(key)) View.VISIBLE else View.GONE
            }

            request = run@{ submit, failedId ->
                handler.removeCallbacks(checkAgain)
                if (current != null || !card.isAttachedToWindow) return@run
                val order = if (submit) pending() ?: return@run else null
                val expectedPin = if (submit) settings.getString(serverKey, null) else null
                val scope = RequestScope().also { current = it }
                if (submit || jobs.text.isEmpty()) status.text = if (submit) "Sending to the computer…" else "Checking computer…"
                refresh.isEnabled = false
                retry.isEnabled = false
                forget.isEnabled = false
                retryJob.isEnabled = false
                worker.execute {
                    val outcome = runCatching {
                        val computer = MusicSync(context).computer ?: throw ProviderFailure("Pair your music computer first.")
                        if (expectedPin != null && expectedPin != computer.pin) {
                            throw ProviderFailure("This request belongs to another paired computer. Clear it to send a new request.")
                        }
                        val client = MusicSyncClient(computer, scope)
                        if (failedId == null) client.youtubeJobs(order) else client.retryYoutubeJob(failedId)
                    }
                    handler.post {
                        if (current !== scope) return@post
                        current = null
                        refresh.isEnabled = true
                        retry.isEnabled = true
                        forget.isEnabled = true
                        retryJob.isEnabled = true
                        outcome.onSuccess { response ->
                            val items = response.optJSONArray("items")
                            if (items == null) {
                                status.text = "The computer returned an unsupported job response."
                            } else {
                                if (submit) settings.edit().remove(key).remove(serverKey).apply()
                                val folders = response.optJSONObject("destinations")
                                destination.text = listOfNotNull(folders?.optString("audio")?.takeIf(String::isNotBlank),
                                    folders?.optString("video")?.takeIf(String::isNotBlank)).distinct().joinToString(" · ").take(170)
                                status.text = if (items.length() == 0) "No server downloads yet." else "Computer job status"
                                val rows = (0 until minOf(60, items.length())).mapNotNull { items.optJSONObject(it) }
                                jobs.text = rows.joinToString("\n", transform = ::jobLabel)
                                retryableJobs = rows.mapNotNull { row ->
                                    if (row.optString("state") !in retryStates) return@mapNotNull null
                                    val id = row.optString("id").takeIf(tvYoutubeJobId::matches) ?: return@mapNotNull null
                                    id to jobLabel(row)
                                }
                                retryJob.visibility = if (retryableJobs.isEmpty()) View.GONE else View.VISIBLE
                                if (rows.any { it.optString("state") in activeStates }) {
                                    handler.postDelayed(checkAgain, 5_000)
                                }
                            }
                        }.onFailure {
                            status.text = when (it) {
                                is ProviderFailure -> it.message ?: "The computer could not complete this job."
                                is IOException -> "Computer unavailable. Check Music Sync on the computer and retry."
                                else -> "Orbit could not check the computer."
                            }
                        }
                        showPending()
                    }
                }
            }

            retry = glass.command("Retry unsent download", OrbitStyle.repeat) { request(true, null) }.also(::addView)
            forget = glass.command("Clear unsent request", OrbitStyle.close) {
                settings.edit().remove(key).remove(serverKey).apply()
                showPending()
                request(false, null)
            }.also(::addView)
            retryJob = glass.command("Retry a computer job", OrbitStyle.repeat) { anchor ->
                glass.popup(anchor, "Retry a computer job", preserveScroll = true) { menu, popup ->
                    for ((id, name) in retryableJobs) menu.addView(glass.command(name) {
                        popup.dismiss()
                        request(false, id)
                    })
                }
            }.apply { visibility = View.GONE }.also(::addView)
            refresh = glass.command("Refresh server jobs", OrbitStyle.repeat) { request(false, null) }.also(::addView)
            addView(glass.command("Music Sync connection", SettingsGlass.connections) { openMusicSync() })
            showPending()
            card.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(view: View) = Unit
                override fun onViewDetachedFromWindow(view: View) {
                    handler.removeCallbacks(checkAgain)
                    current?.cancel()
                    current = null
                }
            })
            card.post { request(submitOnOpen, null) }
        }
    }

    private fun jobLabel(row: JSONObject): String {
        val title = row.optString("title").filterNot(Char::isISOControl).take(125).ifBlank { "YouTube media" }
        val done = row.optLong("done", -1)
        val total = row.optLong("total", -1)
        val progress = if (done >= 0 && total > 0) " · ${(100.0 * done.coerceAtMost(total) / total).toInt()}%" else ""
        val state = when (row.optString("state")) {
            "queued" -> "Queued on computer"
            "running" -> "Downloading$progress"
            "converting" -> "Preparing file"
            "complete" -> "Saved on computer"
            "failed" -> "Download failed on computer"
            "paused" -> "Paused on computer"
            "cancelled" -> "Cancelled"
            else -> "Status unavailable"
        }
        return "$title · $state"
    }

    private companion object {
        val activeStates = setOf("queued", "running", "converting")
        val retryStates = setOf("failed", "paused", "cancelled")
    }
}
