package com.example.orbittv

import java.util.concurrent.CancellationException

internal data class CatalogueTitleSearchResult(
    val query: CatalogueSpelling.Query,
    val titles: List<CatalogueItem>,
    val ranked: List<CatalogueSpelling.Match<CatalogueItem>>,
    val observed: List<CatalogueItem>,
    val imdb: ImdbTitle?,
    val warnings: List<String>,
)

/** Run catalogue metadata lookups on the caller's existing cancellable worker. */
internal fun catalogueTitleSearch(
    original: String,
    cached: List<CatalogueItem>,
    fetch: ((String) -> List<CatalogueItem>)? = null,
    lookupImdb: ((String) -> ImdbTitle?)? = null,
    kindForRetry: Boolean? = null,
    describe: (Exception) -> String = { "Android could not finish the request. Try again." },
): CatalogueTitleSearchResult {
    val query = CatalogueSpelling.parse(original)
    val warnings = mutableListOf<String>()
    fun <T> attempt(work: () -> T): T? = try {
        work()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        warnings.add(describe(failure))
        null
    }
    val valid = query.providerTerm.length in 2..160
    val primary = if (valid && fetch != null) attempt { fetch(query.providerTerm) } else null
    val imdb = if (valid && query.exactIdentifier && lookupImdb != null)
        attempt { lookupImdb(query.providerTerm) } else null

    fun rank(items: List<CatalogueItem>) = CatalogueSpelling.rank(query, items.map { item ->
        CatalogueSpelling.Candidate(
            item.route, item.title, item.year, item.series, item, listOfNotNull(item.originalTitle),
        )
    })

    val direct = primary.orEmpty()
    var ranked = rank((direct + cached).distinctBy(CatalogueItem::route))
    val credible = ranked.any { kindForRetry == null || kindForRetry == it.value.series }
    val variant = if (primary != null && !credible) CatalogueSpelling.retryTerm(query) else null
    val alternate = if (variant != null && fetch != null) attempt { fetch(variant) }.orEmpty() else emptyList()
    if (alternate.isNotEmpty()) ranked = rank((direct + alternate + cached).distinctBy(CatalogueItem::route))

    val exact = ranked.filter { it.exact }.map { it.value }
    val recognised = ranked.mapTo(mutableSetOf()) { it.value.route }
    val filteredDirect = direct.filter { item ->
        (query.season == null || item.series) &&
            (query.year == null || item.year == query.year || item.route in recognised)
    }
    // Keep ordinary primary results. A retry can contribute only a verified exact or near record.
    val titles = (exact + filteredDirect).distinctBy(CatalogueItem::route)
    return CatalogueTitleSearchResult(query, titles, ranked, (direct + alternate)
        .distinctBy(CatalogueItem::route), imdb, warnings.distinct())
}
