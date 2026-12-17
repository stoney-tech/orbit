package com.example.orbittv

import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Insets
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.EditText
import android.widget.ListView
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.doOnDetach
import androidx.core.view.doOnPreDraw
import kotlin.math.roundToInt

private const val FIRE_TV_FEATURE = "amazon.hardware.fire_tv"

internal fun Context.isOrbitTelevision(): Boolean =
    (resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION ||
        packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
        packageManager.hasSystemFeature(FIRE_TV_FEATURE)

internal fun Context.orbitTvUiContext(): Context {
    if (!packageManager.hasSystemFeature(FIRE_TV_FEATURE)) return this
    val density = (resources.configuration.densityDpi * .96f).roundToInt()
    return createConfigurationContext(Configuration().apply { densityDpi = density })
}

internal fun Context.orbitTvSafeInsets(bars: Insets): Insets {
    if (!packageManager.hasSystemFeature(FIRE_TV_FEATURE)) return bars
    // Give controls room at the edges of the Fire TV screen.
    val display = resources.displayMetrics
    val horizontal = (display.widthPixels * .025f).roundToInt()
    val vertical = (display.heightPixels * .025f).roundToInt()
    return Insets.of(maxOf(bars.left, horizontal), maxOf(bars.top, vertical),
        maxOf(bars.right, horizontal), maxOf(bars.bottom, vertical))
}

internal fun Window.prepareOrbitFullscreen() {
    setDecorFitsSystemWindows(false)
    attributes = attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    }
    hideOrbitSystemBars()
}

internal fun Window.hideOrbitSystemBars() = decorView.hideOrbitSystemBars()

internal fun View.hideOrbitSystemBars() {
    windowInsetsController?.apply {
        systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        hide(WindowInsets.Type.systemBars())
    }
}

internal fun <T : Dialog> T.showOrbitDialog(): T {
    val dialogWindow = window
    // Keep the activity in control of the system bars until the dialog has its own controller.
    dialogWindow?.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
    show()
    dialogWindow?.hideOrbitSystemBars()
    dialogWindow?.clearFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
    if (this is AlertDialog && dialogWindow != null) {
        val host = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
            .firstOrNull { it is MainActivity || it is PlaybackActivity }
        val accent = when (host) {
            is MainActivity -> host.orbitDialogAccent
            is PlaybackActivity -> host.orbitControlAccent
            else -> null
        }
        if (BuildConfig.FIRE_TV && host != null && accent != null && host.isOrbitTelevision()) {
            val material = if (host is MainActivity) host.orbitGlassMaterial
                else (host as PlaybackActivity).playbackGlass
            styleTelevisionDialog(dialogWindow, host as Activity, material, accent)
        } else {
            if (host is MainActivity && accent != null) {
                val rim = host.orbitGlassMaterial.fallbackSurface(host, GlassRole.DIALOG, accent)
                val inset = (18 * context.resources.displayMetrics.density).toInt()
                dialogWindow.setBackgroundDrawable(InsetDrawable(rim, inset))
            }
            styleOrbitActions(dialogWindow.decorView)
        }
    }
    return this
}

