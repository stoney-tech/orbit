package com.example.orbittv

import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.core.view.doOnPreDraw

internal fun orbitTvTextSize(size: Int): Float = when {
    size <= 17 -> maxOf(14, size + 2)
    size < 28 -> size + 1
    else -> size
}.toFloat()

internal fun View.showOrbitTvFocus(radius: Int = 10) {
    defaultFocusHighlightEnabled = false
    foreground = TvGlassSurfaces.focusForeground(context, radius)
}

internal fun View.tvIsIn(ancestor: View): Boolean =
    this === ancestor || generateSequence(parent) { it.parent }.any { it === ancestor }

/** Finds the nearest logical target even when a horizontal rail clips it. */
internal fun View.tvLeftNeighbor(content: View): View? {
    if (!tvIsIn(content)) return null
    var child = this
    while (child !== content) {
        val group = child.parent as? ViewGroup ?: return null
        if (group is LinearLayout && group.orientation == LinearLayout.HORIZONTAL) {
            val index = group.indexOfChild(child)
            val rtl = group.layoutDirection == View.LAYOUT_DIRECTION_RTL
            val siblings = if (rtl) index + 1 until group.childCount else index - 1 downTo 0
            for (sibling in siblings) {
                val controls = group.getChildAt(sibling).tvControls()
                val neighbor = if (rtl) controls.firstOrNull() else controls.lastOrNull()
                if (neighbor != null) return neighbor
            }
        }
        child = group
    }
    return null
}

private fun View.tvControls(): List<View> = getFocusables(View.FOCUS_DOWN).filter {
    it.isShown && it.isEnabled && (it.isClickable || it !is ViewGroup)
}

/** Stores content focus separately from dock focus, including recycled track rows. */
internal class OrbitTvFocus {
    private data class Target(
        val label: String?, val occurrence: Int, val index: Int, val listPosition: Int?, val rowKey: String?,
    )

    private val routes = LinkedHashMap<String, Target>()

    fun remember(route: String?, root: View, focused: View? = root.findFocus()) {
        if (route == null) return
        capture(root, focused)?.let { target ->
            routes.remove(route)
            routes[route] = target
            if (routes.size > 32) routes.remove(routes.keys.first())
        }
    }

    fun restore(
        route: String, content: View, preferred: View?, list: ListView?,
        positionForKey: (String) -> Int? = { null },
    ): Boolean {
        val target = routes[route]
        if (list != null && target?.rowKey != null && list.visibleRow(target.listPosition)?.tag != target.rowKey) {
            val position = positionForKey(target.rowKey)
                ?: target.listPosition?.coerceIn(0, (list.count - 1).coerceAtLeast(0))
            if (position != null && list.visibleRow(position) == null && position < list.count) {
                val current = list.rootView.findFocus()
                list.setSelection(position)
                list.doOnPreDraw {
                    if (content.isAttachedToWindow && list.rootView.findFocus() === current) {
                        if (!restoreTarget(target.copy(listPosition = position), content, list)) {
                            focusFirst(content, preferred)
                        }
                    }
                }
                return true
            }
        }
        return restoreTarget(target, content, list) || focusFirst(content, preferred)
    }

    fun restoreAttached(route: String?, content: View, view: View?): Boolean {
        val target = routes[route] ?: return false
        if (view == null || !view.tvIsIn(content) || !view.isShown || !view.isEnabled ||
            view.focusLabel() != target.label) return false
        val rowKey = target.rowKey
        if (rowKey != null && generateSequence(view) { it.parent as? View }
                .takeWhile { it !== content }.none { it.tag == rowKey }) return false
        return view.requestFocus()
    }

    fun forget(route: String) {
        routes.remove(route)
    }

    fun update(area: ViewGroup, fallback: View? = null, change: () -> Unit) {
        val previous = area.findFocus()
        val target = capture(area)
        change()
        if (previous == null || target == null || previous.isAttachedToWindow) return
        if (restoreTarget(target, area, null)) return
        val immediateFocus = area.rootView.findFocus()
        area.doOnPreDraw {
            if (area.isShown && area.rootView.findFocus() === immediateFocus && !restoreTarget(target, area, null)) {
                focusFirst(area, fallback)
            }
        }
    }

    private fun focusFirst(area: View, preferred: View?): Boolean =
        preferred?.requestFocus() == true || area.tvControls().firstOrNull()?.requestFocus() == true

    private fun capture(area: View, selected: View? = area.findFocus()): Target? {
        if (selected == null || !selected.tvIsIn(area)) return null
        val list = generateSequence(selected.parent) { it.parent }.filterIsInstance<ListView>().firstOrNull()
        val position = list?.takeIf { it.tvIsIn(area) }?.getPositionForView(selected)?.takeIf { it >= 0 }
        val scope = position?.let { list?.visibleRow(it) } ?: area
        val candidates = scope.tvControls()
        val index = candidates.indexOf(selected)
        if (index < 0) return null
        val label = selected.focusLabel()
        return Target(label, candidates.take(index).count { it.focusLabel() == label }, index, position,
            if (scope !== area) scope.tag as? String else null)
    }

    private fun restoreTarget(target: Target?, area: View, list: ListView?): Boolean {
        if (target == null) return false
        val scope = if (target.listPosition != null && list != null) {
            if (target.rowKey != null) {
                (0 until list.childCount).asSequence().map(list::getChildAt)
                    .firstOrNull { it.tag == target.rowKey } ?: list.visibleRow(target.listPosition)
            } else list.visibleRow(target.listPosition)
        } else area
        val candidates = scope?.tvControls().orEmpty()
        val sameLabel = target.label?.let { label ->
            candidates.filter { it.focusLabel() == label }.getOrNull(target.occurrence)
        }
        val sameRow = if (scope !== area) candidates.getOrNull(target.index) else null
        return (sameLabel ?: sameRow)?.requestFocus() == true
    }

    private fun ListView.visibleRow(position: Int?): View? = position?.let { getChildAt(it - firstVisiblePosition) }

    private fun View.focusLabel(): String? = (tag as? String) ?: when (this) {
        is EditText -> hint?.toString()
        is TextView -> contentDescription?.toString() ?: text?.toString()
        else -> contentDescription?.toString()
    }?.takeIf { it.isNotBlank() }
}
