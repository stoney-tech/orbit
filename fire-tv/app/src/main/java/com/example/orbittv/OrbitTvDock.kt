package com.example.orbittv

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import kotlin.math.roundToInt

internal fun tvDockDestinations(mode: String) = if (mode == "music") listOf(
    Triple("Library", OrbitStyle.library, "library"),
    Triple("Search", OrbitStyle.search, "search"),
    Triple("Now Playing", OrbitStyle.play, "now-playing"),
) else listOf(
    Triple("Library", OrbitStyle.library, "home"),
    Triple("Search", OrbitStyle.search, "search"),
    Triple("Movies", OrbitStyle.film, "movies"),
    Triple("Series", OrbitStyle.film, "series"),
    Triple("Categories", OrbitStyle.library, "categories"),
    Triple("Watchlist", OrbitStyle.bookmark, "watchlist"),
    Triple("Media sources", SettingsGlass.connections, "plugin-library"),
)

/** Compact TV navigation. The activity owns selection and the dock-to-content focus paths. */
internal class OrbitTvDock(
    context: Context,
    sectionChoices: List<View>,
    destinations: List<View>,
    utility: View,
) : LinearLayout(context) {
    init {
        orientation = VERTICAL
        isFocusable = false
        setPadding(dp(8), dp(7), dp(8), dp(8))

        val controls = LinearLayout(context).apply {
            orientation = VERTICAL
            addControl(utility)
            addDivider()
            sectionChoices.forEach { addControl(it) }
            addDivider()
            destinations.forEach { addControl(it) }
        }
        addView(ScrollView(context).apply {
            isFocusable = false
            isVerticalScrollBarEnabled = false
            overScrollMode = OVER_SCROLL_NEVER
            addView(controls, FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    private fun LinearLayout.addControl(control: View) {
        control.minimumHeight = dp(44)
        addView(control, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    private fun LinearLayout.addDivider() {
        val divider = View(context).apply {
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            setBackgroundColor(0x24ffffff)
        }
        addView(divider, LayoutParams(LayoutParams.MATCH_PARENT, dp(1)).apply {
            marginStart = dp(7)
            marginEnd = dp(7)
            topMargin = dp(6)
            bottomMargin = dp(6)
        })
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
}