private fun AlertDialog.styleTelevisionDialog(window: Window, host: Activity, material: GlassMaterial, accent: Int) {
    val display = host.resources.displayMetrics
    fun dp(value: Int) = (display.density * value).roundToInt()
    val content = window.findViewById<ViewGroup>(android.R.id.content) ?: return
    val panel = content.getChildAt(0) as? ViewGroup ?: content
    window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    window.setGravity(Gravity.CENTER)
    window.setLayout(minOf(dp(560), (display.widthPixels * .90f).roundToInt()), ViewGroup.LayoutParams.WRAP_CONTENT)
    // The vendor AlertDialog supplies its own panel backgrounds. Keep the native children and
    // apply the material and insets at their measured container, so long text can wrap safely.
    content.background = null
    panel.background = material.fallbackSurface(host, GlassRole.DIALOG, accent)
    if (panel !== content) panel.layoutParams = panel.layoutParams.apply { height = ViewGroup.LayoutParams.WRAP_CONTENT }
    panel.setPaddingRelative(dp(22), dp(12), dp(22), dp(12))
    findViewById<TextView>(android.R.id.message)?.apply {
        setTextColor(OrbitStyle.text)
        setLineSpacing(dp(3).toFloat(), 1f)
    }
    listView?.apply {
        selector = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(androidx.core.graphics.ColorUtils.setAlphaComponent(accent, 35))
            setStroke(dp(2), OrbitGlass.readableAccent(accent))
        }
        clipToPadding = true
    }
    val buttons = listOf(AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEUTRAL, AlertDialog.BUTTON_NEGATIVE).mapNotNull { role ->
        val button = getButton(role) ?: return@mapNotNull null
        val action = TvDialogAction(role)
        val control = material.fallbackSurface(host, GlassRole.CONTROL, accent).apply {
            cornerRadius = dp(12).toFloat()
        }
        button.isAllCaps = false
        button.textSize = orbitTvTextSize(14)
        button.backgroundTintList = null
        button.background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed, android.R.attr.state_enabled),
                host.tvPressedAction(12, action.primary))
            if (action.primary) addState(intArrayOf(android.R.attr.state_enabled),
                TvGlassSurfaces.activePill(host, 12, material, accent))
            addState(intArrayOf(), control)
        }
        button.setTextColor(ColorStateList(
            arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
            intArrayOf(OrbitStyle.muted, action.ink),
        ))
        button.showOrbitTvFocus(12)
        button
    }
    // Button order varies by vendor, layout direction and whether the bar has stacked.
    buttons.forEach { button ->
        button.setOnKeyListener { _, key, event ->
            if (event.action != KeyEvent.ACTION_DOWN ||
                (key != KeyEvent.KEYCODE_DPAD_LEFT && key != KeyEvent.KEYCODE_DPAD_RIGHT)) {
                return@setOnKeyListener false
            }
            val row = buttons.filter {
                it.parent === button.parent && it.isShown && it.isEnabled &&
                    it.bottom > button.top && it.top < button.bottom
            }.sortedBy { it.left }
            moveTvDialogFocus(row.indexOf(button), row.size, key == KeyEvent.KEYCODE_DPAD_RIGHT) {
                row[it].requestFocus()
            }
        }
    }
    val opener = host.currentFocus
    content.doOnPreDraw {
        val focused = content.findFocus()
        if (focused == null || focused is ScrollView) content.requestFirstTvControl()
    }
    // Leave Back to AlertDialog, including its cancel and dismiss listeners.
    window.decorView.doOnDetach {
        val root = host.window.decorView
        root.post {
            if (!root.isAttachedToWindow || host.isFinishing || host.isDestroyed) return@post
            // A replacement dialog may already own focus when this callback runs.
            val current = host.currentFocus
            if (!shouldRestoreTvFocus(root.hasWindowFocus(), current != null && current.isShown && current.isEnabled))
                return@post
            if (opener != null && opener.isAttachedToWindow && opener.isShown && opener.isEnabled &&
                opener.requestFocus()) return@post
            root.requestFirstTvControl()
        }
    }
}

private fun View.requestFirstTvControl() {
    for (control in getFocusables(View.FOCUS_DOWN)) {
        if (!control.isShown || !control.isEnabled) continue
        if (control is ViewGroup && !control.isClickable && control !is ListView) continue
        if (control.requestFocus()) return
    }
}

internal class TvDialogAction(role: Int) {
    val primary = role == AlertDialog.BUTTON_POSITIVE
    val ink = if (primary) TvPillColors.ink else OrbitStyle.text
}

internal fun shouldRestoreTvFocus(hostWindowFocused: Boolean, hasValidFocus: Boolean) =
    hostWindowFocused && !hasValidFocus

internal inline fun moveTvDialogFocus(index: Int, count: Int, right: Boolean, focus: (Int) -> Unit): Boolean {
    if (index !in 0 until count) return false
    val next = tvDialogNeighbor(index, count, right)
    if (next >= 0) focus(next)
    return true // Consume horizontal keys even at an edge or if the neighbor refuses focus.
}

internal fun tvDialogNeighbor(index: Int, count: Int, right: Boolean): Int {
    if (index !in 0 until count) return -1
    val next = index + if (right) 1 else -1
    return if (next in 0 until count) next else -1
}

internal fun View.styleTvDialogControl(host: MainActivity) {
    fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
    val role = if (this is EditText) GlassRole.INPUT else GlassRole.CONTROL
    backgroundTintList = null
    background = host.orbitGlassMaterial.fallbackSurface(host, role, host.orbitDialogAccent, liveTint = false)
        .apply { cornerRadius = dp(12).toFloat() }
    minimumHeight = dp(52)
    setPaddingRelative(dp(14), dp(8), dp(14), dp(8))
    if (this is TextView) {
        textSize = orbitTvTextSize(16)
        setTextColor(OrbitStyle.text)
        setHintTextColor(OrbitStyle.muted)
    }
    isFocusable = true
    showOrbitTvFocus(12)
}

private fun AlertDialog.styleOrbitActions(view: View) {
    val buttons = listOfNotNull(getButton(AlertDialog.BUTTON_POSITIVE), getButton(AlertDialog.BUTTON_NEUTRAL))
    if (buttons.isEmpty()) return
    val host = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
        .firstOrNull { it is MainActivity || it is PlaybackActivity }
    val tint: (Int) -> Unit = { accent ->
        val color = OrbitGlass.readableAccent(accent)
        buttons.forEach { if (it.currentTextColor != color) it.setTextColor(color) }
    }
    when (host) {
        is MainActivity -> {
            tint(host.orbitDialogAccent)
            host.tintOrbitDialog(view, tint)
        }
        is PlaybackActivity -> tint(host.orbitControlAccent)
    }
}

internal fun AlertDialog.Builder.showOrbitDialog(): AlertDialog = create().showOrbitDialog()
