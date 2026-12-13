package com.example.orbittv

import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout

internal fun catalogueSuggestionRows(
    glass: SettingsGlass,
    items: List<CatalogueItem>,
    episodeLabel: String?,
    thumbnail: (CatalogueItem) -> ImageView?,
    select: (CatalogueItem) -> Unit,
): View = glass.column().apply {
    tag = "catalogue-suggestions"
    val suggestions = items.take(3)
    if (suggestions.isEmpty()) {
        visibility = View.GONE
        return@apply
    }
    background = glass.surface(radius = 15)
    val inset = glass.dp(4)
    setPadding(inset, inset, inset, inset)
    val single = suggestions.size == 1
    if (!single) addView(glass.label("Suggested titles", 16, true).apply {
        isAccessibilityHeading = true
        setPadding(glass.dp(10), glass.dp(5), glass.dp(10), glass.dp(2))
    })
    suggestions.forEachIndexed { index, item ->
        if (index > 0) addView(glass.divider())
        val title = when {
            !single -> item.title
            item.title.endsWith('?') -> "Did you mean ${item.title}"
            else -> "Did you mean ${item.title}?"
        }
        val details = listOfNotNull(
            item.year?.takeIf { it > 0 }?.toString(),
            if (item.series) "Series" else "Movie",
            episodeLabel?.takeIf { item.series && it.isNotBlank() },
        )
        val accessLabel = if (single) "$title ${details.joinToString(", ")}"
            else "$title. ${details.joinToString(", ")}"
        val row = glass.command(title, subtitle = details.joinToString(" · "),
            trailing = SettingsGlass.chevron, accessLabel = accessLabel) { select(item) }.apply {
            tag = "catalogue-suggestion:${item.route}"
        }
        if (!item.poster.isNullOrBlank() || !item.backdrop.isNullOrBlank()) {
            thumbnail(item)?.let { image ->
                image.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                image.isFocusable = false
                row.addView(image, 0, LinearLayout.LayoutParams(glass.dp(40), glass.dp(40)).apply {
                    marginEnd = glass.dp(10)
                })
            }
        }
        addView(row, LinearLayout.LayoutParams(-1, -2))
    }
}
