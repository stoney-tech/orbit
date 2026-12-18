package com.example.orbittv

// Keep ordered shelf inputs, not request identities, timestamps or cache revisions.
// The catalogue lists are replaced on delivery. Project mutable lookup maps into values.
internal data class TvHomeSnapshot(
    val featured: CatalogueItem? = null,
    val localHero: MediaEntry? = null,
    val localArtwork: CatalogueItem? = null,
    val movies: List<CatalogueItem> = emptyList(),
    val series: List<CatalogueItem> = emptyList(),
    val trending: List<CatalogueItem> = emptyList(),
    val categories: List<CatalogueGenre> = emptyList(),
    val personalized: Boolean = false,
    val ratings: List<Pair<CatalogueItem, Double>> = emptyList(),
    val netflix: List<Pair<NetflixRank, CatalogueItem?>> = emptyList(),
    val netflixSeriesTab: Boolean? = null,
    val continuing: List<ContinueCard> = emptyList(),
    // Null until the deferred Watchlist row has actually been built.
    val watchlist: List<CatalogueItem>? = null,
    val emptyMessage: String? = null,
    val browseTitles: Boolean = false,
) {
    data class ContinueCard(
        val entry: MediaEntry,
        val match: CatalogueItem?,
        val seconds: Long,
        val percent: Int?,
    )
}

internal fun needsTvHomeRender(rendered: TvHomeSnapshot?, current: TvHomeSnapshot) =
    rendered != current

internal fun homeChartRanks(chart: List<NetflixRank>, series: Boolean) =
    chart.filter { it.series == series }.ifEmpty { chart }

internal fun hasHomeChartTabs(chart: List<NetflixRank>) =
    chart.any(NetflixRank::series) && chart.any { !it.series }
