package com.example.orbittv

/** A leaf can outlive its backing selection across recreation. Never reopen an empty leaf. */
internal fun tvStreamSearchOrigin(route: String, video: Boolean, catalogue: Boolean, collection: Boolean,
                                  ranked: Boolean, plugin: Boolean) = when (route) {
    "home", "watchlist", "history", "browse", "plugin-library" -> true
    "catalogue" -> catalogue
    "details" -> video
    "tv-collection" -> collection
    "netflix-title" -> ranked
    "plugin-title" -> plugin
    else -> false
}
