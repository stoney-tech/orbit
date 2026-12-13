package com.example.orbittv

import android.app.AlertDialog
import android.app.Dialog
import android.content.ContextWrapper
import android.view.View
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager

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
            .filterIsInstance<MainActivity>().firstOrNull()
        if (host != null) {
            val rim = host.orbitGlassMaterial.fallbackSurface(host, GlassRole.DIALOG, host.orbitDialogAccent)
            val inset = (18 * host.resources.displayMetrics.density).toInt()
            dialogWindow.setBackgroundDrawable(android.graphics.drawable.InsetDrawable(rim, inset))
        }
        styleOrbitActions(dialogWindow.decorView)
    }
    return this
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
