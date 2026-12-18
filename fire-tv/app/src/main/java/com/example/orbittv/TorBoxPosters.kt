package com.example.orbittv

import android.content.Context
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executor

/** One page. Requests start on visibility, and even a miss is shared across the pack. */
internal class TorBoxPosters(
    private val executor: Executor,
    private val lookup: (RequestScope, TorBoxPresentation) -> CatalogueItem?,
) {
    private val scope = RequestScope()
    private val requests = mutableMapOf<TorBoxArtKey, CompletableFuture<CatalogueItem?>>()

    fun cancel() = scope.cancel()

    // Only the UI thread accesses the requests map. Disk and provider work run on the executor.
    fun request(item: TorBoxPresentation, ready: (CatalogueItem) -> Unit) {
        val key = item.key ?: return
        requests.getOrPut(key) {
            CompletableFuture.supplyAsync({
                scope.check()
                lookup(scope, item)
            }, executor)
        }.thenAccept { poster ->
            scope.check()
            if (poster != null) ready(poster)
        }
    }

    companion object {
        fun page(context: Context, executor: Executor, cache: StreamHomeCache, recent: List<CatalogueItem>,
                 online: Boolean): TorBoxPosters {
            val cached by lazy {
                recent + listOf("torbox-posters", "featured", "movies", "series", "saved-titles").flatMap { cache.titles(it) }
            }
            return TorBoxPosters(executor) { scope, row ->
                val key = checkNotNull(row.key)
                val existing = key.cachedPoster(cached)
                    ?: key.cachedPoster(cache.titles("video-art-${mediaKey(row.file.ref.toString())}"))
                if (existing != null || !online) return@TorBoxPosters existing
                scope.check()
                val provider = DirectProviders(context, scope)
                if (!provider.configured(Provider.TMDB)) return@TorBoxPosters null
                val poster = provider.artworkForVideo(checkNotNull(row.artwork))
                    ?.takeUnless { it.poster.isNullOrBlank() } ?: return@TorBoxPosters null
                scope.check()
                // Bound the persisted catalogue. No account identifiers or release strings as keys.
                synchronized(cache) {
                    val saved = cache.titles("torbox-posters")
                    cache.save("torbox-posters", (listOf(poster) + saved).distinctBy { it.route }.take(96))
                }
                poster
            }
        }
    }
}
