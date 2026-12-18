package com.example.orbittv

import android.app.AlertDialog
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.ArrayAdapter
import android.widget.Switch
import android.widget.TextView
import org.json.JSONObject

internal object TvSubtitleOptionStyle {
    val size = orbitTvTextSize(16)
    const val color = OrbitStyle.text
}

internal class OpenSubtitlesDialog(private val host: MainActivity, private val refresh: () -> Unit) {
    private val preferences = SubtitlePreferences(host)
    private val credentials = ProviderCredentials(host)
    private val settings = OrbitLibrary(host).preferences

    fun show() {
        val contents = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            val inset = (20 * resources.displayMetrics.density).toInt()
            setPadding(inset, 0, inset, 0)
        }
        val saved = runCatching { credentials.openSubtitles() }.getOrNull()
        fun addLabel(value: String) = TextView(host).apply {
            text = value
            if (host.television) {
                textSize = orbitTvTextSize(14)
                setTextColor(OrbitStyle.text)
            }
            contents.addView(this)
        }
        fun toggle(label: String, value: Boolean) = Switch(host).apply {
            text = label
            isChecked = value
            if (host.television) styleTvDialogControl(host)
            contents.addView(this)
        }
        fun field(label: String, value: String = "", secret: Boolean = false) = EditText(host).apply {
            hint = label
            contentDescription = label
            setSingleLine(true)
            if (secret) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(value)
            if (host.television) styleTvDialogControl(host)
            contents.addView(this)
        }
        fun options(label: String, current: String, choices: List<Pair<String, String>>): () -> String {
            addLabel(label)
            val control = Spinner(host).apply {
                val items = choices.map { it.second }
                val layout = android.R.layout.simple_spinner_dropdown_item
                if (host.television) {
                    contentDescription = label
                    styleTvDialogControl(host)
                    adapter = object : ArrayAdapter<String>(host, layout, items) {
                        private fun styleOption(view: View) = (view as TextView).apply {
                            textSize = TvSubtitleOptionStyle.size
                            setTextColor(TvSubtitleOptionStyle.color)
                        }

                        override fun getView(position: Int, recycled: View?, parent: ViewGroup): View =
                            styleOption(super.getView(position, recycled, parent))

                        override fun getDropDownView(position: Int, recycled: View?, parent: ViewGroup): View =
                            styleOption(super.getDropDownView(position, recycled, parent))
                    }
                } else adapter = ArrayAdapter(host, layout, items)
                setSelection(choices.indexOfFirst { it.first == current }.coerceAtLeast(0))
            }
            contents.addView(control)
            return { choices[control.selectedItemPosition.coerceAtLeast(0)].first }
        }
        val enabled = toggle("Use OpenSubtitles", preferences.enabled)
        val key = field(if (saved == null) "Application API key" else "Application API key (saved)", secret = true)
        val user = field("Account username (optional)")
        val pass = field("Account password (optional)", secret = true)
        addLabel("The application key enables search. Add your account to use its download allowance.")
        val languages = field("Languages in order, e.g. en, es", preferences.languages)
        val automatic = toggle("Automatically load strong online matches", preferences.automatic)
        val embedded = toggle("Prefer suitable embedded subtitles", preferences.embedded)
        val sdh = options("Hearing-impaired subtitles", preferences.sdh,
            listOf("include" to "Include", "prefer" to "Prefer", "exclude" to "Exclude"))
        val forced = options("Forced subtitles", preferences.forced,
            listOf("include" to "Include", "prefer" to "Prefer", "exclude" to "Exclude", "only" to "Only forced"))
        val status = addLabel("")
        if (saved != null) status.text = if (saved.has("token")) "Account saved" else "Application key saved"
        val view = ScrollView(host).apply { addView(contents) }
        val dialog = AlertDialog.Builder(host).setTitle("OpenSubtitles").setView(view)
            .setNegativeButton("Close", null).setNeutralButton("Save preferences", null)
            .setPositiveButton("Test and save", null).showOrbitDialog()
        var active: RequestScope? = null
        fun storePreferences() {
            preferences.enabled = enabled.isChecked
            preferences.automatic = automatic.isChecked
            preferences.embedded = embedded.isChecked
            preferences.languages = languages.text.toString().trim()
            preferences.sdh = sdh()
            preferences.forced = forced()
        }
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
            storePreferences()
            dialog.dismiss()
        }
        dialog.setOnDismissListener {
            active?.cancel()
            if (!host.isDestroyed) refresh()
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { button ->
            if (active != null) return@setOnClickListener
            val entered = key.text.toString().trim()
            val current = if (entered.isEmpty()) runCatching { credentials.openSubtitles() }.getOrNull()
                else JSONObject().put("key", entered)
            val username = user.text.toString().trim()
            val password = pass.text.toString()
            if (current == null) {
                status.text = "Enter the OpenSubtitles application key."
                return@setOnClickListener
            }
            if (username.isEmpty() != password.isEmpty()) {
                status.text = "Enter both account fields to sign in."
                return@setOnClickListener
            }
            val scope = RequestScope()
            active = scope
            button.isEnabled = false
            status.text = if (username.isEmpty()) "Testing connection…" else "Signing in…"
            val request = JSONObject().put("operation", if (username.isEmpty()) "subtitle-test" else "subtitle-login")
                .put("config", current).put("username", username).put("password", password)
            PlaybackExtras.worker.execute {
                val result = runCatching { PlaybackExtras(host).run(scope, request) }
                    .getOrElse { JSONObject().put("status", "unavailable") }
                host.runOnUiThread {
                    if (!dialog.isShowing || active !== scope || host.isDestroyed) return@runOnUiThread
                    active = null
                    button.isEnabled = true
                    status.text = subtitleServiceMessage(result)
                    if (result.optString("status") == "ready") {
                        if (result.has("token")) current.put("token", result.optString("token"))
                            .put("host", result.optString("host"))
                        val stored = runCatching { credentials.saveOpenSubtitles(current) }.isSuccess
                        if (stored) {
                            enabled.isChecked = true
                            storePreferences()
                            key.text.clear()
                            pass.text.clear()
                        } else status.text = "Android could not save the OpenSubtitles credentials."
                    }
                    settings.edit().putString("opensubtitles-status", result.optString("status"))
                        .putString("opensubtitles-allowance", result.optJSONObject("allowance")?.toString()).apply()
                }
            }
        }
    }
}
