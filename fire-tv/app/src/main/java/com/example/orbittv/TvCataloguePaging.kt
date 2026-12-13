package com.example.orbittv

/** Loaded metadata belongs to one collection and is updated on the UI thread. */
internal class TvCataloguePaging {
    class Request internal constructor(val page: Int)

    private val loaded = ArrayList<CatalogueItem>()
    private val routes = HashSet<String>()
    private var active: Request? = null
    private var nextPage = 1
    private var emptyBatches = 0

    val titles: List<CatalogueItem> get() = loaded
    val isLoading: Boolean get() = active != null
    var hasMore = true
        private set
    var failure: String? = null
        private set

    fun begin(retry: Boolean = false): Request? {
        if (isLoading || !hasMore || (failure != null && !retry)) return null
        if (retry) emptyBatches = 0
        failure = null
        return Request(nextPage).also { active = it }
    }

    fun accept(request: Request, results: CatalogueBrowsePage): Boolean {
        if (active !== request) return false
        active = null
        val previousCount = loaded.size
        results.titles.forEach { item ->
            if (routes.add(item.route)) loaded.add(item)
        }
        hasMore = results.hasNext
        nextPage = request.page + 1
        emptyBatches = if (hasMore && loaded.size == previousCount) emptyBatches + 1 else 0
        // Ranking changes can repeat titles across pages. Pause an automatic scan that makes no progress.
        if (emptyBatches >= 2) failure = "The catalogue returned no new titles. Try again."
        return true
    }

    fun fail(request: Request, message: String): Boolean {
        if (active !== request) return false
        active = null
        failure = message
        return true
    }

    fun cancel() {
        active = null
    }
}
