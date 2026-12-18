package com.example.orbittv

import android.content.Context
import android.graphics.Rect
import android.view.FocusFinder
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import androidx.core.view.doOnLayout

/** Controls remain candidates beyond the panel's viewport, even before they are scrolled into view. */
internal class OrbitTvSettingsRegion(context: Context) : LinearLayout(context) {
    init {
        orientation = VERTICAL
        isFocusable = false
    }

    override fun addFocusables(views: ArrayList<View>, direction: Int, focusableMode: Int) {
        val start = views.size
        super.addFocusables(views, direction, focusableMode)
        for (index in views.lastIndex downTo start) {
            if (!views[index].settingsFocusable()) views.removeAt(index)
        }
    }
}

internal class OrbitTvSettingsScroll(context: Context) : ScrollView(context) {
    init {
        isFocusable = false
        isFillViewport = true
        clipToPadding = false
        setPadding(0, 0, 0, (OrbitTvLayout.settingsBottomDp * resources.displayMetrics.density + .5f).toInt())
    }

    override fun requestChildFocus(child: View, focused: View) {
        super.requestChildFocus(child, focused)
        val margin = (10 * resources.displayMetrics.density).toInt()
        doOnLayout {
            if (!focused.isFocused) return@doOnLayout
            val bounds = Rect(0, -margin, focused.width, focused.height + margin)
            focused.requestRectangleOnScreen(bounds, true)
            if (child.getFocusables(FOCUS_DOWN).lastOrNull() === focused) {
                focused.getDrawingRect(bounds)
                offsetDescendantRectToMyCoords(focused, bounds)
                val end = OrbitTvLayout.settingsEndScroll(child.bottom, height, paddingBottom, bounds.top, margin)
                if (end > scrollY) scrollTo(0, end)
            }
        }
    }
}

/** Settings has its own two focus regions. Only Left and Right cross their boundary. */
internal class OrbitTvSettingsFocus {
    private val history = OrbitTvFocus()
    private val lastPanelIndices = mutableMapOf<String, Int>()
    private var route: String? = null
    private var sidebar: ViewGroup? = null
    private var panel: ViewGroup? = null
    private var selectedCategory: View? = null

    fun bind(route: String, sidebar: ViewGroup, panel: ViewGroup, selectedCategory: View) {
        this.route = route
        this.sidebar = sidebar
        this.panel = panel
        this.selectedCategory = selectedCategory
    }

    fun remember(): Boolean {
        val key = route ?: return false
        val content = panel ?: return false
        val selected = content.findFocus() ?: return false
        val index = content.getFocusables(View.FOCUS_DOWN).indexOf(selected)
        if (index < 0) return false
        lastPanelIndices[key] = index
        history.remember(key, content, selected)
        return true
    }

    fun clear() {
        route = null
        sidebar = null
        panel = null
        selectedCategory = null
    }

    fun restorePanel(): Boolean {
        val key = route ?: return false
        val content = panel ?: return false
        val controls = content.getFocusables(View.FOCUS_DOWN)
        if (controls.isEmpty()) return false
        val nearest = lastPanelIndices[key]?.let { controls[it.coerceAtMost(controls.lastIndex)] }
        return history.restore(key, content, nearest, null)
    }

    fun move(focused: View, event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN) return false
        val rail = sidebar ?: return false
        val content = panel ?: return false
        val region = when {
            focused.tvIsIn(content) -> content
            focused.tvIsIn(rail) -> rail
            else -> return false
        }
        val direction = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> View.FOCUS_UP
            KeyEvent.KEYCODE_DPAD_DOWN -> View.FOCUS_DOWN
            KeyEvent.KEYCODE_DPAD_LEFT -> View.FOCUS_LEFT
            KeyEvent.KEYCODE_DPAD_RIGHT -> View.FOCUS_RIGHT
            else -> return false
        }
        val horizontal = direction == View.FOCUS_LEFT || direction == View.FOCUS_RIGHT
        if (horizontal) {
            if (region === rail) {
                if (direction == View.FOCUS_RIGHT && event.repeatCount == 0) restorePanel()
                return true
            }
            if (focused is EditText || focused is SeekBar) {
                focused.dispatchKeyEvent(event)
                return true
            }
        }
        val next = FocusFinder.getInstance().findNextFocus(region, focused, direction)
        if (next != null && next.tvIsIn(region) && next.settingsFocusable() &&
            (!horizontal || sameRow(region, focused, next))) {
            next.requestFocus()
        } else if (region === content && direction == View.FOCUS_LEFT && event.repeatCount == 0) {
            remember()
            selectedCategory?.requestFocus()
        }
        return true
    }

    private fun sameRow(region: ViewGroup, focused: View, target: View): Boolean {
        val origin = Rect()
        val adjacent = Rect()
        focused.getDrawingRect(origin)
        target.getDrawingRect(adjacent)
        region.offsetDescendantRectToMyCoords(focused, origin)
        region.offsetDescendantRectToMyCoords(target, adjacent)
        return origin.bottom > adjacent.top && adjacent.bottom > origin.top
    }
}

private fun View.settingsFocusable() = isShown && isEnabled && isFocusable && (isClickable || this !is ViewGroup)
