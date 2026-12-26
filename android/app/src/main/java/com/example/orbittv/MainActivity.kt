package com.example.orbittv

import org.json.JSONObject

import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.view.WindowManager
import java.util.concurrent.Future
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import android.content.ServiceConnection
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Bundle
import android.os.IBinder
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.HorizontalScrollView
import android.widget.ProgressBar
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.BaseAdapter
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import java.util.concurrent.Executors

/** The common touch, keyboard and TV entry point. Video playback remains in PlaybackActivity. */
class MainActivity : Activity() {
    private lateinit var library: OrbitLibrary
    private lateinit var mediaArtwork: OrbitArtwork
    private var catalogueReturn = "search"
    private val catalogueTrail = ArrayDeque<Pair<CatalogueItem, Int?>>()
    private var discoverySeries = false
    private var discoveryGenre: CatalogueGenre? = null
    private var discovery: List<CatalogueItem>? = null
    private var discoveryError = ""
    private var discoveryLoading = false
    private var homeTitles = emptyList<CatalogueItem>()
    private var homeSeries = emptyList<CatalogueItem>()
    private var homeFeatured = emptyList<CatalogueItem>()
    private var featuredIndex = 0
    private val streamCache by lazy { StreamHomeCache(this) }
    private var homeCacheLoaded = false
    private var homeCatalogueScope: RequestScope? = null
    private var homeCatalogueRefreshAfter = 0L
    private var homeCatalogueError = ""
    private var homeCategoryScope: RequestScope? = null
    private var homeCategorySnapshot: List<VideoIdentity>? = null
    private var streamAvailability: StreamAvailability? = null
    private var streamAvailabilityLoading = false
    private var streamSettingsRevision = 0
    private val refreshStreamDashboard = Runnable { if (mode == "stream" && page == "home") render() }
    private val loadStreamDashboard = Runnable { loadVisibleStreamDashboard() }
    private var homeCategories = emptyList<CatalogueGenre>()
    private var homeCategoriesPersonalized = false
    private var homeImdbRatings = emptyMap<CatalogueItem, Double>()
    private val videoCatalogueArt = mutableMapOf<String, CatalogueItem>()
    private var videoArtworkScope: RequestScope? = null
    private var videoArtworkProbe: Pair<List<String>, Boolean>? = null
    private var netflixChartScope: RequestScope? = null
    private var netflixChartNextAttempt = 0L
    private val netflixChartStore by lazy { NetflixChart(this, RequestScope()) }
    private var netflixRanks: List<NetflixRank>? = null
    private var netflixChartSeries = false
    private var netflixMetadataScope: RequestScope? = null
    private val netflixMatches = mutableMapOf<NetflixRank, List<CatalogueItem>>()
    private var netflixMetadataKey: String? = null
    private var rankedTitle: NetflixRank? = null
    private var rankedError = ""
    private var rankedLoading = false
    private var catalogueInitialSeason: Int? = null
    private var catalogueRequestedEpisode: Int? = null
    private var layout: OrbitInterface? = null
    private val drivePrefs by lazy { DrivePreferences(settings) }
    private val drivingLayout get() = layout == OrbitInterface.DRIVE
    private var driveEntertainment = false
    private var driveWarning: AlertDialog? = null
    private var visualizerFullscreen = false
    private val visualPrefs by lazy { VisualPreferences(settings) }
    private var fullscreenRefresh: (() -> Unit)? = null
    private var musicMuteRestore = 1f
    private var musicPlayerRefresh: (() -> Unit)? = null
    private val musicSidebarWidth = 188
    private var driveAppearance: Boolean? = null
    private var driveConnectionLabel: TextView? = null
    private var driveRecentSource: List<MediaEntry>? = null
    private var driveRecentTrack: String? = null
    private var driveRecentUntil = 0L
    private var driveRecentTracks = emptyList<MediaEntry>()
    private var mode = "music"
    private var page = "library"
    private val sectionPages = mutableMapOf<String, String>()
    private val auxiliaryPages = setOf("setup", "settings", "connections", "youtube", "music-sync", "torbox", "visualizer")
    private val restorablePages = setOf("home", "drive-home", "library", "recent", "favorites",
        "albums", "artists", "group", "playlists", "playlist", "search", "watchlist", "history", "downloads",
        "drive-downloads", "now-playing", "queue")
    private var pendingLastPage: String? = null
    private val storeLastPage = Runnable {
        val route = pendingLastPage ?: return@Runnable
        pendingLastPage = null
        if (settings.getString("last", null) != route) settings.edit().putString("last", route).apply()
    }
    private var selectedVideo: MediaEntry? = null
    private var selectedVideoIsSeries = false
    private class SavedSeries(val entryId: String, val identity: VideoIdentity) {
        var item: CatalogueItem? = null
        var details: CatalogueDetails? = null
        var season: Int? = null
        var episodes = emptyList<CatalogueEpisode>()
        val cache = linkedMapOf<Int, List<CatalogueEpisode>>()
        var error = ""
        var seasonError = ""
        var loadingEpisodes = false
    }
    private var savedSeries: SavedSeries? = null
    private var restoredSavedSeriesSeason: Int? = null
    private var seriesMetadataScope: RequestScope? = null
    private var detailReturn = "home"
    private var selectedGroup = ""
    private var groupRoute = "albums"
    private var playlistId: String? = null
    private val scrollPositions = mutableMapOf<String, Int>()
    private var pendingScrollRestore: ScrollView? = null
    private data class TrackScroll(val position: Int, val offset: Int)
    private val trackScrollPositions = mutableMapOf<String, TrackScroll>()
    private var trackList: ListView? = null
    private var trackAdapter: TrackAdapter? = null
    private var visualizerReturn = "home"
    private var renderedRoute: String? = null
    private var nowPlayingReturn = "home"
    private var settingsSection = SettingsSection.GENERAL
    private val pluginCatalogue by lazy { OrbitPluginCatalog(applicationContext) }
    private val jellyfin by lazy { OrbitJellyfin(applicationContext) }
    private val pluginDiagnostics = mutableMapOf<String, String>()
    private var pluginSelection: PluginSelection? = null
    private var pluginTitle: Pair<JellyfinConnection, OrbitPluginItem>? = null
    private data class PluginSelection(val connection: JellyfinConnection?, val parent: String?, val title: String,
                                       val offset: Int = 0, val back: PluginSelection? = null)
    private val rowLimits = mutableMapOf<String, Int>()
    private var audio: OrbitAudioService? = null
    private var pickerMusic = true
    private val importer = Executors.newSingleThreadExecutor()
    private val musicSyncWorker = Executors.newFixedThreadPool(2)
    private val musicSync by lazy { MusicSync(applicationContext) }
    private val watching by lazy { WatchingSync.get(applicationContext) }
    private val watchingPages = setOf("home", "watchlist", "history", "details", "catalogue")
    private var continueRail: LinearLayout? = null
    private var shownContinue: List<Pair<String, Long>> = emptyList()
    private var shownWatchlist: List<WatchRecord> = emptyList()
    private var synchronizationStatus: TextView? = null
    private val watchingChanged: () -> Unit = {
        continueRail?.takeIf { it.isAttachedToWindow }?.let(::updateContinueRail)
        synchronizationStatus?.takeIf { it.isAttachedToWindow }?.text = watchingSummary()
        if (mode == "stream" && page == "watchlist" &&
            shownWatchlist != watching.visible().filter { it.identity.listEntry }) render()
    }
    private var musicWatch: RequestScope? = null
    private var musicRequest: RequestScope? = null
    private var musicSyncStatus: TextView? = null
    private val musicSyncChanges = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        when (key) {
            "checked", "registered" -> refreshSyncedMusic()
            "status" -> musicSyncStatus?.text = musicSync.status()
        }
    }
    private var importedItems = emptyList<MediaEntry>()
    private var partitionSource: List<MediaEntry>? = null
    private var musicItems = emptyList<MediaEntry>()
    private var videoItems = emptyList<MediaEntry>()
    private val sortedMusic = mutableMapOf<String, List<MediaEntry>>()
    private val providerExecutor = Executors.newFixedThreadPool(4)
    private var request: Future<*>? = null
    private var requestScope: RequestScope? = null
    private var requestVersion = 0L
    private var torGroup = TorBoxGroup.TORRENTS
    private var torPage = 0
    private var torLibrary: TorBoxPage? = null
    private var torLibraryError = ""
    private var catalogueSearchResult: CatalogueTitleSearchResult? = null
    private val recentCatalogue = LinkedHashMap<String, CatalogueItem>()
    private var catalogueSearchKind: Boolean? = null
    private var catalogueItem: CatalogueItem? = null
    private var catalogueDetails: CatalogueDetails? = null
    private var catalogueSeason: Int? = null
    private var catalogueEpisodes = emptyList<CatalogueEpisode>()
    private val catalogueSeasonCache = LinkedHashMap<Int, List<CatalogueEpisode>>()
    private var catalogueSeasonError = ""
    private var catalogueEpisodeRefresh: (() -> Unit)? = null
    private var catalogueError = ""
    private data class CataloguePlaybackOptions(
        val identity: VideoIdentity,
        val lookup: PlaybackLookupResult,
    )
    private var catalogueSources: CataloguePlaybackOptions? = null
    private var activeCatalogueSearch: Triple<String, Int?, Int?>? = null
    private var catalogueResultsView: LinearLayout? = null
    private var viewingLookupFeedback: LinearLayout? = null
    private var downloadLabels = emptyMap<String, TextView>()
    private var downloadStates = emptyMap<String, String>()
    private var pageScroll: ScrollView? = null
    private var directoryPreference: String? = null
    private lateinit var downloads: OrbitDownloads
    private var indexReady = false
    private val searchTerms = mutableMapOf<String, String>()
    private var onlineMusicTerm: String? = null
    private var onlineMusicResults = emptyList<OnlineSong>()
    private var onlineMusicTitle = ""
    private var renderedQueue: List<MediaEntry>? = null
    private var renderedQueueIndex: Int? = null
    private var seekingAudio = false
    private var audioClock: Runnable? = null
    private var compactControls: LinearLayout? = null
    private var transport: Button? = null
    private var timeline: SeekBar? = null
    private var elapsed: TextView? = null
    private lateinit var root: OrbitGlassScene
    private lateinit var foreground: FrameLayout
    private lateinit var motion: OrbitMotionView
    private val glassPrefs by lazy { GlassPreferences(settings) }
    private val reactiveAppearance by lazy { ReactiveAppearancePanel(settings, glassPrefs, ::applyReactiveLook) }
    private var glassPreview: OrbitGlassScene? = null
    private var floatingSearchBar: LinearLayout? = null
    private var updateCatalogueDockForIme: ((Boolean) -> Unit)? = null
    private var previousGlassMode: String? = null
    private var miniArtworkOrigin: android.graphics.Rect? = null
    private var glassAdvanced = false
    private val liveColors = mutableListOf<(Int) -> Unit>()
    private val dialogColors = mutableSetOf<(Int) -> Unit>()
    private var liveAccent = 0xff62dfbf.toInt()
    private lateinit var body: LinearLayout
    private val pendingVisible = LinkedHashMap<View, () -> Unit>()
    private val visibleBounds = android.graphics.Rect()
    private val mediumTypeface by lazy { Typeface.create("sans-serif-medium", Typeface.NORMAL) }
    private val settings get() = library.preferences
    private val accent get() = settings.getInt("accent", 0xff62dfbf.toInt())
    private val reducedMotion get() = settings.getBoolean("reduced-motion", false)
    internal val orbitDialogAccent get() = liveAccent
    internal val orbitGlassMaterial get() = if (::root.isInitialized) root.material else GlassMaterial()

    internal fun tintOrbitDialog(view: View, tint: (Int) -> Unit) {
        dialogColors.add(tint)
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(view: View) = Unit
            override fun onViewDetachedFromWindow(view: View) {
                dialogColors.remove(tint)
                view.removeOnAttachStateChangeListener(this)
            }
        })
    }

    private val audioChanged: () -> Unit = {
        if (page == "visualizer") {
            fullscreenRefresh?.invoke()
            motion.invalidate()
            if (!visualizerFullscreen) updateMiniPlayer()
        } else if (page == "drive-home" || page == "now-playing") {
            musicPlayerRefresh?.invoke()
        } else if (page == "queue") {
            if (audio?.queue !== renderedQueue || audio?.currentIndex != renderedQueueIndex) render()
        } else updateMiniPlayer()
    }
    private val audioConnection = object : ServiceConnection {
        override fun onServiceConnected(component: ComponentName, connection: IBinder) {
            audio = (connection as OrbitAudioService.Connection).playback
            audio?.observe(audioChanged)
            updateAudioAnalysis()
            audioChanged()
        }
        override fun onServiceDisconnected(component: ComponentName) {
            audio = null
            audioChanged()
        }
    }

    @Deprecated("Android dispatches document-picker results through this callback.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == 915) {
            val uri = data?.data?.takeIf { resultCode == RESULT_OK } ?: return
            requestProviders({ _, providers ->
                val label = OrbitLibrary.displayName(contentResolver, uri)
                val document = contentResolver.openInputStream(uri)
                    ?: throw ProviderFailure("Android could not open the selected catalogue.", problem = ProviderProblem.FILE)
                document.use { providers.localTorznab.importCatalogue(label, it) }
            }) { result ->
                result.onSuccess { catalogue ->
                    render()
                    localDiscoveryDialog("Imported ${catalogue.entries} release references.")
                }.onFailure { failure ->
                    AlertDialog.Builder(this).setMessage(failureMessage(failure)).setPositiveButton("OK", null).showOrbitDialog()
                }
            }
            return
        }
        if (requestCode == 914) {
            if (resultCode != RESULT_OK || data?.data == null) return
            val uri = data.data ?: return
            requestProviders({ _, provider ->
                val bytes = contentResolver.openInputStream(uri)?.use { it.readNBytes(131073) }
                    ?: throw ProviderFailure("Android could not read the cookie file.")
                val filtered = if (bytes.size <= 131072) youtubeCookieFile(bytes.toString(Charsets.UTF_8)) else null
                provider.credentials.saveYoutubeCookies(filtered
                    ?: throw ProviderFailure("Choose a Netscape cookies.txt file containing valid YouTube cookies."))
                settings.edit().remove("youtube-auth-last").apply()
            }) { result ->
                result.onFailure { AlertDialog.Builder(this).setMessage(failureMessage(it))
                    .setPositiveButton("OK", null).showOrbitDialog() }
                if (result.isSuccess) render()
            }
            return
        }
        if (requestCode == 913) {
            val name = directoryPreference
            directoryPreference = null
            val uri = data?.data
            if (name != null && resultCode == RESULT_OK && uri != null) {
                try {
                    contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or
                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    settings.edit().putString(name, uri.toString()).apply()
                    render()
                } catch (_: SecurityException) {
                    AlertDialog.Builder(this).setMessage("Android could not save access to that folder.")
                        .setPositiveButton("OK", null).showOrbitDialog()
                }
            }
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 1 || resultCode != RESULT_OK || data == null) return
        val clip = data.clipData
        val uris = if (clip != null) (0 until clip.itemCount).map { clip.getItemAt(it).uri }
            else listOfNotNull(data.data)
        if (uris.isEmpty()) return
        val music = pickerMusic
        val app = applicationContext
        importer.execute {
            val added = uris.mapNotNull { uri ->
                try {
                    app.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    val name = OrbitLibrary.displayName(app.contentResolver, uri)
                    if (!music) MediaEntry(uri.toString(), name, false) else {
                        val tags = runCatching {
                            MediaMetadataRetriever().use { metadata ->
                                metadata.setDataSource(app, uri)
                                listOf(MediaMetadataRetriever.METADATA_KEY_TITLE,
                                       MediaMetadataRetriever.METADATA_KEY_ARTIST,
                                       MediaMetadataRetriever.METADATA_KEY_ALBUM)
                                    .map { metadata.extractMetadata(it).orEmpty().trim() }
                            }
                        }.getOrElse { listOf("", "", "") }
                        MediaEntry(uri.toString(), tags[0].ifBlank { name }, true, tags[1], tags[2])
                    }
                } catch (_: SecurityException) {
                    null
                }
            }
            if (added.isNotEmpty()) library.add(added)
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                importedItems = library.entries()
                if (page != "setup") show(if (music) "library" else "home")
                else render()
                if (added.size < uris.size) {
                    android.widget.Toast.makeText(this, "Some files could not be added.", android.widget.Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.prepareOrbitFullscreen()
        library = OrbitLibrary(this)
        mediaArtwork = OrbitArtwork(applicationContext)
        downloads = OrbitDownloads(applicationContext)
        directoryPreference = savedInstanceState?.getString("download-directory-preference")
        selectedGroup = savedInstanceState?.getString("selectedGroup").orEmpty()
        groupRoute = savedInstanceState?.getString("groupRoute") ?: "albums"
        playlistId = savedInstanceState?.getString("playlistId")
        nowPlayingReturn = savedInstanceState?.getString("nowPlayingReturn") ?: "home"
        featuredIndex = savedInstanceState?.getInt("featuredIndex") ?: 0
        settingsSection = SettingsSection.entries.firstOrNull { it.name == savedInstanceState?.getString("settingsSection") }
            ?: SettingsSection.GENERAL
        savedInstanceState?.getBundle("scrollPositions")?.let { positions ->
            for (key in positions.keySet()) scrollPositions[key] = positions.getInt(key)
        }
        pickerMusic = savedInstanceState?.getBoolean("pickerMusic", true) ?: true
        resolveStartup()
        layout = drivePrefs.initialLayout(savedInstanceState?.getString("interfaceLayout"))
        applyInterfaceOrientation()
        mode = savedInstanceState?.getString("mode") ?: mode
        page = savedInstanceState?.getString("page") ?: page
        if (page == "drive-apps") page = "drive-home"
        visualizerReturn = savedInstanceState?.getString("visualizer-return") ?: "home"
        savedInstanceState?.getBundle("track-scroll")?.let { positions ->
            for (route in positions.keySet()) positions.getIntArray(route)?.takeIf { it.size == 2 }?.let {
                trackScrollPositions[route] = TrackScroll(it[0], it[1])
            }
        }
        savedInstanceState?.getBundle("sectionPages")?.let { pages ->
            for (section in listOf("music", "stream")) {
                pages.getString(section)?.takeIf { it in restorablePages }?.let { sectionPages[section] = it }
            }
        }
        detailReturn = savedInstanceState?.getString("detailReturn")?.takeUnless { it == "catalogue" } ?: "home"
        selectedVideoIsSeries = savedInstanceState?.getBoolean("selectedVideoIsSeries") == true
        restoredSavedSeriesSeason = savedInstanceState?.getInt("browsedSavedSeason", -1)?.takeIf { it >= 0 }
        if (page == "catalogue") page = "search"
        page = normalizeDestination(mode, page)
        visualizerFullscreen = page == "visualizer" && !drivingLayout
        if (drivingLayout && page != "setup" && (savedInstanceState == null || mode == "stream" || page == "visualizer")) {
            mode = "music"
            page = "drive-home"
        }
        applyInterfaceWindow()
        listOf("music", "stream").forEach { searchTerms[it] = savedInstanceState?.getString("search:$it").orEmpty() }
        catalogueSearchKind = when (savedInstanceState?.getString("catalogueKind")) {
            "series" -> true
            "movie" -> false
            else -> null
        }
        root = OrbitGlassScene(this)
        liveAccent = accent
        motion = OrbitMotionView(this).apply {
            restoreAnimation(savedInstanceState)
            onVisualActivity = ::setVisualizerAnalysis
            sampleXbox = { target, parked -> audio?.sampleXbox(target, parked) ?: target.silence() }
            dimensionSeed = {
                val entry = audio?.current
                DimensionMotion.artistSeed(entry?.artist.orEmpty(), entry?.album.orEmpty())
            }
            musicPlaying = { audio?.playing == true }
            onColor = { color ->
                liveAccent = color
                root.accent = color
                glassPreview?.accent = color
                liveColors.forEach { it(color) }
                dialogColors.forEach { it(color) }
                trackList?.let { list ->
                    for (index in 0 until list.childCount) (list.getChildAt(index) as? TrackRow)?.updateFavorite()
                }
            }
        }
        foreground = FrameLayout(this)
        root.underlay.addView(motion, FrameLayout.LayoutParams(-1, -1))
        root.underlay.addView(foreground, FrameLayout.LayoutParams(-1, -1))
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            val ime = WindowInsets.Type.ime()
            val keyboard = insets.getInsets(ime)
            updateCatalogueDockForIme?.invoke(insets.isVisible(ime))
            if (visualizerFullscreen) {
                view.setPadding(0, 0, 0, 0)
                foreground.setPadding(0, 0, 0, 0)
            } else view.setPadding(maxOf(bars.left, keyboard.left), bars.top,
                maxOf(bars.right, keyboard.right), maxOf(bars.bottom, keyboard.bottom))
            insets
        }
        setContentView(root)
        root.viewTreeObserver.addOnGlobalLayoutListener(::loadVisibleContent)
        root.viewTreeObserver.addOnScrollChangedListener(::loadVisibleContent)
        root.requestApplyInsets()
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
            if (root.dismissMenu()) return@registerOnBackInvokedCallback
            if (page == "settings" && settingsSection == SettingsSection.APPEARANCE && reactiveAppearance.cancel()) {
                return@registerOnBackInvokedCallback
            }
            if (visualizerFullscreen) {
                leaveVisualizer()
                return@registerOnBackInvokedCallback
            }
            when (page) {
                "drive-home" -> finish()
                "home" -> if (drivingLayout) returnToDriveMusic(true) else finish()
                "library" -> if (drivingLayout) returnToDriveMusic() else finish()
                "setup" -> {
                    if (settings.getBoolean("setup-done", false)) show("settings")
                    else finish()
                }
                "details" -> show(detailReturn)
                "torbox" -> show("home")
                "catalogue" -> backFromCatalogue()
                "netflix-title" -> show("home")
                "browse" -> show("home")
                "plugin-library" -> leavePluginLibrary()
                "plugin-title" -> show("plugin-library")
                "youtube", "connections" -> showSettings(SettingsSection.PROVIDERS)
                "downloads" -> showSettings(SettingsSection.STORAGE)
                "music-sync" -> showSettings(SettingsSection.LIBRARY)
                "settings" -> restoreSectionPage()
                "albums", "artists", "favorites", "playlists" -> show("library")
                "group" -> show(groupRoute)
                "playlist" -> show("playlists")
                "queue" -> show("now-playing")
                "now-playing" -> show(nowPlayingReturn)
                else -> show("home")
            }
        }
        rememberSectionPage()
        render()
        importer.execute {
            val entries = library.entries()
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                importedItems = entries
                indexReady = true
                savedInstanceState?.getString("selectedVideo")?.let { uri ->
                    selectedVideo = entries.find { it.uri == uri } ?: if (uri.startsWith("orbit-sync://")) {
                        syncedEntries(watching.visible()).find { it.uri == uri }
                    } else null
                }
                if (page == "details" && selectedVideo == null) page = landingPage(mode)
                when (page) {
                    // A late library scan can update local playback matches without replacing the title view.
                    "catalogue" -> catalogueEpisodeRefresh?.invoke()
                    "visualizer", "now-playing", "queue" -> audioChanged()
                    "torbox" -> if (torLibrary == null && request == null) browseTorBox() else render()
                    else -> {
                        if (page == "details") prepareSavedSeries()
                        render()
                    }
                }
            }
        }
        // Give the startup layout and initial library delivery priority over persisted job recovery.
        root.postDelayed({ if (!isDestroyed) importer.execute { downloads.reconcile() } }, 500)
        bindService(Intent(this, OrbitAudioService::class.java), audioConnection, BIND_AUTO_CREATE)
    }

    override fun onResume() {
        super.onResume()
        applyInterfaceWindow()
        motion.videoActive = false
        // Playback covers this view. Refresh only its action so focus and scroll stay put.
        if (page == "details" && ::body.isInitialized) {
            selectedVideo?.let { entry ->
                body.findViewWithTag<TextView>("play-title")?.let { button ->
                    val label = detailPlayLabel(entry, library.progress(entry))
                    if (button.contentDescription != label) button.setIconLabel(label, OrbitStyle.play, true)
                }
            }
        }
        motion.running = true
        musicSync.preferences.registerOnSharedPreferenceChangeListener(musicSyncChanges)
        watching.setForeground(true, watchingChanged)
        refreshSyncedMusic()
        startMusicWatch()
        updateAudioAnalysis()
        if (mode == "stream" && page == "home") root.postDelayed(loadStreamDashboard, 180)
        val clock = object : Runnable {
            override fun run() {
                updateMusicTimeline()
                if (page == "downloads") refreshDownloadProgress()
                fullscreenRefresh?.invoke()
                if (drivingLayout) {
                    driveConnectionLabel?.let { indicator ->
                        val label = driveConnection()
                        if (indicator.text.toString() != label) indicator.text = label
                    }
                    val day = DrivePreferences.day(drivePrefs.choice("appearance", "System appearance"),
                        resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK ==
                            android.content.res.Configuration.UI_MODE_NIGHT_YES, java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY))
                    if (day != driveAppearance) render()
                }
                root.postDelayed(this, 1000)
            }
        }
        audioClock = clock
        root.post(clock)
    }

    private fun updateMusicTimeline() {
        val player = audio ?: return
        val positionBar = timeline ?: return
        if (seekingAudio) return
        val position = player.position
        val duration = player.duration
        val maximum = maxOf(1, duration)
        if (positionBar.max != maximum) positionBar.max = maximum
        if (positionBar.progress != position) positionBar.progress = position
        elapsed?.let { label ->
            val time = formatTime(position) + " / " + formatTime(duration)
            if (label.text.toString() != time) label.text = time
        }
    }

    override fun onRestart() {
        super.onRestart()
        // Video playback and file pickers can change the index or Continue Watching while Orbit is covered.
        if (!indexReady || mode != "stream") return
        importer.execute {
            val entries = library.entries()
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                val changed = importedItems !== entries
                importedItems = entries
                if (mode == "stream" && request == null) {
                    if (page == "catalogue" || page == "details") catalogueEpisodeRefresh?.invoke()
                    else if (page == "home" || changed) render()
                }
            }
        }
    }

    override fun onPause() {
        audioClock?.let(root::removeCallbacks)
        audioClock = null
        root.removeCallbacks(loadStreamDashboard)
        root.removeCallbacks(refreshStreamDashboard)
        root.removeCallbacks(storeLastPage)
        storeLastPage.run()
        musicSync.preferences.unregisterOnSharedPreferenceChangeListener(musicSyncChanges)
        watching.setForeground(false, watchingChanged)
        musicWatch?.cancel()
        musicWatch = null
        motion.running = false
        audio?.enableAnalysis(false)
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyInterfaceWindow()
    }

    override fun onSaveInstanceState(state: Bundle) {
        state.putString("interfaceLayout", layout?.name ?: "")
        state.putString("visualizer-return", visualizerReturn)
        state.putString("mode", mode)
        state.putString("page", page)
        state.putBundle("sectionPages", Bundle().apply {
            sectionPages.forEach { (section, destination) -> putString(section, destination) }
        })
        motion.saveAnimation(state)
        state.putString("selectedVideo", selectedVideo?.uri)
        state.putBoolean("selectedVideoIsSeries", selectedVideoIsSeries)
        savedSeries?.takeIf { it.entryId == selectedVideo?.id }?.season?.let {
            state.putInt("browsedSavedSeason", it)
        }
        state.putString("download-directory-preference", directoryPreference)
        state.putString("detailReturn", detailReturn)
        state.putString("selectedGroup", selectedGroup)
        state.putString("groupRoute", groupRoute)
        state.putString("playlistId", playlistId)
        state.putString("nowPlayingReturn", nowPlayingReturn)
        state.putInt("featuredIndex", featuredIndex)
        state.putString("settingsSection", settingsSection.name)
        rememberScroll()
        state.putBundle("track-scroll", Bundle().apply {
            trackScrollPositions.forEach { (key, position) -> putIntArray(key, intArrayOf(position.position, position.offset)) }
        })
        state.putBundle("scrollPositions", Bundle().apply {
            scrollPositions.forEach { (key, value) -> putInt(key, value) }
        })
        state.putBoolean("pickerMusic", pickerMusic)
        searchTerms.forEach { (section, query) -> state.putString("search:$section", query) }
        catalogueSearchKind?.let { state.putString("catalogueKind", if (it) "series" else "movie") }
        super.onSaveInstanceState(state)
    }

    override fun onDestroy() {
        audio?.forget(audioChanged)
        unbindService(audioConnection)
        mediaArtwork.close()
        importer.shutdown()
        musicRequest?.cancel()
        musicSyncWorker.shutdownNow()
        homeCatalogueScope?.cancel()
        homeCategoryScope?.cancel()
        videoArtworkScope?.cancel()
        netflixChartScope?.cancel()
        netflixMetadataScope?.cancel()
        cancelSeriesMetadata()
        cancelProviderRequest()
        providerExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun resolveStartup() {
        val startup = settings.getString("startup", "music/library")
        val route = if (startup == "last") settings.getString("last", "music/library") else startup
        mode = route?.substringBefore('/')?.takeIf { it == "stream" } ?: "music"
        val destination = route?.substringAfter('/')?.let { normalizeDestination(mode, it) }
        val valid = if (mode == "stream") setOf("home", "watchlist", "search", "downloads") else
            setOf("library", "search", "favorites", "playlists")
        page = if (settings.getBoolean("setup-done", false)) destination.takeIf { it in valid } ?: landingPage(mode) else "setup"
    }

    private fun normalizeDestination(section: String, destination: String) =
        if (section == "music" && destination == "home" && !drivingLayout) "library" else destination

    private fun landingPage(section: String) = when {
        section == "stream" -> "home"
        drivingLayout -> "drive-home"
        else -> "library"
    }

    private fun sectionPage(section: String = mode) =
        sectionPages[section]?.let { normalizeDestination(section, it) } ?: landingPage(section)

    private fun rememberSectionPage() {
        if (page !in auxiliaryPages) sectionPages[mode] = page
    }

    private fun show(destination: String) {
        val next = normalizeDestination(mode, destination)
        if (drivingLayout && (next == "visualizer" || next in driveVideoPages ||
                (mode == "stream" && next in setOf("home", "search"))) &&
            !allowDriveEntertainment { show(next) }) return
        if (next == "visualizer" && !visualizerFullscreen) {
            visualizerReturn = page
            visualizerFullscreen = true
            applyInterfaceWindow()
        } else if (next != "visualizer" && visualizerFullscreen) {
            visualizerFullscreen = false
            applyInterfaceWindow()
        }
        cancelProviderRequest()
        cancelSeriesMetadata()
        if (next != "browse") discoveryLoading = false
        if (next != "netflix-title") rankedLoading = false
        page = next
        rememberSectionPage()
        if (next == "details") prepareSavedSeries()
        if (next in setOf("home", "library", "watchlist", "search", "favorites", "playlists", "downloads")) {
            pendingLastPage = "$mode/$page"
            root.removeCallbacks(storeLastPage)
            root.postDelayed(storeLastPage, 350)
        }
        render()
    }

    private fun restoreSectionPage() {
        val destination = sectionPage()
        if (destination == "browse" && discovery == null && discoveryError.isBlank()) {
            openDiscovery(discoverySeries, discoveryGenre)
            return
        }
        if (destination == "netflix-title" && rankedError.isBlank()) {
            rankedTitle?.takeIf { it !in netflixMatches }?.let { openRankedTitle(it); return }
        }
        show(destination)
        val item = catalogueItem
        if (page == "catalogue" && item != null) {
            val season = catalogueSeason
            when {
                catalogueDetails == null && catalogueError.isBlank() -> loadCatalogueDetails(item)
                catalogueEpisodeLoading && season != null -> loadCatalogueSeason(item, season)
            }
        }
    }

    private fun switch(section: String) {
        if (mode != section && !drivingLayout) previousGlassMode = mode
        if (page == "setup") {
            settings.edit().putString("startup", if (section == "stream") "stream/home" else "music/library").apply()
            mode = section
            render()
        } else if (mode != section) {
            if (section == "stream" && !allowDriveEntertainment { switch(section) }) return
            if (section == "music") driveEntertainment = false
            mode = section
            restoreSectionPage()
        }
    }

    private val driveVideoPages = setOf("details", "catalogue", "netflix-title", "browse", "watchlist", "history", "torbox",
        "plugin-library", "plugin-title")

    private fun allowDriveEntertainment(open: () -> Unit): Boolean {
        if (!drivingLayout || driveEntertainment) return true
        if (driveWarning?.isShowing == true) return false
        val ui = drivePalette()
        val card = ui.panel().apply {
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22), dp(18), dp(22), dp(14))
        }
        val warningIcon = ImageView(this).apply {
            setImageDrawable(OrbitIcon("M12,3L2,20H22ZM12,9v5m0,3v.1", dp(32), 0xffffa260.toInt()))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        card.addView(warningIcon, LinearLayout.LayoutParams(dp(36), dp(36)))
        card.addView(ui.label("Drive responsibly", 26, true).apply {
            gravity = Gravity.CENTER
            isAccessibilityHeading = true
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(7); bottomMargin = dp(9) })
        card.addView(ui.label(
            "Watching videos or immersive visualizers while driving is dangerous. These entertainment features are intended for passengers or use while safely parked. Always follow applicable traffic laws.",
            17
        ).apply { gravity = Gravity.CENTER; setLineSpacing(dp(3).toFloat(), 1.05f) })
        val dialog = AlertDialog.Builder(this).setView(ScrollView(this).apply { addView(card) })
            .setOnCancelListener { returnToDriveMusic() }.create()
        card.addView(ui.control("I understand", primary = true, pill = true) {
            dialog.dismiss()
            driveEntertainment = true
            open()
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(16) })
        card.addView(ui.label("Return to Music", 15, true, secondary = true).apply {
            gravity = Gravity.CENTER
            minHeight = dp(48)
            isFocusable = true
            setOnClickListener { dialog.dismiss(); returnToDriveMusic() }
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(3) })
        dialog.setOnDismissListener { driveWarning = null }
        driveWarning = dialog
        dialog.showOrbitDialog()
        dialog.window?.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
        dialog.window?.setLayout(dp((resources.configuration.screenWidthDp - 32).coerceAtMost(520)), -2)
        return false
    }

    private fun applyInterfaceWindow() {
        if (!drivingLayout || drivePrefs.flag("fullscreen") || visualizerFullscreen) window.hideOrbitSystemBars()
        else window.decorView.windowInsetsController?.show(WindowInsets.Type.systemBars())
        val brightness = if (drivingLayout) drivePrefs.number("brightness", 0) else 0
        val requested = if (brightness == 0) -1f else brightness.coerceIn(30, 100) / 100f
        val attributes = window.attributes
        if (attributes.screenBrightness != requested) {
            attributes.screenBrightness = requested
            window.attributes = attributes
        }
        if (::root.isInitialized) root.requestApplyInsets()
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        pageShell = null
        applyInterfaceWindow()
        render()
    }

    private fun chooseInterface(value: OrbitInterface) {
        if (!drivePrefs.saveLayout(value)) {
            android.widget.Toast.makeText(this, "Orbit could not save the interface selection.", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        if (value == layout) return
        layout = value
        visualizerFullscreen = false
        driveEntertainment = false
        applyInterfaceOrientation()
        applyInterfaceWindow()
        mode = "music"
        show(if (drivingLayout) "drive-home" else "home")
    }

    private fun applyInterfaceOrientation() {
        val orientation = if (layout == OrbitInterface.LANDSCAPE)
            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        else android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (requestedOrientation != orientation) requestedOrientation = orientation
    }

    private fun drivePalette() = DriveUi(this, drivePrefs, liveAccent) { liveColors.add(it) }

    private fun returnToDriveMusic(dashboard: Boolean = false) {
        driveEntertainment = false
        mode = "music"
        show(if (dashboard) "drive-home" else "home")
    }

    private fun openDriveStream(target: String, series: Boolean? = null) {
        if (!allowDriveEntertainment { openDriveStream(target, series) }) return
        mode = "stream"
        if (series == null) show(target) else openDiscovery(series)
    }

    private fun driveConnection(): String {
        val manager = getSystemService(ConnectivityManager::class.java)
        val active = manager.activeNetwork ?: return "○ Offline"
        val capabilities = manager.getNetworkCapabilities(active) ?: return "○ Offline"
        return when {
            capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "● Wi-Fi"
            capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "● Mobile"
            capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "● Ethernet"
            else -> "● Connected"
        }
    }

    private fun driveDock(ui: DriveUi) = ScrollView(this).apply {
        isFillViewport = true
        isVerticalScrollBarEnabled = shortDriveViewport()
        isScrollbarFadingEnabled = false
        addView(ui.dockPanel().apply {
            val short = resources.configuration.screenHeightDp < 410
            val markSize = dp(if (short) 20 else 25)
            addView(orbitBrandMark(this@MainActivity), LinearLayout.LayoutParams(markSize, markSize).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(4)
            })
            addView(android.widget.TextClock(this@MainActivity).apply {
                setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, if (short) 15f else 17f)
                setTextColor(OrbitStyle.text)
                gravity = Gravity.CENTER
                setFormat12Hour("h:mm")
                setFormat24Hour("HH:mm")
            }, LinearLayout.LayoutParams(-1, dp(if (short) 22 else 28)))
            val connection = ui.label(driveConnection(), 11, secondary = true).apply { gravity = Gravity.CENTER }
            driveConnectionLabel = connection
            addView(connection, LinearLayout.LayoutParams(-1, dp(if (short) 14 else 20)))
            val available = resources.configuration.screenHeightDp - 80
            val height = (available / 8).coerceIn(48, 58)
            fun item(label: String, icon: String, active: Boolean, go: () -> Unit) {
                addView(ui.control(label, icon, vertical = true, selected = active,
                    size = if (short) 48 else height, iconOnly = short, quiet = true, click = go),
                    LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(if (short) 1 else 3) })
            }
            item("Dashboard", OrbitStyle.home, page == "drive-home") { returnToDriveMusic(true) }
            item("Music", OrbitStyle.music, mode == "music" && page in setOf("home", "library", "albums", "artists", "playlists", "favorites", "drive-downloads")) { returnToDriveMusic() }
            item("Stream", OrbitStyle.film, mode == "stream" && page != "settings") { openDriveStream("home") }
            item("Library", OrbitStyle.library, page == "library") { mode = "music"; show("library") }
            item("Visualize", OrbitStyle.waves, page == "visualizer") { show("visualizer") }
            item("Settings", OrbitStyle.settings, page == "settings") { showSettings(SettingsSection.INTERFACE) }
            item("Exit Drive Mode", OrbitStyle.exit, false) { chooseInterface(drivePrefs.regularLayout ?: OrbitInterface.AUTOMATIC) }
        })
    }

    private fun shortDriveViewport(): Boolean = resources.configuration.let {
        it.screenHeightDp < 380 && it.screenWidthDp > it.screenHeightDp
    }

    private fun driveTitle(ui: DriveUi, title: String) {
        val short = shortDriveViewport()
        body.addView(ui.label(title, if (short) 22 else 30, true).apply { isAccessibilityHeading = true },
            LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(if (short) 5 else 12) })
    }

    private fun driveDashboard() {
        val ui = drivePalette()
        val panels = drivePrefs.panels().filter(drivePrefs::panelVisible)
        if (!shortDriveViewport() || panels.firstOrNull() != DrivePanel.PLAYER) driveTitle(ui, "Orbit Drive")
        for (panel in panels) {
            val view = ui.panel(featured = panel == DrivePanel.PLAYER)
            view.addView(ui.label(panel.title, 20, true).apply { isAccessibilityHeading = true })
            when (panel) {
                DrivePanel.PLAYER -> musicPlayer(ui, view, compact = true)
                DrivePanel.RECENT -> driveRecent(ui, view, rail = true)
                DrivePanel.PLAYLISTS -> drivePlaylists(ui, view)
            }
            body.addView(view, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
        }
        if (drivePrefs.flag("orb")) {
            val view = View(this)
            motion.orbSlot = view
            body.addView(view, LinearLayout.LayoutParams(-1, dp(135)))
        }
        if (panels.isEmpty()) body.addView(ui.control("Customize dashboard", OrbitStyle.settings) {
            showSettings(SettingsSection.INTERFACE)
        })
    }

    private fun drivePlaylists(ui: DriveUi, parent: LinearLayout) {
        val playlists = library.playlists()
        if (playlists.isEmpty()) {
            parent.addView(ui.control("Open playlists", OrbitStyle.playlist, quiet = true) { show("playlists") })
            return
        }
        val tracks = musicEntries().associateBy(MediaEntry::id)
        val rail = ui.row()
        for (playlist in playlists.take(12)) {
            val artwork = playlist.tracks.firstNotNullOfOrNull(tracks::get)?.let(::artwork)
                ?: artworkView(OrbitStyle.playlist)
            val card = ui.column().apply {
                addView(artwork, LinearLayout.LayoutParams(-1, dp(96)))
                addView(ui.label(playlist.name, 15, true).apply { maxLines = 2 })
                val count = playlist.tracks.size
                addView(ui.label("$count ${if (count == 1) "track" else "tracks"}", 13, secondary = true))
                configureClickable(this, { playlistId = playlist.id; show("playlist") })
            }
            rail.addView(card, LinearLayout.LayoutParams(dp(96), -2).apply { marginEnd = dp(12) })
        }
        parent.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(rail)
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) })
    }

    private fun driveRecent(ui: DriveUi, parent: LinearLayout, rail: Boolean = false) {
        val now = android.os.SystemClock.uptimeMillis()
        val playing = audio?.current?.id
        if (driveRecentSource !== importedItems || driveRecentTrack != playing || now >= driveRecentUntil) {
            driveRecentTracks = library.recentlyPlayed(musicEntries()).take(8)
            driveRecentSource = importedItems
            driveRecentTrack = playing
            driveRecentUntil = now + 8_000
        }
        val recent = driveRecentTracks.take(if (rail) 8 else 3)
        if (rail && recent.isNotEmpty()) {
            val saved = body
            body = parent
            val available = resources.configuration.screenWidthDp - ui.dockWidth - 50
            val width = (available / 4 - 9).coerceIn(86, 144)
            try { mediaStrip(recent, true, rail = "drive-recent", tileWidth = width) { index -> playSongs(recent, index) } }
            finally { body = saved }
        } else if (recent.isEmpty()) {
            parent.addView(ui.label("Your recent music will appear here.", 15, secondary = true).apply {
                setPadding(0, dp(9), 0, dp(8))
            })
        } else {
            recent.forEachIndexed { index, entry ->
                parent.addView(mediaRow(entry.title, entry.artist, artwork(entry)) { playSongs(recent, index) },
                    LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(5) })
            }
        }
        if (rail) return
        val albums = recent.filter { it.album.isNotBlank() }.distinctBy { groupKey(it, "albums") }.take(if (rail) 4 else 1)
        for (entry in albums) parent.addView(mediaRow(entry.album, "Recent album · ${entry.artist}", artwork(entry)) {
            selectedGroup = groupKey(entry, "albums")
            groupRoute = "albums"
            show("group")
        })
        val recentIds = recent.mapTo(hashSetOf(), MediaEntry::id)
        library.playlists().filter { playlist -> playlist.tracks.any { it in recentIds } }.take(if (rail) 4 else 1).forEach { playlist ->
            val cover = recent.firstOrNull { it.id in playlist.tracks }?.let(::artwork) ?: artworkView(OrbitStyle.playlist)
            parent.addView(mediaRow(playlist.name, "Playlist with recent tracks", cover) {
                playlistId = playlist.id
                show("playlist")
            })
        }
    }

    private fun driveMusicPage(tile: DriveTile) {
        driveEntertainment = false
        mode = "music"
        show(if (tile == DriveTile.SONGS) "library" else tile.name.lowercase(java.util.Locale.ROOT))
    }

    private fun driveMusic() {
        val ui = drivePalette()
        driveTitle(ui, "Music")
        val songs = musicEntries()
        val tiles = if (drivePrefs.flag("simple")) listOf(DriveTile.SONGS, DriveTile.FAVORITES, DriveTile.PLAYLISTS)
            else listOf(DriveTile.SONGS, DriveTile.ALBUMS, DriveTile.ARTISTS, DriveTile.PLAYLISTS, DriveTile.FAVORITES)
        val actions = listOf(
            Triple("Shuffle Play", OrbitStyle.shuffle, { if (songs.isEmpty()) show("library") else playSongs(songs.shuffled()) }),
            Triple("Search", OrbitStyle.search, { show("search") }),
            Triple("Now Playing", OrbitStyle.play, { nowPlayingReturn = "home"; show("now-playing") }),
        ) + tiles.map { tile -> Triple(tile.title, tile.icon, { driveMusicPage(tile) }) } +
            Triple("Downloaded music", SettingsGlass.download, { show("drive-downloads") })
        val columns = ((resources.configuration.screenWidthDp - ui.dockWidth) / 165).coerceIn(2, 4)
        actions.chunked(columns).forEach { group ->
            body.addView(ui.row().apply {
                group.forEach { (title, vector, go) -> addView(ui.control(title, vector, primary = title == "Shuffle Play", click = go), weighted()) }
            })
        }
        sectionHeading("Recently played") { show("recent") }
        driveRecent(ui, body, rail = true)
    }

    private fun driveDownloadedMusic() {
        val ui = drivePalette()
        driveTitle(ui, "Downloaded music")
        val saved = downloads.all().filter { item -> item.status == "complete" && YoutubeDownloadRef.parse(item.source)?.music == true }
        val uris = saved.mapNotNull { item ->
            item.document.takeIf(String::isNotBlank) ?: OrbitMediaProvider.saved(this, item.key)
        }.toSet()
        val entries = musicEntries().filter { entry ->
            entry.uri in uris || Uri.parse(entry.uri).let { uri ->
                uri.authority == packageName + ".media" && uri.pathSegments.firstOrNull() == "music-sync"
            }
        }
        if (entries.isEmpty()) body.addView(ui.label("No Orbit music downloads yet.", 16, secondary = true))
        else mediaRows(body, entries)
        body.addView(ui.control("All downloads", SettingsGlass.download) { show("downloads") })
    }

    private fun driveNowPlaying() {
        val ui = drivePalette()
        val panel = ui.panel(featured = true)
        if (shortDriveViewport()) panel.addView(ui.label("Now Playing", 20, true).apply { isAccessibilityHeading = true })
        else driveTitle(ui, "Now Playing")
        body.addView(panel)
        musicPlayer(ui, panel, compact = false)
    }

    private fun musicPlayer(ui: DriveUi, parent: LinearLayout, compact: Boolean) {
        val picture = FrameLayout(this)
        if (compact) {
            picture.contentDescription = "Now Playing"
            configureClickable(picture, { nowPlayingReturn = "drive-home"; show("now-playing") })
        }
        val landscape = resources.configuration.screenWidthDp > resources.configuration.screenHeightDp
        val short = resources.configuration.screenHeightDp < 430
        val shortDrive = drivingLayout && shortDriveViewport()
        val wide = wideMusicShell()
        if (shortDrive) parent.setPadding(dp(10), dp(8), dp(10), dp(8))
        val available = if (drivingLayout) resources.configuration.screenWidthDp - ui.dockWidth - (if (shortDrive) 56 else 64)
            else regularPlayerWidth()
        val sideBySide = available >= (if (shortDrive) 220 else if (drivingLayout) 300 else if (short) 420 else 540)
        val centered = !sideBySide && !drivingLayout
        val artLimit = when {
            landscape && compact -> 156
            short -> 148
            wide -> 288
            else -> 224
        }
        val stackLimit = if (centered && !wide) (resources.configuration.screenHeightDp * .28f).toInt().coerceIn(122, 280)
            else if (short) 148 else 280
        val artSize = if (shortDrive) (available * .27f).toInt().coerceIn(66, 94)
            else if (sideBySide) (available * .34f).toInt().coerceIn(100, artLimit)
            else (available * .75f).toInt().coerceIn(110, stackLimit)
        val title = ui.label("No track playing", if (short) 24 else 30, true).apply {
            maxLines = if (shortDrive) 1 else 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        val artist = ui.label("", 17, secondary = true).apply {
            maxLines = if (shortDrive) 1 else 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        val album = ui.label("", 14, secondary = true).apply { maxLines = 1 }
        val favoriteSlot = FrameLayout(this)
        val support = ui.row().apply {
            if (centered) gravity = Gravity.CENTER
            addView(favoriteSlot, LinearLayout.LayoutParams(dp(48), -2))
            addView(ui.control("Queue", OrbitStyle.playlist, iconOnly = true, quiet = true) { show("queue") })
            addView(ui.control("More options", OrbitStyle.more, iconOnly = true, quiet = true) {
                val entry = audio?.current ?: return@control
                trackOptions(entry, null, fromPlayer = true)
            })
        }
        val caption = ui.column().apply {
            if (centered) {
                title.gravity = Gravity.CENTER_HORIZONTAL
                artist.gravity = Gravity.CENTER_HORIZONTAL
                album.gravity = Gravity.CENTER_HORIZONTAL
            }
            addView(title)
            addView(artist)
            addView(album)
            if (!centered && !shortDrive) addView(support)
        }
        parent.addView(ui.row().apply {
            gravity = if (sideBySide) Gravity.CENTER_VERTICAL else Gravity.CENTER
            addView(picture, LinearLayout.LayoutParams(dp(artSize), dp(artSize)).apply {
                if (sideBySide) marginEnd = dp(16)
            })
            if (sideBySide) addView(caption, LinearLayout.LayoutParams(0, -2, 1f))
        }, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(if (shortDrive) 3 else 8)
            bottomMargin = dp(if (shortDrive) 1 else 8)
        })
        if (!sideBySide) parent.addView(caption, LinearLayout.LayoutParams(-1, -2))
        if (!compact && !drivingLayout) {
            miniArtworkOrigin?.let { picture.expandFromGlass(it, orbitGlassMaterial) }
            miniArtworkOrigin = null
        }
        val seek = musicSlider("Music playback position", 1, 0) { audio?.seek(it) }
        timeline = seek
        val time = ui.label("0:00 / 0:00", 13, secondary = true).apply {
            if (centered) gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(if (shortDrive) 4 else 12), 0, dp(if (shortDrive) 4 else 12), 0)
        }
        elapsed = time
        if (shortDrive) parent.addView(ui.row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(seek, LinearLayout.LayoutParams(0, dp(34), 1f))
            addView(time)
        }, LinearLayout.LayoutParams(-1, -2))
        else {
            parent.addView(seek, LinearLayout.LayoutParams(-1, dp(38)))
            parent.addView(time)
        }
        val playSlot = FrameLayout(this)
        val repeatSlot = FrameLayout(this)
        val transportWidth = minOf(520, available).coerceAtLeast(216)
        val diameter = if (short || transportWidth < 288) 54 else if (drivingLayout) 64 else 60
        val transportWeight = if (transportWidth < 288) 1.15f else 1.3f
        fun transportSlot(weight: Float = 1f) = LinearLayout.LayoutParams(0, -2, weight)
        parent.addView(ui.row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(ui.control("Shuffle", OrbitStyle.shuffle, iconOnly = true, quiet = true) {
                val tracks = audio?.queue.orEmpty().ifEmpty { musicEntries() }
                if (tracks.isNotEmpty()) playSongs(tracks.shuffled()) else show("library")
            }, transportSlot())
            addView(ui.control("Previous track", OrbitStyle.previous, iconOnly = true, quiet = true) { audio?.previous() }, transportSlot())
            addView(playSlot, transportSlot(transportWeight))
            addView(ui.control("Next track", OrbitStyle.next, iconOnly = true, quiet = true) { audio?.next() }, transportSlot())
            addView(repeatSlot, transportSlot())
        }, LinearLayout.LayoutParams(dp(transportWidth), -2).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            topMargin = dp(if (shortDrive) 0 else 5)
        })
        val volume = musicSlider("Music volume", 100, 100) { audio?.volume = it / 100f }
        val combineVolume = shortDrive && available >= 310
        parent.addView(ui.row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(ui.control("Mute or unmute", OrbitStyle.volume, iconOnly = true, quiet = true) {
                audio?.let { player ->
                    if (player.volume > 0f) { musicMuteRestore = player.volume; player.volume = 0f }
                    else player.volume = musicMuteRestore
                    volume.progress = (player.volume * 100).toInt()
                }
            })
            addView(volume, LinearLayout.LayoutParams(0, -2, 1f))
            if (combineVolume) addView(support)
        }, LinearLayout.LayoutParams(if (combineVolume) -1 else dp(transportWidth), -2).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        })
        if (centered || (shortDrive && !combineVolume)) parent.addView(support, LinearLayout.LayoutParams(-1, -2))
        var playAccent: ((Int) -> Unit)? = null
        var favoriteAccent: ((Int) -> Unit)? = null
        var repeatAccent: ((Int) -> Unit)? = null
        liveColors.add { color ->
            playAccent?.invoke(color)
            favoriteAccent?.invoke(color)
            repeatAccent?.invoke(color)
        }
        var trackId: String? = null
        var playing: Boolean? = null
        var favorite: Boolean? = null
        var repeat: Boolean? = null
        fun refresh() {
            val player = audio
            val entry = player?.current
            if (entry?.id != trackId || picture.childCount == 0) {
                title.text = entry?.title ?: "No track playing"
                artist.text = entry?.artist.orEmpty()
                artist.visibility = if (artist.text.isNotBlank()) View.VISIBLE else View.GONE
                album.text = entry?.album.orEmpty()
                album.visibility = if (album.text.isNotBlank()) View.VISIBLE else View.GONE
                val replacing = picture.childCount > 0
                picture.removeAllViews()
                val cover = entry?.let { artwork(it, large = true) } ?: artworkView(OrbitStyle.music)
                picture.addView(cover, FrameLayout.LayoutParams(-1, -1))
                if (replacing && !reducedMotion) {
                    cover.alpha = .5f
                    cover.animate().alpha(1f).setDuration(180).start()
                }
                trackId = entry?.id
                favorite = null
            }
            val active = player?.playing == true
            if (active != playing) {
                playSlot.removeAllViews()
                playSlot.addView(DriveUi(this, drivePrefs, liveAccent, drivingLayout) { playAccent = it }.control(
                    if (active) "Pause" else "Play", if (active) OrbitStyle.pause else OrbitStyle.play,
                    primary = true, size = diameter, iconOnly = true, pill = true) {
                    if (audio?.current == null) show("library") else audio?.toggle()
                }, FrameLayout.LayoutParams(dp(diameter), dp(diameter), Gravity.CENTER))
                playing = active
            }
            val looping = player?.repeat == true
            if (looping != repeat) {
                repeatSlot.removeAllViews()
                repeatAccent = null
                repeatSlot.addView(DriveUi(this, drivePrefs, liveAccent, drivingLayout) { repeatAccent = it }.control(
                    if (looping) "Repeat on" else "Repeat off", OrbitStyle.repeat,
                    selected = looping, iconOnly = true, quiet = true) { audio?.toggleRepeat() })
                repeat = looping
            }
            val selected = entry?.let { library.selected("favorites", it) } ?: false
            if (selected != favorite) {
                favoriteSlot.removeAllViews()
                favoriteAccent = null
                favoriteSlot.addView(DriveUi(this, drivePrefs, liveAccent, drivingLayout) { favoriteAccent = it }.control(
                    if (selected) "Remove favorite" else "Add favorite", OrbitStyle.favorite,
                    selected = selected, iconOnly = true, quiet = true) {
                    audio?.current?.let { library.toggle("favorites", it); musicPlayerRefresh?.invoke() }
                })
                favorite = selected
            }
            seek.isEnabled = (player?.duration ?: 0) > 0
            volume.isEnabled = player != null
            val actual = ((player?.volume ?: 1f) * 100).toInt()
            if (volume.progress != actual) volume.progress = actual
            updateMusicTimeline()
        }
        musicPlayerRefresh = ::refresh
        refresh()
    }

    private fun musicSlider(label: String, maximum: Int, initial: Int, change: (Int) -> Unit) = SeekBar(this).apply {
        max = maximum
        progress = initial
        contentDescription = label
        progressTintList = ColorStateList.valueOf(liveAccent)
        thumbTintList = ColorStateList.valueOf(liveAccent)
        liveColors.add { color ->
            progressTintList = ColorStateList.valueOf(color)
            thumbTintList = ColorStateList.valueOf(color)
        }
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onStartTrackingTouch(bar: SeekBar) { if (label == "Music playback position") seekingAudio = true }
            override fun onStopTrackingTouch(bar: SeekBar) {
                if (label == "Music playback position") { seekingAudio = false; change(bar.progress) }
            }
            override fun onProgressChanged(bar: SeekBar, position: Int, user: Boolean) {
                if (user && !seekingAudio) change(position)
            }
        })
    }

    private fun leaveVisualizer() = show(visualizerReturn.takeUnless { it == "visualizer" } ?: "home")

    private fun immersiveVisualizer() {
        applyInterfaceWindow()
        val pageView = FrameLayout(this)
        foreground.addView(pageView, FrameLayout.LayoutParams(-1, -1))
        val stage = FrameLayout(this).apply { contentDescription = "Show visualizer playback controls" }
        motion.visualizerSlot = stage
        pageView.addView(stage, FrameLayout.LayoutParams(-1, -1))
        val narrow = resources.configuration.screenWidthDp < 600
        val overlay = VisualOverlay.saved(settings.getString("music-visual-overlay",
            if (drivingLayout) drivePrefs.choice("overlay", "Always visible") else "Always visible"))
        val showTransport = settings.getBoolean("music-visual-transport", !drivingLayout || drivePrefs.flag("visualizer-controls", true))
        val showVolume = settings.getBoolean("music-visual-volume", true)
        val showArtwork = settings.getBoolean("music-visual-artwork", true)
        val bar = column().apply {
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        bar.setOnApplyWindowInsetsListener { view, insets ->
            val safe = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            view.setPadding(dp(12) + safe.left, dp(8), dp(12) + safe.right, dp(8) + safe.bottom)
            insets
        }
        val track = row().apply { gravity = Gravity.CENTER_VERTICAL }
        val footer = row().apply { gravity = Gravity.CENTER_VERTICAL }
        val center = row().apply { gravity = Gravity.CENTER }
        val controls = row().apply { gravity = Gravity.END or Gravity.CENTER_VERTICAL }
        val cycle = iconAction("Choose visualizer", OrbitStyle.waves) {}.apply {
            stateDescription = visualPrefs.mode.label
        }
        val cyclePosition = FrameLayout.LayoutParams(dp(45), dp(46), Gravity.TOP or Gravity.END).apply {
            topMargin = dp(7)
            marginEnd = dp(62)
        }
        pageView.addView(cycle, cyclePosition)
        cycle.setOnApplyWindowInsetsListener { view, insets ->
            val safe = insets.getInsets(WindowInsets.Type.displayCutout())
            cyclePosition.topMargin = dp(7) + safe.top
            cyclePosition.marginEnd = dp(62) + safe.right
            view.layoutParams = cyclePosition
            insets
        }
        if (narrow) {
            footer.addView(track, LinearLayout.LayoutParams(0, -2, 1f))
            footer.addView(controls, LinearLayout.LayoutParams(-2, -2))
            bar.addView(footer, LinearLayout.LayoutParams(-1, -2))
            bar.addView(center, LinearLayout.LayoutParams(-1, -2))
        } else {
            footer.addView(track, LinearLayout.LayoutParams(0, -2, 1f))
            footer.addView(center, LinearLayout.LayoutParams(-2, -2))
            footer.addView(controls, LinearLayout.LayoutParams(0, -2, 1f))
            bar.addView(footer, LinearLayout.LayoutParams(-1, -2))
        }
        root.foreground.addView(bar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        if (overlay != VisualOverlay.IMMERSIVE) root.playbackSurface(bar)
        root.opticalBackdrop = visualPrefs.mode == MusicVisual.LINES
        fun visibility(view: View, visible: Boolean, keepSpace: Boolean = false) {
            val hidden = if (keepSpace) View.INVISIBLE else View.GONE
            val anim = view.animate()
            anim.cancel()
            // The optical surface is drawn by the parent, outside this View's
            // display list. Bind and unbind it with the actual controls.
            if (view === bar) {
                if (visible) root.playbackSurface(bar)
                anim.setUpdateListener { root.invalidate() }
            }
            if (visible) {
                if (view.visibility == View.VISIBLE && view.alpha == 1f) return
                if (view.visibility != View.VISIBLE) view.alpha = 0f
                view.visibility = View.VISIBLE
                anim.alpha(1f).setDuration(if (reducedMotion) 0 else 160).start()
            } else if (view.visibility == View.VISIBLE) {
                anim.alpha(0f).setDuration(if (reducedMotion) 0 else 160)
                    .withEndAction {
                        view.visibility = hidden
                        if (view === bar) root.releasePlaybackSurface(bar)
                    }.start()
            } else view.visibility = hidden
        }
        lateinit var exit: View
        val hide = Runnable {
            if (root.menuRequestClose != null) return@Runnable
            if (bar.hasFocus() || cycle.hasFocus()) pageView.requestFocus()
            when (overlay) {
                VisualOverlay.ALWAYS -> Unit
                VisualOverlay.TRACK -> {
                    if (showTransport) visibility(center, false, true)
                    visibility(controls, false, true)
                }
                VisualOverlay.AUTO_HIDE, VisualOverlay.IMMERSIVE -> visibility(bar, false, true)
            }
            if (overlay != VisualOverlay.ALWAYS) visibility(cycle, false, true)
        }
        fun reveal() {
            visibility(bar, true, true)
            if (showTransport) visibility(center, true, true)
            visibility(controls, true, true)
            visibility(cycle, true, true)
            bar.removeCallbacks(hide)
            if (overlay != VisualOverlay.ALWAYS) bar.postDelayed(hide, 3300)
        }
        bar.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(view: View) = Unit
            override fun onViewDetachedFromWindow(view: View) {
                bar.removeCallbacks(hide)
                bar.animate().setUpdateListener(null).cancel()
                root.releasePlaybackSurface(bar)
            }
        })
        exit = iconAction("Exit fullscreen", OrbitStyle.close) { leaveVisualizer() }
        var slider: SeekBar? = null
        fun volumeDialog() {
            val volume = musicSlider("Music volume", 100, ((audio?.volume ?: 1f) * 100).toInt()) { audio?.volume = it / 100f }
            AlertDialog.Builder(this).setTitle("Music volume").setView(volume)
                .setPositiveButton("Close", null).showOrbitDialog()
        }
        if (showVolume) {
            controls.addView(iconAction("Mute or unmute", OrbitStyle.volume) {
                audio?.let { player ->
                    if (player.volume > 0f) {
                        musicMuteRestore = player.volume
                        player.volume = 0f
                    } else player.volume = musicMuteRestore
                    slider?.progress = (player.volume * 100).toInt()
                }
                reveal()
            })
            if (!narrow && resources.configuration.screenWidthDp >= 760) {
                slider = musicSlider("Music volume", 100, ((audio?.volume ?: 1f) * 100).toInt()) {
                    audio?.volume = it / 100f
                    reveal()
                }
                controls.addView(slider, LinearLayout.LayoutParams(dp(103), dp(44)))
            } else controls.addView(iconAction("Music volume", OrbitStyle.volume) { reveal(); volumeDialog() })
        }
        stage.stateDescription = selectedVisualizerLabel()
        fun refreshChoice() {
            stage.stateDescription = selectedVisualizerLabel()
            cycle.stateDescription = selectedVisualizerLabel()
            reveal()
        }
        cycle.setOnClickListener {
            reveal()
            val glass = SettingsGlass(this, liveAccent)
            glass.popup(cycle, "Visualizers") { panel, menu ->
                for (mode in MusicVisual.entries) {
                    panel.addView(glass.command(mode.label, OrbitStyle.waves, selected = mode == visualPrefs.mode) {
                        menu.dismiss()
                        selectVisualizer(mode)
                        root.opticalBackdrop = mode == MusicVisual.LINES
                        refreshChoice()
                    })
                }
                if (visualPrefs.mode == MusicVisual.PRISM) {
                    panel.addView(glass.label("Prism environments", 13, color = OrbitStyle.muted))
                    PrismWorld.entries.forEach { world ->
                        panel.addView(glass.command(world.label, selected = world == visualPrefs.world()) {
                            menu.dismiss()
                            visualPrefs.setWorld(world)
                            configureVisualizer()
                            motion.invalidate()
                            refreshChoice()
                        })
                    }
                } else if (visualPrefs.mode == MusicVisual.PHOSPHOR) {
                    panel.addView(glass.label("Audio trace", 13, color = OrbitStyle.muted))
                    PhosphorMode.entries.forEach { trace ->
                        panel.addView(glass.command(trace.label, selected = trace == visualPrefs.phosphorMode()) {
                            menu.dismiss()
                            visualPrefs.setPhosphorMode(trace)
                            configureVisualizer()
                            motion.invalidate()
                            refreshChoice()
                        })
                    }
                }
            }
        }
        controls.addView(exit)
        if (!showTransport) center.visibility = View.GONE
        stage.setOnClickListener { reveal() }
        pageView.isFocusableInTouchMode = true
        pageView.setOnKeyListener { _, key, event ->
            if (event.action == android.view.KeyEvent.ACTION_DOWN &&
                (key == android.view.KeyEvent.KEYCODE_DPAD_CENTER || key == android.view.KeyEvent.KEYCODE_ENTER) &&
                (controls.visibility != View.VISIBLE || bar.visibility != View.VISIBLE)) {
                reveal()
                if (!showTransport || center.findViewWithTag<View>("visualizer-transport-play-pause")?.requestFocus() != true)
                    exit.requestFocus()
                true
            } else false
        }
        if (overlay != VisualOverlay.ALWAYS) pageView.requestFocus()
        when (overlay) {
            VisualOverlay.ALWAYS -> Unit
            VisualOverlay.AUTO_HIDE -> bar.postDelayed(hide, 3300)
            VisualOverlay.TRACK -> {
                if (showTransport) center.visibility = View.INVISIBLE
                controls.visibility = View.INVISIBLE
                cycle.visibility = View.INVISIBLE
            }
            VisualOverlay.IMMERSIVE -> {
                bar.visibility = View.INVISIBLE
                cycle.visibility = View.INVISIBLE
            }
        }

        var trackId: String? = null
        var isPlaying: Boolean? = null
        fullscreenRefresh = {
            val entry = audio?.current
            if (track.childCount == 0 || trackId != entry?.id) {
                track.removeAllViews()
                if (showArtwork && entry != null) {
                    track.addView(artwork(entry), LinearLayout.LayoutParams(dp(if (narrow) 45 else 65), dp(if (narrow) 45 else 65)))
                }
                track.addView(column().apply {
                    setPadding(if (showArtwork && entry != null) dp(10) else 0, 0, dp(6), 0)
                    addView(text(entry?.title ?: "Orbit Visualizer", if (narrow) 15 else 18).apply {
                        maxLines = 1
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    })
                    if (!entry?.artist.isNullOrBlank()) addView(text(entry?.artist.orEmpty(), 13).apply {
                        setTextColor(OrbitStyle.muted)
                        maxLines = 1
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    })
                }, LinearLayout.LayoutParams(0, -2, 1f))
                trackId = entry?.id
            }
            val playing = audio?.playing == true
            if (showTransport && isPlaying != playing) {
                center.removeAllViews()
                center.addView(iconAction("Previous track", OrbitStyle.previous) { audio?.previous(); reveal() })
                center.addView(iconAction(if (playing) "Pause" else "Play", if (playing) OrbitStyle.pause else OrbitStyle.play) {
                    audio?.toggle()
                    reveal()
                }.apply { tag = "visualizer-transport-play-pause" })
                center.addView(iconAction("Next track", OrbitStyle.next) { audio?.next(); reveal() })
                isPlaying = playing
            }
        }
        fullscreenRefresh?.invoke()
        updateMusicTimeline()
        bar.requestApplyInsets()
    }

    private fun rememberDriveSearch(value: String) {
        if (!drivingLayout) return
        val term = value.trim()
        if (term.length !in 2..120 || term.any(Char::isISOControl) || term.contains("://")) return
        val existing = drivePrefs.choice("searches", "").split('\n')
        drivePrefs.save("searches", (listOf(term) + existing.filter { it.isNotBlank() && !it.equals(term, true) })
            .take(6).joinToString("\n"))
    }

    private fun driveSearchTools(query: EditText, submit: () -> Unit) {
        val ui = drivePalette()
        val keyboard = ui.column().apply { visibility = View.GONE }
        val recent = drivePrefs.choice("searches", "").split('\n').filter(String::isNotBlank)
        val controls = ui.row()
        controls.addView(ui.control("On-screen keyboard", OrbitStyle.tracks) {
            keyboard.visibility = if (keyboard.visibility == View.VISIBLE) View.GONE else View.VISIBLE
        }, weighted())
        if (recent.isNotEmpty()) controls.addView(ui.control("Recent searches", SettingsGlass.history) {
            AlertDialog.Builder(this).setTitle("Recent searches").setItems(recent.toTypedArray()) { _, index ->
                query.setText(recent[index])
                query.setSelection(query.length())
                submit()
            }.setNegativeButton("Close", null).showOrbitDialog()
        }, weighted())
        body.addView(controls, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(7) })
        fun keys(numbers: Boolean) {
            keyboard.removeAllViews()
            val available = resources.configuration.screenWidthDp - ui.dockWidth
            val columns = (available / 58).coerceIn(4, 8)
            (if (numbers) "1234567890" else "ABCDEFGHIJKLMNOPQRSTUVWXYZ").chunked(columns).forEach { letters ->
                keyboard.addView(ui.row().apply {
                    letters.forEach { letter -> addView(ui.control(letter.toString(), size = 48) {
                        query.append(letter.toString())
                    }, weighted()) }
                    repeat(columns - letters.length) { addView(View(this@MainActivity), weighted()) }
                })
            }
            keyboard.addView(ui.row().apply {
                addView(ui.control(if (numbers) "ABC" else "123") { keys(!numbers) }, weighted())
                addView(ui.control("Space") { query.append(" ") }, weighted())
                addView(ui.control("Delete") {
                    if (query.length() > 0) query.text.delete(query.length() - 1, query.length())
                }, weighted())
                addView(ui.control("Search", primary = true) { keyboard.visibility = View.GONE; submit() }, weighted())
            })
        }
        keys(false)
        body.addView(keyboard)
    }

    private fun driveSettings(glass: SettingsGlass, parent: LinearLayout) {
        fun option(panel: LinearLayout, title: String, key: String, values: List<String>, initial: String) {
            val current = drivePrefs.choice(key, initial)
            glass.option(panel, title, current) {
                AlertDialog.Builder(this).setTitle(title)
                    .setSingleChoiceItems(values.toTypedArray(), values.indexOf(current)) { dialog, index ->
                        drivePrefs.save(key, values[index])
                        dialog.dismiss()
                        applyInterfaceWindow()
                        render()
                    }.setNegativeButton("Close", null).showOrbitDialog()
            }
        }
        fun toggle(panel: LinearLayout, title: String, key: String, initial: Boolean = false) {
            glass.toggle(panel, title, drivePrefs.flag(key, initial)) {
                drivePrefs.save(key, it)
                applyInterfaceWindow()
                render()
            }
        }
        fun range(panel: LinearLayout, title: String, key: String, from: Int, to: Int, initial: Int) {
            glass.range(panel, title, drivePrefs.number(key, initial), from, to) {
                drivePrefs.save(key, it)
                if (key == "brightness") applyInterfaceWindow()
            }
        }
        glass.addCard(parent, "Active interface") {
            for (entry in OrbitInterface.entries) {
                addView(glass.command(entry.title, when (entry) {
                    OrbitInterface.AUTOMATIC -> OrbitStyle.settings
                    OrbitInterface.MOBILE -> OrbitStyle.film
                    OrbitInterface.TABLET, OrbitInterface.LANDSCAPE -> OrbitStyle.tracks
                    OrbitInterface.DRIVE -> OrbitStyle.home
                }, selected = layout == entry, accessLabel = "Use ${entry.title} interface") { chooseInterface(entry) })
            }
            toggle(this, "Fullscreen interface", "fullscreen")
        }
        glass.addCard(parent, "Dashboard and dock") {
            addView(glass.command("Customize dashboard", OrbitStyle.home) { editDriveDashboard() })
            option(this, "Navigation dock side", "dock-side", listOf("Left", "Right"), "Left")
            range(this, "Navigation dock width", "dock-size", 70, 106, 82)
            toggle(this, "Show Orbit orb on dashboard", "orb")
            toggle(this, "Simplified Music layout", "simple")
        }
        glass.addCard(parent, "Appearance") {
            option(this, "Day and night appearance", "appearance", listOf("System appearance", "Day", "Night", "Automatic"), "System appearance")
            option(this, "Graphics quality", "quality", listOf("Adaptive", "Reduced", "High"), "Adaptive")
            range(this, "Interface scaling", "scale", 90, 115, 100)
            range(this, "Text size", "text-size", 90, 120, 100)
            range(this, "Background intensity", "intensity", 0, 100, 45)
            glass.option(this, "Interface brightness", drivePrefs.number("brightness", 0).let { if (it == 0) "System brightness" else "$it%" }) {
                val levels = listOf(0, 30, 50, 75, 100)
                AlertDialog.Builder(this@MainActivity).setTitle("Interface brightness")
                    .setItems(levels.map { if (it == 0) "System brightness" else "$it%" }.toTypedArray()) { _, index ->
                        drivePrefs.save("brightness", levels[index])
                        applyInterfaceWindow()
                        render()
                    }.showOrbitDialog()
            }
        }
        visualizerOverlaySettings(glass, parent)
        parent.addView(glass.command("Restore default layout", OrbitStyle.rewind) {
            AlertDialog.Builder(this).setTitle("Restore Drive layout?")
                .setMessage("This restores the dashboard, dock and appearance to their defaults.")
                .setNegativeButton("Cancel", null).setPositiveButton("Restore") { _, _ ->
                    drivePrefs.restore()
                    applyInterfaceWindow()
                    render()
                }.showOrbitDialog()
        })
    }

    private fun editDriveDashboard() {
        val panels = drivePrefs.panels()
        val labels = panels.map { if (drivePrefs.panelVisible(it)) it.title else "${it.title} · Hidden" }
        AlertDialog.Builder(this).setTitle("Customize dashboard")
            .setItems(labels.toTypedArray()) { _, index ->
                val panel = panels[index]
                val commands = linkedMapOf<String, () -> Unit>()
                fun move(offset: Int) {
                    val order = panels.toMutableList()
                    order.add(index + offset, order.removeAt(index))
                    drivePrefs.save("panels", order.joinToString(",") { it.name })
                }
                if (index > 0) commands["Move earlier"] = { move(-1) }
                if (index < panels.lastIndex) commands["Move later"] = { move(1) }
                val visible = drivePrefs.panelVisible(panel)
                commands[if (visible) "Hide" else "Show"] = { drivePrefs.save("hide-panel-${panel.name}", visible.not()) }
                AlertDialog.Builder(this).setTitle(panel.title)
                    .setItems(commands.keys.toTypedArray()) { _, operation ->
                        commands.values.elementAt(operation).invoke()
                        render()
                        editDriveDashboard()
                    }.setNegativeButton("Back") { _, _ -> editDriveDashboard() }.showOrbitDialog()
            }.setNegativeButton("Done", null).setNeutralButton("Restore arrangement") { _, _ ->
                drivePrefs.save("panels", "")
                DrivePanel.entries.forEach { drivePrefs.save("hide-panel-${it.name}", false) }
                render()
            }.showOrbitDialog()
    }

    private fun rememberScroll() {
        trackList?.let { list ->
            list.getChildAt(0)?.let { first ->
                renderedRoute?.let { trackScrollPositions[it] = TrackScroll(list.firstVisiblePosition, first.top - list.paddingTop) }
            }
            return
        }
        pageScroll?.takeUnless { it === pendingScrollRestore }?.let { scroll ->
            renderedRoute?.let { scrollPositions[it] = scroll.scrollY }
        }
    }

    private fun render() {
        android.os.Trace.beginSection("Orbit " + mode + "/" + page)
        try {
            renderPage()
        } finally {
            android.os.Trace.endSection()
        }
    }

    // Retain only the standard shell. The content column owns all route-specific
    // views and stays a fresh identity for delayed layout and focus callbacks.
    private data class ShellKey(
        val mode: String, val layout: OrbitInterface?, val accent: Int,
        val material: GlassMaterial, val reducedMotion: Boolean,
    )

    private class PageShell(
        val key: ShellKey,
        val outer: LinearLayout,
        val workspace: LinearLayout,
        val chrome: LinearLayout?,
        val colors: List<(Int) -> Unit>,
    )

    private var pageShell: PageShell? = null
    private var headerLayout: View.OnLayoutChangeListener? = null

    private fun renderPage() {
        reactiveAppearance.detach()
        rememberScroll()
        pageScroll = null
        pendingScrollRestore = null
        downloadLabels = emptyMap()
        synchronizationStatus = null
        watching.setProgressVisible(mode == "stream" && page in watchingPages ||
            page == "settings" && settingsSection == SettingsSection.SYNCHRONIZATION)
        continueRail = null
        val route = "$mode/$page" + when (page) {
            "details" -> "/${selectedVideo?.id.orEmpty()}"
            "playlist" -> "/${playlistId.orEmpty()}"
            "group" -> "/$groupRoute/$selectedGroup"
            "settings" -> "/${settingsSection.name}"
            "catalogue" -> "/${catalogueItem?.route.orEmpty()}"
            "browse" -> "/$discoverySeries/${discoveryGenre?.id ?: ""}"
            else -> ""
        }
        renderedRoute = route
        musicPlayerRefresh = null
        catalogueEpisodeRefresh = null
        catalogueResultsView = null
        fullscreenRefresh = null
        driveConnectionLabel = null
        timeline = null
        musicSyncStatus = null
        elapsed = null
        transport = null
        compactControls = null
        renderedQueue = null
        renderedQueueIndex = null
        trackList = null
        trackAdapter = null
        root.removeCallbacks(loadStreamDashboard)
        root.removeCallbacks(refreshStreamDashboard)
        glassPreview = null
        root.clearGlassSurfaces()
        updateCatalogueDockForIme = null
        floatingSearchBar = null
        pendingVisible.clear()
        liveColors.clear()
        motion.accent = accent
        if (!settings.getBoolean("cycle-rgb", false)) liveAccent = accent
        motion.reducedMotion = reducedMotion
        motion.cycling = settings.getBoolean("cycle-rgb", false)
        motion.backgroundEnabled = settings.getBoolean("animated-background", true)
        motion.backgroundSpeed = settings.getInt("background-speed", 100) / 100f
        val scale = settings.getInt("background-intensity", 100) / 100f
        motion.targetIntensity = scale * when (page) {
            "settings", "connections", "downloads" -> .5f
            "details", "catalogue", "browse" -> .38f
            "home" -> .65f
            "library" -> 1f
            else -> .72f
        }
        val drive = drivingLayout && page != "setup"
        val driveLook = if (drive) drivePalette() else null
        driveAppearance = driveLook?.day
        root.backdrop = driveLook?.backdrop ?: OrbitStyle.background
        root.material = glassPrefs.material()
        root.accent = liveAccent
        root.opticalBackdrop = !drive
        root.allowMenus = !drive
        root.reducedMotion = reducedMotion
        applyReactiveLook()
        motion.lowDecoration = drive && drivePrefs.choice("quality", "Adaptive") != "High" && !visualizerFullscreen
        motion.decorativeFrameDelay = if (drive && drivePrefs.choice("quality", "Adaptive") == "Reduced") 60 else 32
        if (drive) motion.targetIntensity *= drivePrefs.number("intensity", 45) / 100f
        motion.orbSlot = null
        motion.visualizerSlot = null
        motion.visualizerFullscreen = visualizerFullscreen
        configureVisualizer()
        updateAudioAnalysis()
        motion.invalidate()
        root.requestApplyInsets()
        val wideMusic = wideMusicShell()
        val settingsPage = page == "settings"
        val standard = !wideMusic && !drive && !visualizerFullscreen && page != "setup" && !settingsPage
        val key = if (standard) ShellKey(mode, layout, liveAccent, root.material, reducedMotion) else null
        val savedShell = pageShell?.takeIf {
            it.key == key && previousGlassMode == null && it.outer.parent === foreground
        }
        pageShell?.chrome?.let { chrome -> headerLayout?.let(chrome::removeOnLayoutChangeListener) }
        headerLayout = null
        pageShell = null
        if (savedShell == null) {
            root.foreground.removeAllViews()
            foreground.removeAllViews()
        } else {
            savedShell.workspace.removeViewAt(0)
            // The overlay order is dock, then chrome. Search adds a second chrome child.
            val retained = savedShell.chrome
            if (retained != null) {
                if (retained.childCount > 1) retained.removeViews(1, retained.childCount - 1)
                for (index in root.foreground.childCount - 1 downTo 0) {
                    if (root.foreground.getChildAt(index) !== retained) root.foreground.removeViewAt(index)
                }
            }
            liveColors.addAll(savedShell.colors)
        }
        if (page == "visualizer" && visualizerFullscreen) {
            immersiveVisualizer()
            return
        }
        val outer = savedShell?.outer ?: column()
        val colorStart = liveColors.size
        val showDock = page !in setOf("setup", "settings", "details", "catalogue", "netflix-title")
        val floatingDock = showDock && !drive && !wideMusic
        val top = savedShell?.chrome?.getChildAt(0) ?: when {
            wideMusic || drive -> null
            settingsPage -> settingsHeader()
            else -> header()
        }
        val floatingHeader = top?.takeIf { page != "setup" }
        if (top != null && floatingHeader == null) outer.addView(top)
        val chrome = savedShell?.chrome ?: floatingHeader?.let { heading -> column().apply { addView(heading) } }
        val workspace = savedShell?.workspace ?: row()
        if (key != null) pageShell = savedShell ?: PageShell(key, outer, workspace, chrome,
            liveColors.drop(colorStart))
        val content = column()
        val rightDock = drive && drivePrefs.choice("dock-side", "Left") == "Right"
        val dock = driveLook?.let(::driveDock)
        if (dock != null && !rightDock) workspace.addView(dock, LinearLayout.LayoutParams(dp(driveLook.dockWidth), -1))
        if (wideMusic) workspace.addView(musicSidebar(), LinearLayout.LayoutParams(dp(musicSidebarWidth), -1))
        val contentParams = LinearLayout.LayoutParams(0, -1, 1f)
        if (savedShell == null) workspace.addView(content, contentParams)
        if (dock != null && rightDock) workspace.addView(dock, LinearLayout.LayoutParams(dp(driveLook.dockWidth), -1))
        if (savedShell == null) outer.addView(workspace, LinearLayout.LayoutParams(-1, 0, 1f))
        if (wideMusic) content.addView(musicTopBar())

        val virtualTracks = mode == "music" && page in setOf("library", "group", "playlist", "recent", "favorites", "search", "drive-downloads")
        val pinnedSearch = virtualTracks && page == "search" && !drive
        val maxWidth = if (!drive && !wideMusic && !settingsPage && resources.configuration.screenWidthDp > 780) dp(744) else -1
        body = column().apply {
            val top = if (drive && shortDriveViewport()) 8 else if (drive) 16 else 10
            val inset = if (virtualTracks && !pinnedSearch) 0 else dp(18)
            setPadding(inset, dp(top), inset, dp(if (pinnedSearch) 6 else 18))
        }
        val scroll = if (virtualTracks) null else ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
            setOnScrollChangeListener { _, _, _, _, _ -> motion.onPageScrolled() }
            addView(body, FrameLayout.LayoutParams(maxWidth, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
            pageScroll = this
        }
        if (scroll != null) {
            content.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        } else {
            pendingScrollRestore = null
            val list = ListView(this).apply {
                cacheColorHint = Color.TRANSPARENT
                divider = android.graphics.drawable.ColorDrawable(OrbitStyle.divider)
                dividerHeight = dp(1)
                setPadding(dp(18), 0, dp(18), dp(10))
                clipToPadding = false
                itemsCanFocus = true
                if (!pinnedSearch) addHeaderView(body, null, false)
            }
            trackList = list
            trackAdapter = TrackAdapter()
            if (pinnedSearch) {
                val searchHeader = FrameLayout(this).apply {
                    addView(body, FrameLayout.LayoutParams(maxWidth, -2, Gravity.CENTER_HORIZONTAL))
                }
                (chrome ?: content).addView(searchHeader)
                if (chrome != null) floatingSearchBar = body
            }
            content.addView(FrameLayout(this).apply {
                addView(list, FrameLayout.LayoutParams(maxWidth, -1, Gravity.CENTER_HORIZONTAL))
            }, LinearLayout.LayoutParams(-1, 0, 1f))
        }
        val mini = column()
        compactControls = mini
        if (!floatingDock) content.addView(mini)
        if (mode == "stream" && page == "search" && chrome != null) {
            val searchBar = column().apply { setPadding(dp(18), dp(10), dp(18), 0) }
            floatingSearchBar = searchBar
            chrome.addView(searchBar)
        }

        when (page) {
            "drive-home" -> driveDashboard()
            "drive-downloads" -> driveDownloadedMusic()
            "setup" -> setup()
            "settings" -> preferences()
            "library" -> musicLibrary()
            "group" -> groupDetails()
            "playlists" -> playlistList()
            "playlist" -> playlistDetails()
            "queue" -> queuePage()
            "recent" -> collection("Recently played", library.recentlyPlayed(musicEntries()))
            "favorites" -> collection("Favorites", musicEntries().filter { library.selected("favorites", it) })
            "albums" -> groups("Albums", "albums")
            "artists" -> groups("Artists", "artists")
            "watchlist" -> watchlistPage()
            "history" -> collection("History", (syncedEntries(watching.visible().filterNot { it.identity.listEntry }) +
                library.recentlyPlayed(videoEntries())).distinctBy(MediaEntry::id))
            "search" -> search()
            "details" -> details()
            "catalogue" -> cataloguePage()
            "netflix-title" -> netflixTitlePage()
            "plugin-library" -> pluginLibraryPage()
            "plugin-title" -> pluginTitlePage()
            "browse" -> browsePage()
            "connections" -> connections()
            "youtube" -> youtubeSettings()
            "torbox" -> torBoxLibrary()
            "downloads" -> downloadsPage()
            "music-sync" -> musicSyncPage()
            "now-playing" -> if (drive) driveNowPlaying() else nowPlaying()
            else -> if (mode == "music") {
                if (drive) driveMusic() else musicLibrary()
            } else streamHome()
        }
        viewingLookupFeedback?.let { feedback ->
            (feedback.parent as? ViewGroup)?.removeView(feedback)
            (catalogueResultsView ?: body).addView(feedback)
        }

        trackList?.let { list ->
            list.adapter = trackAdapter
            trackScrollPositions[route]?.let { position -> list.setSelectionFromTop(position.position, position.offset) }
        }
        val saved = scrollPositions[route] ?: 0
        pendingScrollRestore = if (saved > 0) scroll else null
        if (saved > 0 && scroll != null) scroll.viewTreeObserver.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                scroll.viewTreeObserver.removeOnPreDrawListener(this)
                if (pageScroll === scroll) {
                    scroll.scrollTo(0, saved)
                    pendingScrollRestore = null
                }
                return true
            }
        })
        if (showDock) {
            if (floatingDock) attachGlassDock(mini, scroll ?: trackList)
            if (!drive) updateMiniPlayer()
        }
        // Populate off-window, as on first render. In particular, ListView selection
        // and focus callbacks must see a complete page when it attaches.
        if (savedShell == null) foreground.addView(outer, FrameLayout.LayoutParams(-1, -1))
        else workspace.addView(content, contentParams)
        if (chrome != null && floatingHeader != null) attachGlassHeader(chrome, floatingHeader, scroll ?: trackList)
        if (mode == "stream" && page == "home") root.postDelayed(loadStreamDashboard, 180)
    }

    private fun attachGlassDock(mini: LinearLayout, scroller: View?) {
        val dock = column().apply {
            addView(mini)
            addView(navigation())
        }
        val inset = dp(10)
        root.foreground.addView(dock, 0, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply {
            setMargins(inset, 0, inset, inset)
        })
        root.glassSurface(dock)
        val originalBottomPadding = scroller?.paddingBottom ?: 0
        fun reserveDockSpace() {
            if (scroller != null) {
                val reserve = originalBottomPadding + if (dock.visibility == View.VISIBLE) dock.height + inset else 0
                if (scroller.paddingBottom != reserve) scroller.setPadding(
                    scroller.paddingLeft, scroller.paddingTop, scroller.paddingRight, reserve)
            }
        }
        dock.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> reserveDockSpace() }
        if (mode == "stream" && page == "search") {
            updateCatalogueDockForIme = { visible ->
                dock.visibility = if (visible) View.GONE else View.VISIBLE
                reserveDockSpace()
            }
            root.rootWindowInsets?.let { updateCatalogueDockForIme?.invoke(it.isVisible(WindowInsets.Type.ime())) }
        }
    }

    private fun attachGlassHeader(chrome: LinearLayout, header: View, scroller: View?) {
        val top = scroller?.paddingTop ?: 0
        chrome.isClickable = true
        if (chrome.parent == null) root.foreground.addView(chrome, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))
        else chrome.requestLayout()
        root.headerSurface(header)
        if (scroller is android.view.ViewGroup) scroller.clipToPadding = false
        headerLayout = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            if (scroller != null && scroller.paddingTop != top + chrome.height) {
                scroller.setPadding(scroller.paddingLeft, top + chrome.height, scroller.paddingRight, scroller.paddingBottom)
            }
        }.also(chrome::addOnLayoutChangeListener)
    }

    private fun wideMusicShell() = !drivingLayout && layout != OrbitInterface.MOBILE && mode == "music" &&
        resources.configuration.screenWidthDp >= (if (layout == OrbitInterface.TABLET || layout == OrbitInterface.LANDSCAPE) 680 else 880) &&
        page in setOf("home", "library", "recent", "favorites", "albums", "artists", "playlists", "group", "playlist",
            "search", "now-playing", "queue", "downloads")

    private fun brand(compact: Boolean = false, click: () -> Unit) = row().apply {
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(44)
        addView(orbitBrandMark(this@MainActivity),
            LinearLayout.LayoutParams(dp(29), dp(29)))
        if (!compact) addView(text("ORBIT", 13, true).apply {
            letterSpacing = .22f
            setSingleLine()
            setPadding(dp(6), 0, dp(2), 0)
        })
        contentDescription = if (page == "setup") "Orbit" else
            if (mode == "stream") "Open Stream catalogue" else "Open Music library"
        configureClickable(this, click)
    }

    private fun modeSwitch(compact: Boolean = false) = GlassModeCapsule(this,
        if (mode == "stream") 1 else 0, if ((previousGlassMode ?: mode) == "stream") 1 else 0,
        orbitGlassMaterial, !reducedMotion && !drivingLayout, liveAccent).apply {
        previousGlassMode = null
        addView(modeAction("Music", "music", compact))
        addView(modeAction("Stream", "stream", compact))
        liveColors.add { accentColor = it }
    }

    private fun profileButton() = iconAction("Profile and settings", OrbitStyle.profile) { profileMenu() }.apply {
        tag = "orbit-profile-menu-anchor"
        val stroke = pill(navTint(liveAccent), androidx.core.graphics.ColorUtils.blendARGB(OrbitStyle.divider, liveAccent, .52f), 24)
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), pill(OrbitStyle.raised, OrbitStyle.text, 24))
            addState(intArrayOf(), stroke)
        }
        liveColors.add { color ->
            stroke.setColor(navTint(color))
            stroke.setStroke(dp(1), androidx.core.graphics.ColorUtils.blendARGB(OrbitStyle.divider, color, .52f))
        }
        visibility = if (page == "setup") View.INVISIBLE else View.VISIBLE
    }

    private fun header() = row().apply {
        val compact = resources.configuration.screenWidthDp < 360
        gravity = Gravity.CENTER_VERTICAL
        val inset = dp(if (compact) 12 else 18)
        setPadding(inset, dp(7), inset, dp(5))
        addView(brand(compact) { if (page != "setup") show("home") })
        addView(modeSwitch(compact), LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(10) })
        addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f))
        if (mode == "music" && page != "setup") addView(visualizeButton())
        addView(profileButton(), LinearLayout.LayoutParams(dp(44), dp(44)))
    }

    private fun settingsHeader() = row().apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(16), dp(7), dp(16), dp(5))
        addView(brand { show("home") })
        addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f))
        addView(iconLabelAction("Return to Orbit", OrbitStyle.back) { restoreSectionPage() }.apply {
            background = pill(Color.TRANSPARENT, radius = 9)
        })
    }

    private fun musicSidebar() = column().apply {
        background = orbitGlassMaterial.fallbackSurface(this@MainActivity, GlassRole.SIDEBAR, liveAccent)
            .apply { cornerRadius = 0f }
        setPadding(dp(13), dp(11), dp(13), dp(10))
        addView(brand { show("home") })
        addView(modeSwitch(), LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8); bottomMargin = dp(12) })
        val glass = settingsGlass()
        val current = when (page) {
            "recent" -> "library"
            "group" -> groupRoute
            "playlist" -> "playlists"
            "now-playing", "queue" -> "now-playing"
            else -> page
        }
        val links = column()
        for ((title, icon, route) in listOf(
            Triple("Library", OrbitStyle.library, "library"),
            Triple("Favorites", OrbitStyle.favorite, "favorites"), Triple("Albums", OrbitStyle.album, "albums"),
            Triple("Artists", OrbitStyle.profile, "artists"), Triple("Playlists", OrbitStyle.playlist, "playlists"),
            Triple("Now Playing", OrbitStyle.play, "now-playing"),
        )) links.addView(glass.command(title, icon, selected = current == route) {
            if (route == "now-playing" && page !in setOf("now-playing", "queue")) nowPlayingReturn = page
            show(route)
        })
        addView(ScrollView(this@MainActivity).apply { addView(links) }, LinearLayout.LayoutParams(-1, 0, 1f))
        addView(glass.command("Downloads", SettingsGlass.download, selected = page == "downloads") { show("downloads") })
        addView(glass.command("Settings", OrbitStyle.settings) { showSettings(SettingsSection.GENERAL) })
    }

    private fun musicTopBar() = row().apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(18), dp(7), dp(18), dp(4))
        addView(iconLabelAction("Search your music", OrbitStyle.search) { show("search") },
            LinearLayout.LayoutParams(dp(260), -2))
        addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f))
        addView(visualizeButton())
        addView(profileButton(), LinearLayout.LayoutParams(dp(44), dp(44)))
    }

    private fun visualizeButton() = iconAction("Visualize", OrbitStyle.waves) { show("visualizer") }.apply {
        (layoutParams as LinearLayout.LayoutParams).gravity = Gravity.TOP
    }

    private fun modeAction(label: String, value: String, compact: Boolean) = TextView(this).apply {
        text = label
        textSize = 13f
        typeface = mediumTypeface
        gravity = Gravity.CENTER
        val inset = dp(if (compact) 10 else 14)
        setPadding(inset, 0, inset, 0)
        setSingleLine()
        minHeight = dp(44)
        val active = mode == value
        isSelected = active
        setTextColor(if (active) OrbitStyle.text else muted)
        isFocusable = true
        defaultFocusHighlightEnabled = false
        stateListAnimator = null
        val rest = pill(Color.TRANSPARENT, radius = 24)
        val keyboard = pill(if (active) navTint(liveAccent) else OrbitStyle.surface, OrbitStyle.text, 24)
        val pressed = pill(navTint(liveAccent), radius = 24)
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressed)
            addState(intArrayOf(android.R.attr.state_focused), keyboard)
            addState(intArrayOf(), rest)
        }
        liveColors.add { color ->
            if (active) {
                keyboard.setColor(navTint(color))
            }
            pressed.setColor(navTint(color))
        }
        setOnClickListener { switch(value) }
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { setMargins(dp(2), dp(2), dp(2), dp(2)) }
    }

    private fun navigation() = FrameLayout(this).apply {
        val dock = row().apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(4))
            val catalogue = page in listOf("home", "browse")
            val search = page == "search" || (page == "catalogue" && catalogueReturn == "search")
            val collection = if (mode == "music") page in setOf("library", "recent", "favorites", "albums", "artists",
                "playlists", "group", "playlist") else page in setOf("watchlist", "history")
            if (mode == "stream") addView(destination("Catalogue", OrbitStyle.film, catalogue) { show("home") },
                LinearLayout.LayoutParams(0, -2, 1f))
            addView(destination("Search", OrbitStyle.search, search) { show("search") }, LinearLayout.LayoutParams(0, -2, 1f))
            val music = mode == "music"
            addView(destination(if (music) "Library" else "Watchlist",
                if (music) OrbitStyle.library else OrbitStyle.bookmark, collection) {
                    show(if (music) "library" else "watchlist")
                }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        addView(dock, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
    }

    private fun destination(label: String, vector: String, active: Boolean = false, click: () -> Unit): TextView =
        text(label, 12, active).apply {
            val color = if (active) OrbitGlass.readableAccent(liveAccent) else muted
            val icon = OrbitIcon(vector, dp(18), color)
            setTextColor(color)
            setCompoundDrawablesWithIntrinsicBounds(null, icon, null, null)
            compoundDrawablePadding = dp(2)
            gravity = Gravity.CENTER
            minHeight = dp(52)
            setPadding(dp(4), dp(3), dp(4), dp(2))
            contentDescription = label
            isSelected = active
            isFocusable = true
            defaultFocusHighlightEnabled = false
            background = android.graphics.drawable.StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), pill(0x1effffff, 0x85ffffff.toInt(), 17))
                addState(intArrayOf(android.R.attr.state_pressed), pill(0x24ffffff, radius = 17))
                addState(intArrayOf(), pill(if (active) 0x12ffffff else Color.TRANSPARENT, radius = 17))
            }
            setOnClickListener { click() }
            setOnFocusChangeListener { _, focused ->
                val tone = if (active) OrbitGlass.readableAccent(liveAccent) else if (focused) OrbitStyle.text else muted
                setTextColor(tone)
                icon.tint(tone)
            }
            if (active) {
                liveColors.add { value ->
                    val tone = OrbitGlass.readableAccent(value)
                    setTextColor(tone)
                    icon.tint(tone)
                }
            }
        }

    private fun navTint(color: Int) = androidx.core.graphics.ColorUtils.blendARGB(OrbitStyle.surface, color, .13f)


    private fun profileMenu() {
        val anchor = root.findViewWithTag<View>("orbit-profile-menu-anchor") ?: return
        val glass = SettingsGlass(this, liveAccent)
        glass.popup(anchor, "Profile", "Local library") { panel, menu ->
            fun item(label: String, glyph: String, action: () -> Unit) {
                panel.addView(glass.command(label, glyph) {
                    menu.dismiss()
                    action()
                })
            }
            item("Settings", OrbitStyle.settings) { showSettings(SettingsSection.GENERAL) }
            item("Appearance & RGB", OrbitStyle.album) { showSettings(SettingsSection.APPEARANCE) }
            item("Viewing history", SettingsGlass.history) { mode = "stream"; show("history") }
            item("Downloads", SettingsGlass.download) { mode = "stream"; show("downloads") }
            item("TorBox files", OrbitStyle.film, ::openTorBox)
            if (mode == "stream") item("Use a direct link", OrbitStyle.film, ::addVideoLink)
        }
    }

    private fun setup() {
        val steps = listOf("Welcome to Orbit", "Your library", "Direct connections", "Make it yours")
        val step = settings.getInt("setup-step", 0).coerceIn(steps.indices)
        val glass = settingsGlass()
        if (step == 0) {
            val height = if (resources.configuration.screenHeightDp < 480) 92 else 148
            body.addView(orbitBrandMark(this), LinearLayout.LayoutParams(-1, dp(height)))
        }
        body.addView(glass.label("Step ${step + 1} of ${steps.size}", 13, color = muted))
        heading(steps[step])
        when (step) {
            0 -> paragraph("Choose where you want to start. Orbit keeps your local files available without an account.")
            1 -> {
                glass.addCard(body, "Your media", "Add local files now or later in Library settings.") {
                    addView(glass.command("Add music", OrbitStyle.music, trailing = SettingsGlass.chevron) { pick(true) })
                    addView(glass.command("Add videos", OrbitStyle.film, trailing = SettingsGlass.chevron) { pick(false) })
                    glass.option(this, "Movie folder", "Download location") { chooseDownloadFolder("movie-directory", "Movie folder", it) }
                    glass.option(this, "TV folder", "Download location") { chooseDownloadFolder("tv-directory", "TV folder", it) }
                }
            }
            2 -> {
                glass.addCard(body, "Optional providers") {
                    addView(glass.command("Sign in to Orbit to import keys", OrbitStyle.profile, outlined = true) { orbitTransferDialog() })
                    Provider.entries.forEach { provider ->
                        addView(glass.command(provider.label, SettingsGlass.connections,
                            trailing = SettingsGlass.chevron) { providerDialog(provider) })
                    }
                }
            }
            else -> {
                startupChoice()
                appearancePreview()
                accentChoices()
            }
        }
        body.addView(glass.row().apply {
            if (step > 0) addView(iconAction("Previous setup step", OrbitStyle.back) {
                settings.edit().putInt("setup-step", step - 1).apply()
                render()
            })
            addView(action(if (step == steps.lastIndex) "Open Orbit" else "Continue", true) {
                if (step == steps.lastIndex) finishSetup() else {
                    settings.edit().putInt("setup-step", step + 1).apply()
                    render()
                }
            }, LinearLayout.LayoutParams(0, dp(48), 1f))
            addView(glass.command("Skip setup") { finishSetup() }, LinearLayout.LayoutParams(-2, -2).apply {
                marginStart = dp(7)
            })
        }, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(16)
        })
    }

    private fun finishSetup() {
        settings.edit().putBoolean("setup-done", true).remove("setup-step").apply()
        resolveStartup()
        show(page)
    }

    private fun sectionHeading(label: String, open: () -> Unit) {
        body.addView(row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(text(label, 20, true).apply { isAccessibilityHeading = true }, LinearLayout.LayoutParams(0, -2, 1f))
            addView(action("See all ›", click = open).apply {
                background = pill(Color.TRANSPARENT, radius = 8)
                followAccentText()
                contentDescription = "See all $label"
            })
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(11); bottomMargin = dp(5) })
    }

    private fun streamHome() {
        body.addView(iconLabelAction("Media sources", SettingsGlass.connections) {
            pluginSelection = null
            show("plugin-library")
        })
        val entries = videoEntries()
        val recent = library.continueWatching(entries)
        val featured = (homeFeatured + homeTitles + homeSeries).distinctBy(CatalogueItem::route).take(5)
        val local = recent.firstOrNull() ?: entries.firstOrNull()
        val availability = streamAvailability
        val tmdb = availability?.tmdb == true
        body.addView(row().apply {
            addView(action("Movies") { openDiscovery(false) }.apply { background = pill(Color.TRANSPARENT, radius = 9) })
            addView(action("TV Shows") { openDiscovery(true) }.apply { background = pill(Color.TRANSPARENT, radius = 9) })
        })
        when {
            featured.isNotEmpty() -> featuredTitles(featured)
            local != null -> body.addView(streamHero(artwork(local, large = true), local.title, videoFileMeta(local), "") { openVideo(local) })
            else -> {
                val panel = surfacePanel()
                panel.addView(text("Your movie and TV library", 15, true))
                panel.addView(text(when {
                    homeCatalogueError.isNotBlank() -> homeCatalogueError
                    availability == null || tmdb && homeCatalogueScope != null -> "Loading titles…"
                    tmdb && availability?.online == false -> "Connect to the internet to load titles."
                    tmdb -> "No titles available."
                    else -> "Open a video on this device or connect a catalogue to browse titles."
                }, 15))
                panel.addView(action(if (tmdb) "Browse titles" else "Open settings") {
                    if (tmdb) openDiscovery(false) else show("connections")
                })
                panel.addView(action("Open a video") { pick(false) })
                body.addView(panel)
            }
        }
        val rows = ArrayDeque<() -> Unit>()
        rows.addLast {
            body.addView(column().also { rail ->
                continueRail = rail
                shownContinue = emptyList()
                updateContinueRail(rail)
            })
        }
        if (!netflixRanks.isNullOrEmpty()) rows.addLast { netflixChartRow() }
        if (homeCategories.isNotEmpty()) rows.addLast {
            heading(if (homeCategoriesPersonalized) "Your recommended categories" else "Explore categories", 20)
            horizontalCatalogue("categories").also { list ->
                homeCategories.forEach { genre -> list.addView(action(genre.name) { openDiscovery(genre.series, genre) }) }
            }
        }
        if (homeImdbRatings.isNotEmpty()) rows.addLast {
            heading("Recommendations with IMDb ratings", 20)
            catalogueStrip(homeImdbRatings.keys.toList(), homeImdbRatings)
        }
        if (homeTitles.isNotEmpty()) rows.addLast {
            heading("Popular movies", 20)
            catalogueStrip(homeTitles)
        }
        if (homeSeries.isNotEmpty()) rows.addLast {
            heading("Popular TV shows", 20)
            catalogueStrip(homeSeries)
        }
        if (entries.isNotEmpty()) rows.addLast {
            heading("Your videos", 20)
            mediaRows(body, entries)
        }
        appendHomeRows(rows)
    }

    private fun syncedEntries(records: List<WatchRecord>): List<MediaEntry> {
        val local = videoEntries()
        val candidates = records.sortedByDescending(WatchRecord::updated)
        return candidates.map { record ->
            local.firstOrNull {
                WatchIdentity.of(it.playbackIdentity(), list = record.identity.listEntry)?.matches(record.identity) == true
            } ?: MediaEntry("orbit-sync://video/" + Uri.encode(record.key), record.identity.video.title.ifBlank { "Saved video" },
                false, videoIdentity = record.identity.video)
        }
    }

    private fun updateContinueRail(rail: LinearLayout) {
        val local = videoEntries()
        val synced = syncedEntries(watching.visible().filter { !it.identity.listEntry && it.status == "progress" })
        val entries = library.continueWatching((local + synced).distinctBy(MediaEntry::id)).take(8)
        val signature = entries.map { it.id to (library.progress(it) / 5000) }
        if (signature == shownContinue) return
        shownContinue = signature
        rail.removeAllViews()
        if (entries.isEmpty()) return
        rail.addView(text("Continue Watching", 20, true).apply { isAccessibilityHeading = true })
        mediaStrip(entries, false, target = rail) { index -> openViewingEntry(entries[index]) }
    }

    private fun openViewingEntry(entry: MediaEntry) {
        if (!entry.uri.startsWith("orbit-sync://") || entry.playbackIdentity()?.isSeries() == true) {
            openVideo(entry)
        } else resolveViewingEntry(entry)
    }

    private fun resolveViewingEntry(entry: MediaEntry, target: LinearLayout = body) {
        if (!allowDriveEntertainment { resolveViewingEntry(entry, target) }) return
        val identity = entry.playbackIdentity() ?: return
        val feedback = column()
        val catalogue = recentCatalogue.values.toList()
        requestProviders({ scope, providers -> PlaybackLookup(applicationContext, scope, providers, catalogue).openBest(identity) }) { result ->
            val lookup = result.getOrElse(::failedSourceLookup)
            val opened = lookup.opened
            if (opened != null) {
                dismissViewingLookupFeedback()
                playResolved(opened)
            } else if (lookup.outcome == SourceLookupOutcome.CHOOSE_FILE) {
                renderCatalogueSources(feedback, CataloguePlaybackOptions(identity, lookup))
            } else {
                feedback.removeAllViews()
                renderSourceLookupMessage(feedback, lookup) {
                    resolveViewingEntry(entry, feedback.parent as? LinearLayout ?: body)
                }
                renderSourceLookupDetails(feedback, lookup)
            }
        }
        viewingLookupFeedback = feedback
        target.addView(feedback)
        val searchVersion = requestVersion
        feedback.addView(findingSourceRow {
            if (requestVersion == searchVersion) {
                cancelProviderRequest()
            }
        })
    }

    private fun dismissViewingLookupFeedback() {
        viewingLookupFeedback?.let { (it.parent as? ViewGroup)?.removeView(it) }
        viewingLookupFeedback = null
    }

    private fun appendHomeRows(rows: ArrayDeque<() -> Unit>) {
        if (rows.isEmpty()) return
        if ((scrollPositions[renderedRoute] ?: 0) > 0) {
            // The previous scroll offset is only valid after the preceding rows have been measured.
            rows.forEach { it() }
            return
        }
        val target = body
        val anchor = View(this)
        target.addView(anchor, LinearLayout.LayoutParams(-1, dp(16)))
        pendingVisible[anchor] = {
            target.postOnAnimation {
                if (body === target && target.isAttachedToWindow) {
                    target.removeView(anchor)
                    rows.removeFirst().invoke()
                    appendHomeRows(rows)
                }
            }
        }
    }

    private data class StreamAvailability(val tmdb: Boolean, val online: Boolean, val unmetered: Boolean, val checked: Long)

    private fun scheduleStreamRefresh() {
        if (mode != "stream" || page != "home" || !motion.running) return
        root.removeCallbacks(refreshStreamDashboard)
        root.postDelayed(refreshStreamDashboard, 90)
    }

    private fun loadVisibleStreamDashboard() {
        if (mode != "stream" || page != "home" || isDestroyed || !motion.running) return
        if (!homeCacheLoaded) loadStreamCache()
        val status = streamAvailability
        if (status == null || android.os.SystemClock.elapsedRealtime() - status.checked >= 30_000) {
            if (streamAvailabilityLoading) return
            streamAvailabilityLoading = true
            val revision = streamSettingsRevision
            providerExecutor.execute {
                val network = getSystemService(ConnectivityManager::class.java)
                val online = network.activeNetwork != null
                val configured = DirectProviders(applicationContext, RequestScope()).configured(Provider.TMDB)
                val update = StreamAvailability(configured, online, online && !network.isActiveNetworkMetered,
                    android.os.SystemClock.elapsedRealtime())
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    streamAvailabilityLoading = false
                    if (revision == streamSettingsRevision) {
                        streamAvailability = update
                        // Readiness text is only visible before there is a featured or local title.
                        if ((status?.tmdb != update.tmdb || status?.online != update.online) &&
                            homeFeatured.isEmpty() && homeTitles.isEmpty() && homeSeries.isEmpty() && videoEntries().isEmpty()) {
                            scheduleStreamRefresh()
                        }
                    }
                    loadVisibleStreamDashboard()
                }
            }
            return
        }
        val onlineCatalogue = status.tmdb && status.online
        val now = System.currentTimeMillis()
        if (onlineCatalogue && homeCatalogueScope == null && now >= homeCatalogueRefreshAfter) loadHomeCatalogue()
        if (status.unmetered && netflixChartScope == null && now >= netflixChartNextAttempt) loadNetflixChart()
        val entries = videoEntries()
        loadVideoArtwork(entries.take(12), onlineCatalogue)
        if (onlineCatalogue && (homeTitles.isNotEmpty() || homeSeries.isNotEmpty())) {
            val watching = library.recentlyPlayed(entries).asSequence().mapNotNull(MediaEntry::playbackIdentity)
                .filter { it.tmdb != null || it.imdb != null }
                .distinctBy { Triple(it.tmdb, it.imdb, it.isSeries()) }.take(4).toList()
            if (homeCategorySnapshot != watching) loadHomeCategories(watching)
        }
    }

    private fun loadVideoArtwork(entries: List<MediaEntry>, online: Boolean) {
        if (entries.isEmpty()) return
        val key = entries.map(MediaEntry::id) to online
        if (videoArtworkProbe == key) return
        videoArtworkProbe = key
        videoArtworkScope?.cancel()
        val scope = RequestScope().also { videoArtworkScope = it }
        providerExecutor.execute {
            val providers = DirectProviders(applicationContext, scope)
            val loaded = entries.mapNotNull { entry ->
                try { scope.check() } catch (_: CancellationException) { return@execute }
                val slot = "video-art-${entry.id}"
                val cached = streamCache.titles(slot).singleOrNull()
                val item = cached ?: if (online) entry.playbackIdentity()?.let { identity ->
                    runCatching { providers.artworkForVideo(identity) }.getOrNull()?.also {
                        streamCache.save(slot, listOf(it))
                    }
                } else null
                item?.let { entry.id to it }
            }.toMap()
            runOnUiThread {
                if (videoArtworkScope !== scope || isFinishing || isDestroyed) return@runOnUiThread
                val changed = loaded.any { (id, item) -> videoCatalogueArt[id] != item }
                videoCatalogueArt.putAll(loaded)
                if (changed) scheduleStreamRefresh()
            }
        }
    }

    private fun loadStreamCache() {
        homeCacheLoaded = true
        providerExecutor.execute {
            val featured = streamCache.titles("featured")
            val movies = streamCache.titles("movies")
            val series = streamCache.titles("series")
            val ranked = netflixChartStore.cached()
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                if (homeFeatured.isEmpty()) homeFeatured = featured
                if (homeTitles.isEmpty()) homeTitles = movies
                if (homeSeries.isEmpty()) homeSeries = series
                if (netflixRanks == null) netflixRanks = ranked
                if (featured.isNotEmpty() || movies.isNotEmpty() || series.isNotEmpty() || !ranked.isNullOrEmpty()) {
                    scheduleStreamRefresh()
                }
            }
        }
    }

    private fun loadHomeCatalogue() {
        val scope = RequestScope()
        homeCatalogueScope = scope
        homeCatalogueRefreshAfter = System.currentTimeMillis() + 60_000
        fun fetch(read: DirectProviders.() -> List<CatalogueItem>) =
            CompletableFuture.supplyAsync({ runCatching { DirectProviders(this, scope).read() } }, providerExecutor)

        val moviesTask = fetch { discoverCatalogue(false) }
        val seriesTask = fetch { discoverCatalogue(true) }
        val featuredTask = fetch { trendingCatalogue() }
        CompletableFuture.allOf(moviesTask, seriesTask, featuredTask).thenRunAsync({
            val movies = moviesTask.join()
            val series = seriesTask.join()
            val featured = featuredTask.join().getOrDefault(emptyList()).take(5)
            try { scope.check() } catch (_: CancellationException) { return@thenRunAsync }
            movies.getOrNull()?.takeIf(List<CatalogueItem>::isNotEmpty)?.let { streamCache.save("movies", it) }
            series.getOrNull()?.takeIf(List<CatalogueItem>::isNotEmpty)?.let { streamCache.save("series", it) }
            if (featured.isNotEmpty()) streamCache.save("featured", featured)
            runOnUiThread {
                if (homeCatalogueScope !== scope || isDestroyed || isFinishing) return@runOnUiThread
                val oldFeatured = homeFeatured
                val previousError = homeCatalogueError
                val oldMovies = homeTitles
                val oldSeries = homeSeries
                homeCatalogueScope = null
                movies.getOrNull()?.takeIf(List<CatalogueItem>::isNotEmpty)?.let { homeTitles = it }
                series.getOrNull()?.takeIf(List<CatalogueItem>::isNotEmpty)?.let { homeSeries = it }
                if (featured.isNotEmpty()) homeFeatured = featured
                homeCatalogueError = if (movies.isFailure && series.isFailure)
                    movies.exceptionOrNull()?.let(::failureMessage).orEmpty() else ""
                if (movies.isSuccess && series.isSuccess) homeCatalogueRefreshAfter = System.currentTimeMillis() + 15 * 60_000
                val changed = oldMovies != homeTitles || oldSeries != homeSeries || oldFeatured != homeFeatured
                if (changed) homeCategorySnapshot = null
                val emptyCatalogue = homeTitles.isEmpty() && homeSeries.isEmpty() && homeFeatured.isEmpty()
                if (changed || emptyCatalogue || previousError != homeCatalogueError) scheduleStreamRefresh()
            }
        }, providerExecutor).exceptionally { error ->
            android.util.Log.e("OrbitHome", "Home catalogue refresh failed", error)
            null
        }
    }

    private fun VideoIdentity.isSeries() = season != null || episode != null || seasons.isNotEmpty()

    private fun loadHomeCategories(history: List<VideoIdentity>) {
        homeCategoryScope?.cancel()
        val scope = RequestScope().also { homeCategoryScope = it }
        homeCategorySnapshot = history
        val candidates = (0 until maxOf(homeTitles.size, homeSeries.size)).flatMap { index ->
            listOfNotNull(homeTitles.getOrNull(index), homeSeries.getOrNull(index))
        }
        providerExecutor.execute {
            val providers = DirectProviders(this, scope)
            val genres = listOf(false, true).flatMap { series ->
                runCatching { providers.catalogueGenres(series) }.getOrDefault(emptyList())
            }
            val viewing = history.mapNotNull { identity ->
                try { scope.check() } catch (_: CancellationException) { return@execute }
                val candidate = candidates.firstOrNull { it.id == identity.tmdb && it.series == identity.isSeries() }
                val ids = candidate?.genreIds?.takeIf(Set<Int>::isNotEmpty)
                    ?: runCatching { providers.catalogueGenresFor(identity) }.getOrDefault(emptySet())
                ids.takeIf(Set<Int>::isNotEmpty)?.let { identity.isSeries() to it }
            }
            val recommended = recommendationGenres(genres, viewing, candidates)
            runOnUiThread {
                if (homeCategoryScope !== scope || isDestroyed || isFinishing) return@runOnUiThread
                homeCategories = recommended
                homeCategoriesPersonalized = viewing.isNotEmpty()
                scheduleStreamRefresh()
            }
            if (!providers.configured(Provider.IMDB)) return@execute
            val watched = history.mapNotNull { id -> id.tmdb?.let { id.isSeries() to it } }.toSet()
            val watchedImdb = history.mapNotNull(VideoIdentity::imdb).toSet()
            val picked = candidates.filterNot { (it.series to it.id) in watched }
                .sortedByDescending { candidate ->
                    viewing.filter { it.first == candidate.series }.sumOf { it.second.intersect(candidate.genreIds).size }
                }.take(6)
            val verifiedIds = picked.mapNotNull { item ->
                try { scope.check() } catch (_: CancellationException) { return@execute }
                val id = runCatching { providers.catalogueImdbId(item) }.getOrNull()
                id?.takeUnless(watchedImdb::contains)?.let { item to it }
            }
            val scores = runCatching { providers.imdbRatings(verifiedIds.map { it.second }) }.getOrDefault(emptyMap())
            val rated = verifiedIds.mapNotNull { (item, id) -> scores[id]?.let { item to it } }
                .sortedByDescending { it.second }.toMap()
            runOnUiThread {
                if (homeCategoryScope !== scope || isDestroyed || isFinishing) return@runOnUiThread
                homeImdbRatings = rated
                if (rated.isNotEmpty()) scheduleStreamRefresh()
            }
        }
    }

    private fun loadNetflixChart() {
        val scope = RequestScope().also { netflixChartScope = it }
        netflixChartNextAttempt = System.currentTimeMillis() + 15 * 60_000
        providerExecutor.execute {
            val result = runCatching { NetflixChart(this, scope).refresh() }.getOrNull()
            runOnUiThread {
                if (netflixChartScope !== scope || isDestroyed || isFinishing) return@runOnUiThread
                netflixChartScope = null
                if (result != null && result != netflixRanks) {
                    netflixRanks = result
                    scheduleStreamRefresh()
                }
            }
        }
    }

    private fun resetHomeCatalogue() {
        streamSettingsRevision++
        streamAvailability = null
        videoArtworkScope?.cancel()
        videoArtworkScope = null
        videoArtworkProbe = null
        homeCatalogueScope?.cancel()
        homeCatalogueScope = null
        homeCatalogueRefreshAfter = 0L
        homeTitles = emptyList()
        homeSeries = emptyList()
        homeFeatured = emptyList()
        homeCatalogueError = ""
        homeCategoryScope?.cancel()
        homeCategoryScope = null
        homeCategorySnapshot = null
        homeCategories = emptyList()
        homeCategoriesPersonalized = false
        homeImdbRatings = emptyMap()
    }

    private fun surfacePanel() = column().apply {
        setPadding(dp(16), dp(16), dp(16), dp(14))
        background = pill(navTint(liveAccent), OrbitStyle.divider, 18)
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) }
    }

    private fun featuredTitles(items: List<CatalogueItem>) {
        val position = text("", 13).apply { gravity = Gravity.CENTER; setTextColor(muted) }
        val strip = row()
        val pageWidth = dp(resources.configuration.screenWidthDp)
        val pageHeight = streamHeroHeight()
        val slots = List(items.size) {
            FrameLayout(this).also { strip.addView(it, LinearLayout.LayoutParams(pageWidth, pageHeight)) }
        }
        fun showCard(index: Int) {
            val slot = slots[index]
            if (slot.childCount != 0) return
            pendingVisible.remove(slot)
            val item = items[index]
            val card = streamHero(catalogueImage(item, item.backdrop == null), item.title,
                catalogueMeta(item), item.description) { featuredIndex = index; openCatalogue(item) }
            slot.addView(card, FrameLayout.LayoutParams(-1, -1))
        }
        val rail = FeaturedRail(this, items.size) { index ->
            showCard(index)
            featuredIndex = index
            position.text = "${index + 1} / ${items.size}"
        }
        rail.addView(strip)
        body.addView(rail, LinearLayout.LayoutParams(-1, -2))
        rail.restore(featuredIndex.coerceIn(items.indices))
        slots.forEachIndexed { index, slot ->
            if (slot.childCount == 0) pendingVisible[slot] = {
                slot.post { if (slot.isAttachedToWindow) showCard(index) }
            }
        }
        if (items.size < 2) return
        body.addView(row().apply {
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
            addView(iconAction("Previous featured title", OrbitStyle.back) {
                rail.goTo((featuredIndex + items.size - 1) % items.size)
            })
            addView(position, LinearLayout.LayoutParams(dp(48), -2))
            addView(iconAction("Next featured title", OrbitStyle.back) {
                rail.goTo((featuredIndex + 1) % items.size)
            }.apply { rotation = 180f })
        })
    }

    private fun streamHero(
        image: ImageView, title: String, metadata: String, description: String, details: () -> Unit,
    ): FrameLayout {
        val hero = FrameLayout(this).apply {
            background = pill(OrbitStyle.surface, radius = 14)
            clipToOutline = true
            addView(image, FrameLayout.LayoutParams(-1, -1))
            addView(View(this@MainActivity).apply {
                background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(0x00000000, 0x26000000, 0xf5101014.toInt()))
            }, FrameLayout.LayoutParams(-1, -1))
        }
        val content = column().apply {
            setPadding(dp(16), dp(14), dp(16), dp(15))
            addView(text(title, 30, true).apply {
                minHeight = dp(44)
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
                contentDescription = title
                defaultFocusHighlightEnabled = false
                configureClickable(this, details)
            })
            if (metadata.isNotBlank()) addView(text(metadata, 13).apply { setPadding(0, dp(6), 0, dp(7)) })
            if (description.isNotBlank()) addView(text(description, 14).apply {
                maxLines = 3
                ellipsize = android.text.TextUtils.TruncateAt.END
                setPadding(0, dp(5), 0, dp(9))
            })
        }
        hero.addView(content, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        hero.layoutParams = FrameLayout.LayoutParams(-1, streamHeroHeight())
        return hero
    }

    private fun streamHeroHeight(): Int {
        val height = resources.configuration.screenHeightDp
        return dp(if (resources.configuration.screenWidthDp < 620) (height * .61f).toInt().coerceIn(260, 500)
            else (height * .68f).toInt().coerceIn(230, 455))
    }

    private fun catalogueMeta(item: CatalogueItem): String =
        listOfNotNull(item.year?.toString(), if (item.series) "Series" else "Movie").joinToString(" · ")

    private fun horizontalCatalogue(key: String): LinearLayout {
        val horizontal = android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val list = row()
        horizontal.addView(list)
        body.addView(horizontal)
        rememberRail(horizontal, key)
        return list
    }

    private fun rememberRail(view: android.widget.HorizontalScrollView, key: String) {
        val route = "$renderedRoute:rail:$key"
        val previous = scrollPositions[route] ?: 0
        var restoring = previous > 0
        view.setOnScrollChangeListener { _, x, _, _, _ ->
            if (!restoring) scrollPositions[route] = x
        }
        if (restoring) view.post {
            if (view.isAttachedToWindow) view.scrollTo(previous, 0)
            restoring = false
        }
    }

    private fun catalogueStrip(items: List<CatalogueItem>, ratings: Map<CatalogueItem, Double> = emptyMap()) {
        val list = horizontalCatalogue(if (ratings.isNotEmpty()) "ratings" else if (items.firstOrNull()?.series == true) "series" else "movies")
        val width = (resources.configuration.screenWidthDp / 4).coerceIn(104, 152)
        items.forEach { item ->
            val score = ratings[item]?.let { String.format(java.util.Locale.getDefault(), "IMDb %.1f", it) }
            list.addView(catalogueTile(item, width, score), LinearLayout.LayoutParams(dp(width), -2).apply { marginEnd = dp(10) })
        }
    }

    private fun catalogueTile(item: CatalogueItem, width: Int, score: String? = null) = column().apply {
        contentDescription = listOfNotNull(item.title, score).joinToString(", ")
        addView(catalogueImage(item, true, width), LinearLayout.LayoutParams(-1, dp(width * 3 / 2)))
        addView(text(item.title, 14, true).apply {
            setPadding(0, dp(6), 0, dp(2))
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        })
        addView(text(listOfNotNull(catalogueMeta(item), score).joinToString(" · "), 12).apply { setTextColor(muted) })
        configureClickable(this, { openCatalogue(item) })
    }

    private fun netflixChartRow() {
        val chart = netflixRanks.orEmpty()
        val ranked = chart.filter { it.series == netflixChartSeries }.ifEmpty { chart }
        heading("Netflix Top 10", 20)
        val date = ranked.first().week.format(java.time.format.DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM))
        body.addView(text("United States · Week ending $date", 13).apply { setTextColor(muted) })
        if (chart.any(NetflixRank::series) && chart.any { !it.series }) body.addView(row().apply {
            addView(action("Movies", !netflixChartSeries) { netflixChartSeries = false; render() })
            addView(action("TV Shows", netflixChartSeries) { netflixChartSeries = true; render() })
        })
        val list = horizontalCatalogue("netflix-${ranked.first().series}")
        pendingVisible[list] = { loadNetflixMetadata(ranked) }
        val width = (resources.configuration.screenWidthDp / 3).coerceIn(142, 192)
        ranked.forEach { item ->
            val card = column().apply {
                setPadding(dp(8), dp(8), dp(8), dp(10))
                contentDescription = listOfNotNull("Rank ${item.rank}", item.title, item.season).joinToString(", ")
                val match = netflixMatches[item]?.singleOrNull()
                addView(if (match == null) artworkView(OrbitStyle.film) else catalogueImage(match, true, width - 16),
                    LinearLayout.LayoutParams(-1, dp((width - 16) * 3 / 2)))
                addView(text("#${item.rank}", 19, true).apply {
                    followAccentText()
                })
                addView(text(item.title, 15, true))
                item.season?.takeUnless { it == item.title }?.let { season ->
                    addView(text(season, 12).apply {
                        setTextColor(muted)
                    })
                }
                val fill = configureClickable(this, { openRankedTitle(item) }, navTint(liveAccent))
                liveColors.add { fill.setColor(navTint(it)) }
            }
            list.addView(card, LinearLayout.LayoutParams(dp(width), -1).apply { marginEnd = dp(10) })
        }
    }

    private fun netflixMetadata(rank: NetflixRank, providers: DirectProviders, online: Boolean): List<CatalogueItem> {
        val slot = "netflix-${rank.series}-${rank.rank}"
        val revision = rank.metadataRevision
        val stored = streamCache.titles(slot, revision)
        if (stored.isNotEmpty() || !online) return stored
        return providers.rankedCatalogue(rank).also {
            if (it.isNotEmpty()) streamCache.save(slot, it, revision)
        }
    }

    private fun loadNetflixMetadata(ranks: List<NetflixRank>) {
        val online = streamAvailability?.let { it.tmdb && it.online } == true
        val key = "${ranks.first().week}:${ranks.first().series}:$online"
        if (netflixMetadataKey == key) return
        netflixMetadataKey = key
        netflixMetadataScope?.cancel()
        val scope = RequestScope().also { netflixMetadataScope = it }
        providerExecutor.execute {
            val providers = DirectProviders(this, scope)
            val discovered = mutableMapOf<NetflixRank, List<CatalogueItem>>()
            for (rank in ranks) {
                try { scope.check() } catch (_: CancellationException) { return@execute }
                val items = runCatching { netflixMetadata(rank, providers, online) }.getOrDefault(emptyList())
                if (items.isNotEmpty()) discovered[rank] = items
            }
            runOnUiThread {
                if (netflixMetadataScope !== scope || isDestroyed || isFinishing) return@runOnUiThread
                val changed = discovered.any { (rank, matches) -> netflixMatches[rank] != matches }
                netflixMatches.putAll(discovered)
                if (changed) scheduleStreamRefresh()
            }
        }
    }

    private fun openRankedTitle(rank: NetflixRank) {
        val season = rank.season?.let { Regex("""\bSeason\s+(\d+)\b""", RegexOption.IGNORE_CASE)
            .find(it)?.groupValues?.get(1)?.toIntOrNull() }
        netflixMatches[rank]?.singleOrNull()?.let { openCatalogue(it, season, "home"); return }
        rankedTitle = rank
        rankedLoading = true
        rankedError = ""
        show("netflix-title")
        requestProviders({ _, providers ->
            netflixMetadata(rank, providers, networkAvailable() && providers.configured(Provider.TMDB))
        }) { result ->
            rankedLoading = false
            rankedError = result.exceptionOrNull()?.let(::failureMessage).orEmpty()
            val matches = result.getOrDefault(emptyList())
            netflixMatches[rank] = matches
            val match = matches.singleOrNull()
            if (match != null) openCatalogue(match, season, "home") else render()
        }
    }

    private fun netflixTitlePage() {
        val rank = rankedTitle ?: return
        mediaDetailsHeader(artworkView(OrbitStyle.film), rank.title,
            listOfNotNull("Netflix Top 10", rank.season).joinToString(" · "), "") { show("home") }
        val matches = netflixMatches[rank].orEmpty()
        when {
            rankedLoading -> paragraph("Checking catalogue details…")
            matches.isNotEmpty() -> {
                heading("Choose the matching title", 19)
                matches.forEach { item ->
                    body.addView(mediaRow(item.title, catalogueMeta(item), catalogueImage(item, true, 48)) {
                        val season = rank.season?.let { Regex("""\bSeason\s+(\d+)\b""", RegexOption.IGNORE_CASE)
                            .find(it)?.groupValues?.get(1)?.toIntOrNull() }
                        openCatalogue(item, season, "netflix-title")
                    })
                }
            }
            else -> {
                paragraph(rankedError.ifBlank { "Catalogue details are unavailable for this title." })
                body.addView(action("Retry") { openRankedTitle(rank) })
            }
        }
    }

    private fun watchlistPage() {
        heading("Watchlist")
        shownWatchlist = watching.visible().filter { it.identity.listEntry }
        val entries = videoEntries().filter { library.selected("watchlist", it) }
        val saved = shownWatchlist.filter { it.status == "saved" }
        val remote = saved.mapNotNull { record ->
            val video = record.identity.video
            video.tmdb?.let { CatalogueItem(it, record.identity.kind == "saved-series", video.title, "", null, null) }
        }
        val titles = (streamCache.titles("saved-titles").filter { catalogueSaved(it) } + remote).distinctBy(CatalogueItem::route)
        titles.forEach { item ->
            body.addView(mediaRow(item.title, catalogueMeta(item), catalogueImage(item, true, 48)) { openCatalogue(item) })
        }
        val unmatched = syncedEntries(saved.filter { it.identity.video.tmdb == null }).filter {
            it.uri.startsWith("orbit-sync://")
        }
        val unmatchedSeries = saved.filter { it.identity.kind == "saved-series" && it.identity.video.tmdb == null }
            .mapTo(hashSetOf()) { "orbit-sync://video/" + Uri.encode(it.key) }
        unmatched.forEach { item ->
            body.addView(mediaRow(item.title, "Saved", artwork(item)) {
                if (item.uri in unmatchedSeries) openVideoEntry(item, true)
                else openViewingEntry(item)
            })
        }
        if (entries.isNotEmpty()) mediaRows(body, entries)
        if (entries.isEmpty() && titles.isEmpty() && unmatched.isEmpty()) {
            val panel = surfacePanel()
            panel.addView(ImageView(this).apply {
                setImageDrawable(OrbitIcon(OrbitStyle.bookmark, dp(23), liveAccent))
            }, LinearLayout.LayoutParams(dp(28), dp(30)))
            panel.addView(text("Your saved movies and series will appear here.", 15))
            panel.addView(action("Browse titles") { show("home") })
            body.addView(panel)
        }
        body.addView(settingsGlass().divider(), LinearLayout.LayoutParams(-1, dp(1)).apply {
            topMargin = dp(14)
            bottomMargin = dp(9)
        })
        heading("Library actions", 15)
        body.addView(iconLabelAction("Open a video", OrbitStyle.film) { pick(false) })
    }

    private fun iconLabelAction(label: String, icon: String, primary: Boolean = false, rounded: Boolean = false,
                                click: () -> Unit) =
        action(label, primary, if (rounded) 24 else 11, click).apply {
            setIconLabel(label, icon, primary)
            setPadding(dp(12), dp(6), dp(12), dp(6))
        }

    private fun TextView.setIconLabel(label: String, icon: String, primary: Boolean) {
        val graphic = OrbitIcon(icon, dp(16), if (primary) OrbitStyle.accentActionText else OrbitStyle.text)
        graphic.setBounds(0, 0, dp(16), dp(16))
        text = android.text.SpannableString("\uFFFC  $label").apply {
            setSpan(android.text.style.ImageSpan(graphic, android.text.style.DynamicDrawableSpan.ALIGN_CENTER),
                0, 1, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        contentDescription = label
    }

    private fun detailPlayLabel(entry: MediaEntry, progress: Long) =
        if (progress > 0 && !library.watched(entry)) "Resume" else "Play"

    private fun videoFileMeta(entry: MediaEntry): String {
        val name = entry.originalName.ifBlank { entry.uri.substringAfterLast('/') }
        return listOfNotNull(
            if (TorBoxRef.parse(entry.uri) == null) "On this device".takeUnless { entry.uri.startsWith("https://") } else "TorBox",
            name.substringAfterLast('.', "").takeIf { it.length in 2..5 && it.all(Char::isLetterOrDigit) }
                ?.uppercase(java.util.Locale.ROOT),
        ).joinToString(" · ")
    }

    private fun openVideo(entry: MediaEntry) {
        openVideoEntry(entry, entry.playbackIdentity()?.isSeries() == true)
    }

    private fun openVideoEntry(entry: MediaEntry, series: Boolean) {
        if (entry.uri.startsWith("orbit-sync://") && !series) {
            resolveViewingEntry(entry)
            return
        }
        selectedVideo = entry
        selectedVideoIsSeries = series
        restoredSavedSeriesSeason = null
        catalogueSources = null
        detailReturn = page
        show("details")
    }

    private fun mediaStrip(entries: List<MediaEntry>, music: Boolean,
                           rail: String = if (music) "recent-music" else "continue-watching",
                           title: (MediaEntry) -> String = MediaEntry::title, tileWidth: Int? = null, target: LinearLayout = body,
                           click: (Int) -> Unit) {
        val horizontal = android.widget.HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
        }
        val tracks = row()
        horizontal.addView(tracks)
        val width = tileWidth ?: if (music) {
            if (wideMusicShell()) 146 else ((resources.configuration.screenWidthDp - 48) / 2).coerceIn(110, 240)
        } else (resources.configuration.screenWidthDp * .54f).toInt().coerceIn(110, 210)
        entries.forEachIndexed { index, entry ->
            val tile = column().apply {
                contentDescription = title(entry)
                configureClickable(this, { click(index) })
            }
            tile.addView(artwork(entry), LinearLayout.LayoutParams(-1, dp(if (music) width else (width * .56f).toInt())))
            tile.addView(text(title(entry), 14, true).apply {
                setPadding(dp(2), dp(5), dp(2), 0)
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            if (entry.artist.isNotBlank()) tile.addView(text(entry.artist, 12).apply {
                setTextColor(muted)
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }) else if (!music && library.progress(entry) > 0) tile.addView(text("Resume at ${formatTime(library.progress(entry).toInt())}", 12)
                .apply { setTextColor(muted) })
            tracks.addView(tile, LinearLayout.LayoutParams(dp(width), -2).apply { marginEnd = dp(9) })
        }
        target.addView(horizontal)
        rememberRail(horizontal, rail)
    }

    private fun openDiscovery(series: Boolean, genre: CatalogueGenre? = null) {
        if (!allowDriveEntertainment { openDiscovery(series, genre) }) return
        discoverySeries = series
        discoveryGenre = genre
        discovery = null
        discoveryError = ""
        discoveryLoading = DirectProviders(this, RequestScope()).configured(Provider.TMDB)
        show("browse")
        if (!discoveryLoading) return
        requestProviders({ _, providers -> providers.discoverCatalogue(series, genre?.id) }) { result ->
            discovery = result.getOrNull()
            discoveryError = result.exceptionOrNull()?.let(::failureMessage).orEmpty()
            discoveryLoading = false
            render()
        }
    }

    private fun browsePage() {
        heading(discoveryGenre?.name ?: "Catalogue")
        body.addView(row().apply {
            addView(action("Movies", !discoverySeries) { openDiscovery(false) }, weighted())
            addView(action("TV Shows", discoverySeries) { openDiscovery(true) }, weighted())
        })
        val items = discovery
        when {
            discoveryLoading -> paragraph("Loading titles…")
            discoveryError.isNotBlank() -> {
                paragraph(discoveryError)
                body.addView(action("Retry") { openDiscovery(discoverySeries, discoveryGenre) })
            }
            items == null -> {
                paragraph("Connect TMDB to browse movies and series.")
                body.addView(action("Configure TMDB") { providerDialog(Provider.TMDB) })
            }
            items.isEmpty() -> paragraph("No titles available.")
            else -> {
                val screenWidth = resources.configuration.screenWidthDp
                val contentWidth = (if (screenWidth > 780) 744 else screenWidth) - 36
                val columns = (contentWidth / 129).coerceIn(2, 5)
                val width = (contentWidth - (columns - 1) * 10) / columns
                for (batch in items.chunked(columns)) body.addView(row().apply {
                    setPadding(0, dp(4), 0, dp(10))
                    batch.forEachIndexed { index, item ->
                        addView(catalogueTile(item, width), LinearLayout.LayoutParams(0, -2, 1f).apply {
                            marginEnd = if (index < columns - 1) dp(10) else 0
                        })
                    }
                    for (index in batch.size until columns) {
                        addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f).apply {
                            marginEnd = if (index < columns - 1) dp(10) else 0
                        })
                    }
                })
            }
        }
    }

    private fun addVideoLink() {
        val form = column().apply { setPadding(dp(20), 0, dp(20), 0) }
        val title = field("Title")
        val url = field("HTTPS video URL").apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI }
        form.addView(title)
        form.addView(url)
        val dialog = AlertDialog.Builder(this).setTitle("Add a video link").setView(form)
            .setNegativeButton("Cancel", null).setPositiveButton("Add", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val source = Uri.parse(url.text.toString().trim())
                if (source.scheme != "https" || source.host.isNullOrBlank() || source.userInfo != null) {
                    url.error = "Enter a direct HTTPS video URL."
                    return@setOnClickListener
                }
                val entry = MediaEntry(source.toString(), title.text.toString().trim().ifBlank { source.host.orEmpty() }, false)
                library.add(listOf(entry))
                importedItems = library.entries()
                dialog.dismiss()
                show("home")
            }
        }
        dialog.showOrbitDialog()
    }

    private fun collection(title: String, entries: List<MediaEntry>) {
        heading(title)
        if (entries.isEmpty()) {
            paragraph("No items here yet.")
        } else mediaRows(body, entries)
    }

    private fun musicLibrary() {
        val songs = musicEntries()
        val glass = settingsGlass()
        if (drivingLayout) heading("Library") else {
            body.addView(row().apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), 0, dp(6), 0)
                addView(column().apply {
                    addView(text("Library", 32, true).apply { isAccessibilityHeading = true })
                    if (songs.isNotEmpty()) addView(iconLabelAction("Shuffle play", OrbitStyle.shuffle, true, rounded = true) {
                        playSongs(songs.shuffled())
                    })
                }, LinearLayout.LayoutParams(0, -2, 1f))
                val orbSize = if (resources.configuration.screenWidthDp >= 560) dp(118) else dp(86)
                addView(View(this@MainActivity).apply {
                    motion.orbSlot = this
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(orbSize, orbSize))
            })
        }
        if (!wideMusicShell()) {
            listOf(
                Triple("Albums", OrbitStyle.album, "albums"), Triple("Artists", OrbitStyle.profile, "artists"),
                Triple("Playlists", OrbitStyle.playlist, "playlists"), Triple("Favorites", OrbitStyle.favorite, "favorites"),
            ).chunked(2).forEach { destinations ->
                body.addView(glass.row().apply {
                    destinations.forEach { (label, icon, route) ->
                        addView(glass.command(label, icon, outlined = true) { show(route) }, weighted())
                    }
                })
            }
        }
        val order = settings.getString("library-sort", "Title")
        glass.option(body, "Sort tracks", order.orEmpty()) { anchor ->
            val menuGlass = SettingsGlass(this, liveAccent)
            menuGlass.popup(anchor, "Sort tracks", preserveScroll = true, animate = !reducedMotion) { panel, menu ->
                listOf("Title", "Artist", "Recently played").forEach { choice ->
                    panel.addView(menuGlass.command(choice, selected = choice == order) {
                        settings.edit().putString("library-sort", choice).apply()
                        menu.dismiss()
                        render()
                    })
                }
            }
        }
        if (songs.isNotEmpty()) body.addView(glass.command("Recently played", SettingsGlass.history) { show("recent") })
        val sorted = when (order) {
            "Artist" -> sortedMusic.getOrPut("Artist") { songs.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.artist }) }
            "Recently played" -> (library.recentlyPlayed(songs) + songs).distinctBy { it.id }
            else -> sortedMusic.getOrPut("Title") { songs.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title }) }
        }
        if (songs.isEmpty()) paragraph("Add audio files to start your library.")
        mediaRows(body, sorted)
    }

    private fun groupKey(entry: MediaEntry, kind: String) =
        if (kind == "albums") entry.album.ifBlank { "Unknown album" } + "\u0001" + entry.artist
        else entry.artist.ifBlank { "Unknown artist" }

    private fun groups(title: String, kind: String) {
        heading(title)
        val groups = musicEntries().groupBy { groupKey(it, kind) }.entries
            .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.key })
        if (groups.isEmpty()) {
            paragraph("Add music to see collections here.")
            return
        }
        val available = resources.configuration.screenWidthDp - (if (wideMusicShell()) 224 else 36)
        val columns = (available / 150).coerceIn(2, 5)
        val size = (available - (columns - 1) * 12) / columns
        val limit = rowLimits[renderedRoute.orEmpty()] ?: 48
        for (batch in groups.take(limit).chunked(columns)) body.addView(row().apply {
            gravity = Gravity.TOP
            batch.forEachIndexed { index, (key, tracks) ->
                val name = key.substringBefore('\u0001')
                val creator = tracks.first().artist
                val tile = column().apply {
                    contentDescription = listOf(name, creator.takeIf { kind == "albums" }).filterNotNull()
                        .filter(String::isNotBlank).joinToString(" · ")
                    configureClickable(this, {
                        selectedGroup = key
                        groupRoute = kind
                        show("group")
                    })
                    addView(artwork(tracks.first()), LinearLayout.LayoutParams(-1, dp(size)))
                    addView(text(name, 15, true).apply {
                        setPadding(0, dp(5), 0, 0)
                        maxLines = 2
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    })
                    if (kind == "albums" && creator.isNotBlank()) addView(text(creator, 12).apply {
                        setTextColor(muted)
                        setSingleLine()
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    })
                }
                addView(tile, LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (index < columns - 1) marginEnd = dp(12)
                })
            }
            for (index in batch.size until columns) addView(View(this@MainActivity),
                LinearLayout.LayoutParams(0, 1, 1f).apply { if (index < columns - 1) marginEnd = dp(12) })
        }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(13) })
        if (limit < groups.size) body.addView(action("Show more $title") {
            renderedRoute?.let { rowLimits[it] = limit + 48 }
            render()
        })
    }

    private fun groupDetails() {
        val tracks = musicEntries().filter { groupKey(it, groupRoute) == selectedGroup }
        body.addView(action("Back") { show(groupRoute) })
        heading(selectedGroup.substringBefore('\u0001').ifBlank { "Collection" })
        if (groupRoute == "albums") tracks.firstOrNull()?.let { entry ->
            body.addView(artwork(entry), LinearLayout.LayoutParams(dp(118), dp(118)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            })
        }
        playCollection(tracks)
        mediaRows(body, tracks)
    }

    private fun playCollection(entries: List<MediaEntry>) {
        if (entries.isEmpty()) return
        body.addView(row().apply {
            addView(action("Play all", true) { playSongs(entries) }, weighted())
            addView(action("Shuffle play") { playSongs(entries.shuffled()) }, weighted())
        })
    }

    private fun playlistList() {
        heading("Playlists")
        val glass = settingsGlass()
        body.addView(glass.command("New playlist", OrbitStyle.playlist, outlined = true) { editPlaylistName(null) })
        val items = library.playlists()
        if (items.isEmpty()) paragraph("Create a playlist or add a track from your library.")
        for (item in items) {
            val count = item.tracks.size
            body.addView(glass.command(item.name, OrbitStyle.playlist, "$count ${if (count == 1) "track" else "tracks"}",
                trailing = SettingsGlass.chevron) { playlistId = item.id; show("playlist") })
        }
    }

    private fun editPlaylistName(playlist: MusicPlaylist?, track: MediaEntry? = null) {
        val name = field("Playlist name").apply {
            setSingleLine()
            setText(playlist?.name.orEmpty())
            filters = arrayOf(android.text.InputFilter.LengthFilter(80))
        }
        val dialog = AlertDialog.Builder(this).setTitle(if (playlist == null) "New playlist" else "Rename playlist")
            .setView(name).setNegativeButton("Cancel", null).setPositiveButton("Save", null).create()
        dialog.setOnShowListener {
            name.requestFocus()
            if (playlist != null) name.selectAll()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val value = name.text.toString().trim()
                if (value.isEmpty()) {
                    name.error = "Enter a playlist name"
                } else {
                    if (playlist == null) playlistId = library.createPlaylist(value, track?.id).id
                    else library.changePlaylist(playlist.id) { it.copy(name = value) }
                    dialog.dismiss()
                    show("playlist")
                }
            }
        }
        dialog.showOrbitDialog()
    }

    private fun playlistDetails() {
        val item = library.playlists().firstOrNull { it.id == playlistId } ?: return
        val byId = musicEntries().associateBy { it.id }
        val songs = item.tracks.mapNotNull(byId::get)
        body.addView(action("Back") { show("playlists") })
        heading(item.name)
        playCollection(songs)
        body.addView(action("Edit playlist") {
            AlertDialog.Builder(this).setTitle(item.name)
                .setItems(arrayOf("Rename playlist", "Delete playlist")) { _, which ->
                    if (which == 0) editPlaylistName(item)
                    else AlertDialog.Builder(this).setTitle("Delete playlist?")
                        .setMessage("Your music files will be kept.")
                        .setNegativeButton("Cancel", null)
                        .setPositiveButton("Delete") { _, _ ->
                            library.changePlaylist(item.id) { null }
                            show("playlists")
                        }.showOrbitDialog()
                }.showOrbitDialog()
        })
        if (songs.isEmpty()) paragraph("Add tracks from your library.")
        mediaRows(body, songs, item)
    }

    private fun trackOptions(track: MediaEntry, playlist: MusicPlaylist?, fromPlayer: Boolean = false) {
        val options = linkedMapOf<String, () -> Unit>()
        if (fromPlayer) {
            options["Track information"] = {
                AlertDialog.Builder(this).setTitle(track.title)
                    .setMessage(listOf(track.artist, track.album).filter(String::isNotBlank).joinToString("\n"))
                    .setPositiveButton("Done", null).showOrbitDialog()
            }
        } else options["Add to queue"] = { audio?.enqueue(track); Unit }
        options["Add to playlist"] = {
            val lists = library.playlists()
            AlertDialog.Builder(this).setTitle("Add to playlist")
                .setItems((lists.map { it.name } + "New playlist").toTypedArray()) { _, which ->
                    val destination = lists.getOrNull(which)
                    if (destination == null) editPlaylistName(null, track)
                    else {
                        library.changePlaylist(destination.id) { it.copy(tracks = (it.tracks + track.id).distinct()) }
                        android.widget.Toast.makeText(this, "Saved to ${destination.name}", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }.showOrbitDialog()
        }
        if (playlist != null) {
            val index = playlist.tracks.indexOf(track.id)
            if (index > 0) options["Move up"] = { reorderTrack(playlist.id, track.id, -1) }
            if (index in 0 until playlist.tracks.lastIndex) options["Move down"] = { reorderTrack(playlist.id, track.id, 1) }
            options["Remove from playlist"] = {
                library.changePlaylist(playlist.id) { it.copy(tracks = it.tracks - track.id) }
                render()
            }
        }
        AlertDialog.Builder(this).setTitle(track.title).setItems(options.keys.toTypedArray()) { _, which ->
            options.values.elementAt(which).invoke()
        }.showOrbitDialog()
    }

    private fun reorderTrack(playlist: String, track: String, direction: Int) {
        library.changePlaylist(playlist) {
            val from = it.tracks.indexOf(track)
            it.copy(tracks = movedItem(it.tracks, from, from + direction))
        }
        render()
    }

    private fun search() {
        val streaming = mode == "stream"
        val query = field(if (streaming) "Search movies and shows" else "Search songs or artists")
        val suggestions = column()
        val remote = column()
        val autoSearch = object : Runnable {
            override fun run() {
                if (!query.isAttachedToWindow || query.text.toString().trim().length !in 2..160) return
                if (android.view.inputmethod.BaseInputConnection.getComposingSpanStart(query.text) >= 0) {
                    if (query.hasFocus()) query.postDelayed(this, 350)
                    return
                }
                searchCatalogue(query.text.toString(), remote, suggestions, hideKeyboard = false)
            }
        }
        query.setSingleLine()
        if (drivingLayout) query.textSize = 21f
        query.imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH
        query.background = null
        query.setPadding(dp(2), dp(8), dp(2), dp(8))
        val clear = iconAction("Clear search", OrbitStyle.close) { query.text.clear() }
        fun submitMusic() {
            val term = query.text.toString().trim()
            rememberDriveSearch(term)
            if (term.length in 2..2048) searchDeviceMusic(term, remote)
            else query.requestFocus()
        }
        (floatingSearchBar ?: body).addView(row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(iconAction("Close search", OrbitStyle.back) {
                getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                    .hideSoftInputFromWindow(query.windowToken, 0)
                show("home")
            }.apply {
                background = pill(0x6017201d, 0x4dffffff, 24)
            }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(9) })
            val liveField = floatingSearchBar != null
            val outline = if (liveField) pill(Color.TRANSPARENT, radius = 16)
                else orbitGlassMaterial.fallbackSurface(this@MainActivity, GlassRole.INPUT, liveAccent)
            val searchControls = row().apply {
                gravity = Gravity.CENTER_VERTICAL
                background = outline
            }
            query.setOnFocusChangeListener { _, focused ->
                outline.setStroke(if (focused) dp(2) else dp(1), if (focused) liveAccent
                    else if (liveField) Color.TRANSPARENT else 0x48ffffff)
            }
            searchControls.addView(iconAction(if (streaming) "Search catalogue" else "Search YouTube", OrbitStyle.search) {
                query.removeCallbacks(autoSearch)
                if (streaming && query.text.toString().trim().length >= 2) searchCatalogue(query.text.toString(), remote, suggestions)
                else if (!streaming && query.text.toString().trim().length >= 2) submitMusic()
                else {
                    query.requestFocus()
                    getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                        .showSoftInput(query, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT)
                }
            })
            searchControls.addView(query, LinearLayout.LayoutParams(0, dp(if (drivingLayout) 59 else 50), 1f))
            searchControls.addView(clear)
            addView(searchControls, LinearLayout.LayoutParams(0, -2, 1f))
            if (liveField) root.inputSurface(searchControls)
        })
        query.setOnEditorActionListener { _, event, _ ->
            if (event != android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH) false else {
                query.removeCallbacks(autoSearch)
                if (streaming && query.text.toString().trim().length >= 2) searchCatalogue(query.text.toString(), remote, suggestions)
                else if (!streaming) submitMusic()
                true
            }
        }
        if (drivingLayout) driveSearchTools(query) {
            if (streaming) {
                val term = query.text.toString().trim()
                rememberDriveSearch(term)
                if (term.length >= 2) searchCatalogue(term, remote, suggestions)
            } else submitMusic()
        }
        val results = column()
        if (streaming) {
            body.addView(suggestions)
            val filters = row()
            val kinds = listOf(null to "All", true to "Series", false to "Movies")
            val filterFills = mutableListOf<GradientDrawable>()
            fun updateSelection() {
                kinds.forEachIndexed { index, (kind, _) ->
                    val control = filters.getChildAt(index) as TextView
                    val selected = catalogueSearchKind == kind
                    control.isSelected = selected
                    filterFills[index].setColor(if (selected) navTint(liveAccent) else OrbitStyle.surface)
                    filterFills[index].setStroke(dp(1), if (selected) liveAccent else OrbitStyle.divider)
                }
            }
            for ((kind, label) in kinds) {
                filters.addView(text(label, 14, true).apply {
                    gravity = Gravity.CENTER
                    minHeight = dp(44)
                    setPadding(dp(6), dp(6), dp(6), dp(6))
                    filterFills.add(configureClickable(this, {
                        catalogueSearchKind = kind
                        updateSelection()
                        catalogueSearchResult?.takeIf { it.query.original == query.text.toString() }
                            ?.let { renderCatalogueSearch(remote, suggestions, it) }
                    }))
                }, LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (filters.childCount != 0) marginStart = dp(7)
                })
            }
            updateSelection()
            liveColors.add { if (filters.isAttachedToWindow) updateSelection() }
            body.addView(filters, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        }
        if (trackList == null) body.addView(results)
        else trackList?.addFooterView(remote, null, false)
        val entries = if (mode == "music") musicEntries() else videoEntries()
        fun find(value: String) {
            val term = value.trim()
            results.removeAllViews()
            if (term.isEmpty()) {
                trackAdapter?.setTracks(emptyList(), null)
                trackList?.setSelection(0)
                return
            }
            val items = entries.filter { it.title.contains(term, true) || it.artist.contains(term, true) || it.album.contains(term, true) }
            mediaRows(results, items)
        }
        val savedTerm = searchTerms[mode].orEmpty()
        query.setText(savedTerm)
        clear.visibility = if (savedTerm.isEmpty()) View.GONE else View.VISIBLE
        query.setSelection(savedTerm.length)
        find(savedTerm)
        if (streaming) {
            if (trackList == null) body.addView(remote)
            val cached = catalogueSearchResult?.takeIf { savedTerm == it.query.original }
            if (cached != null) renderCatalogueSearch(remote, suggestions, cached)
            else if (savedTerm.trim().length in 2..160) query.post(autoSearch)
        } else {
            if (trackList == null) body.addView(remote)
            if (onlineMusicTerm == savedTerm.trim()) showOnlineMusic(remote, onlineMusicResults)
            else musicSearchAction(remote, savedTerm.trim(), ::submitMusic)
        }
        query.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                val entered = s?.toString().orEmpty()
                searchTerms[mode] = entered
                clear.visibility = if (entered.isEmpty()) View.GONE else View.VISIBLE
                if (streaming) {
                    query.removeCallbacks(autoSearch)
                    cancelProviderRequest()
                    catalogueSearchResult = null
                    suggestions.removeAllViews()
                    remote.removeAllViews()
                    if (entered.trim().length in 2..160) query.postDelayed(autoSearch, 350)
                } else {
                    cancelProviderRequest()
                    remote.removeAllViews()
                    musicSearchAction(remote, entered.trim(), ::submitMusic)
                }
                find(entered)
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
    }

    private fun musicSearchAction(results: LinearLayout, term: String, submit: () -> Unit) {
        if (term.length !in 2..2048) return
        results.addView(text("Search YouTube", 14, true).apply {
            gravity = Gravity.CENTER_VERTICAL
            minHeight = dp(44)
            setTextColor(liveAccent)
            isFocusable = true
            setOnClickListener { submit() }
        })
    }

    private fun searchDeviceMusic(term: String, view: LinearLayout) {
        view.removeAllViews()
        val status = text("Searching YouTube…", 14)
        view.addView(status)
        requestProviders({ _, _ ->
            DeviceMusicSearch(applicationContext).preview(term, java.util.UUID.randomUUID().toString())
        }) { result ->
            result.onSuccess {
                onlineMusicTerm = term
                onlineMusicResults = it.entries
                onlineMusicTitle = it.title
                showOnlineMusic(view, it.entries)
            }.onFailure {
                status.text = failureMessage(it)
                musicSearchAction(view, term) { searchDeviceMusic(term, view) }
            }
        }
    }

    private fun showOnlineMusic(view: LinearLayout, songs: List<OnlineSong>) {
        view.removeAllViews()
        val collection = youtubeTarget(onlineMusicTerm.orEmpty())?.contains("/playlist?") == true
        val heading = if (songs.isEmpty()) "No YouTube matches"
            else if (collection) onlineMusicTitle.ifBlank { "YouTube playlist" } else "YouTube"
        view.addView(text(heading, 17, true))
        if (songs.isNotEmpty() && collection) {
            view.addView(action("Queue playlist audio") {
                val selected = BooleanArray(songs.size) { true }
                fun queue(createPlaylist: Boolean) {
                    downloads.enqueueYoutubePlaylist(heading, songs.filterIndexed { index, _ -> selected[index] },
                        settings.getString("youtube-audio-format", "mp3") ?: "mp3",
                        settings.getString("youtube-audio-quality", "320") ?: "320", createPlaylist)
                    show("downloads")
                }
                AlertDialog.Builder(this).setTitle("Select tracks to download")
                    .setMultiChoiceItems(songs.map(OnlineSong::title).toTypedArray(), selected) { _, index, checked ->
                        selected[index] = checked
                    }.setNegativeButton("Cancel", null)
                    .setNeutralButton("Queue and make playlist") { _, _ -> queue(true) }
                    .setPositiveButton("Queue") { _, _ -> queue(false) }.showOrbitDialog()
            })
        }
        songs.forEach { song ->
            val save = iconAction("Save audio · ${song.title}", SettingsGlass.download) {
                downloads.enqueueYoutube(song, true, settings.getString("youtube-audio-format", "mp3") ?: "mp3",
                    settings.getString("youtube-audio-quality", "320") ?: "320")
                show("downloads")
            }
            view.addView(row().apply {
                gravity = Gravity.CENTER_VERTICAL
                val artwork = catalogueArtwork("https://i.ytimg.com/vi/${song.id}/mqdefault.jpg")
                addView(mediaRow(song.title, listOfNotNull(song.artist.takeIf(String::isNotBlank),
                    song.seconds.takeIf { it > 0 }?.let { formatTime(it * 1000) }).joinToString(" · "), artwork) {
                    youtubeDetails(song)
                }, LinearLayout.LayoutParams(0, -2, 1f))
                addView(save)
            })
        }
    }

    private fun youtubeDetails(song: OnlineSong) {
        requestProviders({ _, _ ->
            DeviceMusicSearch(applicationContext).search(youtubeWatch(song.id), java.util.UUID.randomUUID().toString())
                .singleOrNull() ?: throw ProviderFailure("YouTube did not return the requested title.")
        }) { result ->
            result.onSuccess { media ->
                val panel = column().apply {
                    setPadding(dp(18), dp(8), dp(18), dp(8))
                    if (media.artist.isNotBlank()) addView(text(media.artist, 14))
                    if (media.seconds > 0) addView(text(formatTime(media.seconds * 1000), 14))
                }
                val dialog = AlertDialog.Builder(this).setTitle(media.title).setView(panel)
                    .setNegativeButton("Close", null).create()
                panel.addView(action("Play video") {
                    dialog.dismiss()
                    requestProviders({ _, _ -> DeviceMusicSearch(applicationContext).publicVideoStream(media.id) }) { stream ->
                        stream.onSuccess { url ->
                            playVideo(MediaEntry(youtubeWatch(media.id), media.title, false), url)
                        }.onFailure { AlertDialog.Builder(this).setMessage(failureMessage(it)).setPositiveButton("OK", null).showOrbitDialog() }
                    }
                })
                panel.addView(action("Save audio") {
                    downloads.enqueueYoutube(media, true, settings.getString("youtube-audio-format", "mp3") ?: "mp3",
                        settings.getString("youtube-audio-quality", "320") ?: "320")
                    dialog.dismiss()
                    show("downloads")
                })
                if (media.heights.isNotEmpty()) panel.addView(action("Save video") {
                    val choices = media.heights.map(Int::toString) + "best"
                    AlertDialog.Builder(this).setTitle("Video quality").setItems(
                        choices.map { if (it == "best") "Best available" else "${it}p" }.toTypedArray()
                    ) { _, index ->
                        downloads.enqueueYoutube(media, false, settings.getString("youtube-video-format", "mkv") ?: "mkv", choices[index])
                        dialog.dismiss()
                        show("downloads")
                    }.showOrbitDialog()
                })
                dialog.showOrbitDialog()
            }.onFailure { AlertDialog.Builder(this).setMessage(failureMessage(it)).setPositiveButton("OK", null).showOrbitDialog() }
        }
    }

    private fun details() {
        val entry = selectedVideo ?: return
        body.addView(iconAction("Back", OrbitStyle.back) { show(detailReturn) })
        val series = savedSeries?.takeIf { it.entryId == entry.id }
        val seriesOnly = series != null && entry.uri.startsWith("orbit-sync://") && series.identity.episode == null
        val seriesWatch = if (seriesOnly) WatchIdentity.of(series?.identity, list = true, series = true) else null
        val item = series?.item ?: videoCatalogueArt[entry.id]
        titleBackdrop(series?.details?.backdrop ?: item?.backdrop, item?.poster, fallback = { artwork(entry, large = true) })
        val progress = library.progress(entry)
        val status = text("", 14).apply { visibility = View.GONE }
        val lookupResults = column().also { catalogueResultsView = it }
        val left = column()
        left.addView(text(entry.title, 30, true).apply { isAccessibilityHeading = true })
        left.addView(text(item?.let(::catalogueMeta) ?: if (series != null) "Series" else videoFileMeta(entry), 15)
            .apply { setTextColor(muted) })
        val play = iconLabelAction(detailPlayLabel(entry, progress), OrbitStyle.play, true) {
            when {
                series != null && entry.uri.startsWith("orbit-sync://") -> lookupTitleSources(series.identity, lookupResults)
                entry.uri.startsWith("orbit-sync://") -> resolveViewingEntry(entry, lookupResults)
                else -> openPlayable(entry, status, body.findViewWithTag("play-title"))
            }
        }.apply { tag = "play-title" }
        val options = linkedMapOf<String, () -> Unit>()
        if (TorBoxRef.parse(entry.uri) != null) {
            when (downloads.get(entry.id)?.status) {
                "complete" -> left.addView(text("Saved on this device", 13).apply { setTextColor(muted) })
                "queued", "downloading", "resolving" -> options["View download"] = { show("downloads") }
                else -> options["Save to device"] = { downloads.enqueue(entry); show("downloads") }
            }
        }
        if (entry.originalName.isNotBlank() && entry.originalName != entry.title) options["File details"] = {
            AlertDialog.Builder(this).setTitle(entry.title).setMessage(entry.originalName)
                .setPositiveButton("Close", null).showOrbitDialog()
        }
        if (library.isContinuing(entry)) options["Remove from Continue Watching"] = {
            library.hideContinueWatching(entry)
            render()
        }
        if (!seriesOnly) {
            options[if (library.watched(entry)) "Mark unwatched" else "Mark watched"] = {
                library.markWatched(entry, !library.watched(entry))
                render()
            }
        }
        left.addView(row().apply {
            gravity = Gravity.CENTER_VERTICAL
            if (!seriesOnly) addView(play, LinearLayout.LayoutParams(0, dp(49), 1f).apply { marginEnd = dp(7) })
            val saved = if (seriesOnly) watching.record(seriesWatch)?.status == "saved" else library.selected("watchlist", entry)
            addView(watchlistButton(saved) {
                if (seriesOnly) {
                    val next = watching.record(seriesWatch)?.status != "saved"
                    watching.checkpoint(watching.start(seriesWatch), 0, 0, if (next) "saved" else "removed")
                    next
                } else library.toggle("watchlist", entry)
            })
            if (options.isNotEmpty()) {
                val more = iconAction("More options", OrbitStyle.more) {
                    val anchor = left.findViewWithTag<View>("title-menu") ?: return@iconAction
                    settingsGlass().popup(anchor, "More options") { panel, menu ->
                        options.forEach { (label, select) ->
                            panel.addView(settingsGlass().command(label) { menu.dismiss(); select() })
                        }
                    }
                }.apply { tag = "title-menu" }
                addView(more)
            }
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) })
        titleDetailsColumns(left, titleSynopsis(series?.details?.synopsis?.ifBlank { item?.description.orEmpty() } ?: item?.description.orEmpty()))
        body.addView(status)
        if (series != null) {
            body.addView(lookupResults)
            val episodes = column()
            body.addView(episodes, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
            catalogueEpisodeRefresh = { renderSavedSeries(episodes, lookupResults, series) }
            catalogueEpisodeRefresh?.invoke()
            activeCatalogueSearch?.let { renderCatalogueLookup(lookupResults, it) }
                ?: catalogueSources?.let { renderCatalogueSources(lookupResults, it) }
        }
    }

    private fun startupChoice(parent: LinearLayout = body) {
        val primary = listOf("Music library" to "music/library", "Stream catalogue" to "stream/home")
        val additional = listOf("Favorites" to "music/favorites",
            "Playlists" to "music/playlists", "Watchlist" to "stream/watchlist",
            "Downloads" to "stream/downloads", "Last visited" to "last")
        val active = settings.getString("startup", "music/library").let {
            if (it == "music/home") "music/library" else it
        }
        val activeName = (primary + additional).firstOrNull { it.second == active }?.first ?: primary.first().first
        val glass = settingsGlass()
        fun select(key: String) {
            settings.edit().putString("startup", key).apply()
            render()
        }

        glass.addCard(parent, "Startup", "Choose where Orbit opens on launch.") {
            addView(glass.row().apply {
                gravity = Gravity.TOP
                primary.forEach { (label, key) ->
                    val selected = active == key
                    addView(glass.command(label, if (key == "music/library") OrbitStyle.music else OrbitStyle.film,
                        selected = selected, accessLabel = "Launch into $label", outlined = true) { select(key) }, weighted())
                }
            })
            glass.option(this, "More destinations", activeName) { anchor ->
                val menuGlass = SettingsGlass(this@MainActivity, liveAccent)
                menuGlass.popup(anchor, "Startup destination") { panel, menu ->
                    (primary + additional).forEach { (label, key) ->
                        val selected = key == active
                        panel.addView(menuGlass.command(label, selected = selected,
                            trailing = SettingsGlass.check.takeIf { selected }) {
                            menu.dismiss()
                            select(key)
                        })
                    }
                }
            }
        }
    }

    private fun settingsGlass() = SettingsGlass(this, liveAccent) { observe -> liveColors.add(observe) }

    private fun showSettings(section: SettingsSection) {
        settingsSection = section
        show("settings")
    }

    private fun settingsSubpage(title: String, section: SettingsSection): SettingsGlass {
        val glass = settingsGlass()
        body.addView(glass.row().apply {
            addView(iconAction("Back to " + section.title, OrbitStyle.back) { showSettings(section) })
            addView(glass.label(title, 26, true).apply { isAccessibilityHeading = true })
        })
        return glass
    }

    private fun preferences() {
        val glass = settingsGlass()
        val configuration = resources.configuration
        val wide = configuration.screenWidthDp >= 880
        val content = glass.column()
        val categories = SettingsSection.entries
        fun tab(section: SettingsSection): View {
            return glass.command(section.title, section.glyph, selected = section == settingsSection,
                accessLabel = section.title) { selected ->
                if (section != settingsSection) {
                    val restoreFocus = !selected.isInTouchMode
                    showSettings(section)
                    if (restoreFocus) body.findViewWithTag<View>(section)?.requestFocus()
                }
            }.apply { tag = section }
        }
        if (wide) {
            body.addView(glass.row().apply {
                gravity = Gravity.TOP
                addView(glass.card().apply {
                    setPadding(dp(7), dp(7), dp(7), dp(7))
                    categories.forEach { addView(tab(it)) }
                }, LinearLayout.LayoutParams(dp(183), -2).apply { marginEnd = dp(15) })
                addView(content, LinearLayout.LayoutParams(0, -2, 1f))
            }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        } else {
            val strip = android.widget.HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false
                isFillViewport = false
                addView(glass.row().apply { categories.forEach { addView(tab(it)) } })
            }
            body.addView(strip, LinearLayout.LayoutParams(-1, -2))
            body.addView(glass.divider())
            strip.post {
                val selected = strip.findViewWithTag<View>(settingsSection) ?: return@post
                strip.scrollTo((selected.left - dp(12)).coerceAtLeast(0), 0)
            }
            body.addView(content, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        }
        content.addView(text(settingsSection.title, 30, true).apply {
            isAccessibilityHeading = true
            setPadding(0, dp(4), 0, dp(12))
        })

        fun preference(key: String, value: Boolean) {
            settings.edit().putBoolean(key, value).apply()
        }
        fun LinearLayout.entry(title: String, glyph: String, subtitle: String? = null, action: () -> Unit) {
            addView(glass.command(title, glyph, subtitle = subtitle, trailing = SettingsGlass.chevron) { action() })
        }

        when (settingsSection) {
            SettingsSection.INTERFACE -> driveSettings(glass, content)
            SettingsSection.GENERAL -> {
                content.addView(glass.command("Interface Mode", OrbitStyle.settings, trailing = SettingsGlass.chevron) {
                    showSettings(SettingsSection.INTERFACE)
                })
                content.addView(text("Choose how Orbit opens and how it fits your display.", 14).apply {
                    setTextColor(muted)
                    setPadding(0, 0, 0, dp(10))
                })
                startupChoice(content)
                glass.addCard(content, "Setup") {
                    entry("Run setup again", OrbitStyle.settings) {
                        settings.edit().putInt("setup-step", 0).apply()
                        show("setup")
                    }
                }
            }
            SettingsSection.APPEARANCE -> appearanceSettings(glass, content)
            SettingsSection.SYNCHRONIZATION -> synchronizationSettings(glass, content)
            SettingsSection.PLAYBACK -> {
                glass.addCard(content, "Quality") {
                    val quality = PlaybackQuality.load(settings)
                    glass.option(this, "Automatic source selection", quality.label) { anchor ->
                        glass.popup(anchor, "Quality") { panel, menu ->
                            PlaybackQuality.entries.forEach { mode ->
                                panel.addView(glass.command(mode.label, selected = mode == quality) {
                                    mode.save(settings)
                                    menu.dismiss()
                                    render()
                                })
                            }
                        }
                    }
                    preferenceChoice(glass, "Preferred Orion quality", "provider-quality", listOf("Any", "2160p", "1080p", "720p", "480p"))
                }
                glass.addCard(content, "Video playback") {
                    glass.toggle(this, "Auto next", settings.getBoolean("player-auto-next", false),
                        "Play the next available episode after a countdown.") { preference("player-auto-next", it) }
                    addView(glass.divider())
                    glass.toggle(this, "Allow metered streaming", settings.getBoolean("mobile-streaming", true)) {
                        preference("mobile-streaming", it)
                    }
                }
                videoAudioSettings(glass, content)
                bufferingSettings(glass, content)
                headphoneSettings(glass, content)
            }
            SettingsSection.VISUALIZERS -> {
                val current = visualPrefs.mode
                glass.addCard(content, "Music visualizer") {
                    for (mode in MusicVisual.entries) addView(glass.command(mode.label, OrbitStyle.waves, selected = current == mode) {
                        selectVisualizer(mode)
                        render()
                    })
                    val preview = FrameLayout(this@MainActivity).apply { contentDescription = "Live visualizer preview" }
                    motion.visualizerSlot = preview
                    addView(preview, LinearLayout.LayoutParams(-1, dp(150)))
                    entry("Open visualizer", OrbitStyle.waves) { mode = "music"; show("visualizer") }
                    for (adjustment in VisualAdjustment.available(current)) {
                        glass.range(this, adjustment.label, visualPrefs.value(current, adjustment), adjustment.min, adjustment.max) {
                            visualPrefs.set(current, adjustment, it)
                            configureVisualizer()
                            motion.invalidate()
                        }
                    }
                    dimensionVisualizerSettings(glass, this, current)
                    val quality = visualPrefs.quality(current)
                    glass.option(this, "Rendering quality", quality.label) { anchor ->
                        glass.popup(anchor, "Rendering quality") { choices, menu ->
                            for (value in VisualQuality.entries) choices.addView(glass.command(value.label, OrbitStyle.waves,
                                selected = value == quality) {
                                menu.dismiss()
                                visualPrefs.setQuality(current, value)
                                render()
                            })
                        }
                    }
                    glass.toggle(this, "Reduced motion", reducedMotion) {
                        settings.edit().putBoolean("reduced-motion", it).apply()
                        motion.reducedMotion = it
                        motion.invalidate()
                    }
                    addView(glass.command("Restore visualizer defaults", OrbitStyle.rewind) {
                        visualPrefs.restore(current)
                        render()
                    })
                }
                visualizerOverlaySettings(glass, content)
            }
            SettingsSection.PROFILE -> glass.addCard(content, "Your Orbit profile") {
                entry("Sign in to Orbit to import keys", OrbitStyle.profile, action = ::orbitTransferDialog)
                entry("Viewing history", SettingsGlass.history) { mode = "stream"; show("history") }
            }
            SettingsSection.LIBRARY -> glass.addCard(content, "Your media") {
                entry("Add music", OrbitStyle.music) { pick(true) }
                entry("Add videos", OrbitStyle.film) { pick(false) }
                entry("Music Sync", SettingsGlass.connections, "Save tracks from a paired computer") { show("music-sync") }
                entry("Viewing history", SettingsGlass.history) { mode = "stream"; show("history") }
            }
            SettingsSection.STORAGE -> glass.addCard(content, "Storage & Downloads") {
                entry("Downloads", SettingsGlass.download, "View saved videos and active transfers") { show("downloads") }
                for ((key, name) in listOf("movie-directory" to "Movie folder", "tv-directory" to "TV folder")) {
                    val current = if (settings.getString(key, "").isNullOrBlank()) "Orbit storage" else "Selected folder"
                    glass.option(this, name, current) { chooseDownloadFolder(key, name, it) }
                }
                addView(glass.divider())
                glass.toggle(this, "Wi-Fi-only downloads", settings.getBoolean("downloads-wifi", true)) {
                    preference("downloads-wifi", it)
                }
            }
            SettingsSection.PROVIDERS -> glass.addCard(content, "Direct connections") {
                entry("Connections", SettingsGlass.connections, "Configure provider credentials and test connections") {
                    show("connections")
                }
                entry("YouTube / yt-dlp", OrbitStyle.music, "Manage downloads and authentication") { show("youtube") }
                entry("Browse TorBox files", OrbitStyle.film, action = ::openTorBox)
            }
            SettingsSection.PLUGINS -> pluginSettings(glass, content)
            SettingsSection.ABOUT -> glass.addCard(content, if (BuildConfig.PUBLIC_BETA) "Orbit Beta" else "Orbit") {
                val version = packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()
                addView(row().apply {
                    gravity = Gravity.CENTER_VERTICAL
                    addView(orbitBrandMark(this@MainActivity), LinearLayout.LayoutParams(dp(36), dp(36)).apply {
                        marginEnd = dp(10)
                    })
                    addView(glass.label(version, 14, color = muted))
                })
                entry("Contact for support", OrbitStyle.info, "support@orbitmedia.app") {
                    openSupportEmail()
                }
                entry("Buy Me a Coffee", OrbitStyle.info) {
                    openCreditLink("https://buymeacoffee.com/stoney420")
                }
                entry("Catalogue credits", OrbitStyle.info, action = ::catalogueCredits)
                entry("Attributions & Licenses", OrbitStyle.info, action = ::pluginAttributions)
            }
        }
    }

    private fun videoAudioSettings(glass: SettingsGlass, content: LinearLayout) {
        val audio = VideoAudioPreferences.load(settings)
        glass.addCard(content, "Video audio", "Encoded output depends on the connected device. Orbit decodes audio when passthrough is unavailable.") {
            glass.option(this, "Audio output", audio.output.label) { anchor ->
                glass.popup(anchor, "Audio output") { panel, menu ->
                    VideoAudioMode.entries.forEach { output ->
                        panel.addView(glass.command(output.label, selected = output == audio.output) {
                            menu.dismiss()
                            settings.edit().putString("video-audio-output", output.key).apply()
                            render()
                        })
                    }
                }
            }
            glass.toggle(this, "Prefer Atmos when available", audio.preferAtmos) {
                settings.edit().putBoolean("video-prefer-atmos", it).apply()
            }
            addView(glass.divider())
            val language = audio.language.takeIf(String::isNotBlank)?.let {
                java.util.Locale.forLanguageTag(it).displayName.ifBlank { it }
            } ?: "Automatic"
            glass.option(this, "Preferred audio language", language) { editVideoAudioLanguage(audio.language) }
            glass.toggle(this, "Prefer audio description", audio.preferAudioDescription) {
                settings.edit().putBoolean("video-prefer-audio-description", it).apply()
            }
        }
    }

    private fun editVideoAudioLanguage(current: String) {
        val input = field("Language code such as en or en-US").apply {
            setSingleLine()
            setText(current)
        }
        val form = column().apply {
            setPadding(dp(20), dp(4), dp(20), dp(12))
            addView(text("Leave blank to choose audio automatically.", 14))
            addView(input)
        }
        val dialog = AlertDialog.Builder(this).setTitle("Preferred audio language").setView(form)
            .setNegativeButton("Cancel", null).setPositiveButton("Save", null).create()
        dialog.showOrbitDialog()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val value = input.text.toString().trim()
            val tag = when {
                value.isEmpty() -> ""
                value.length <= 32 && value.matches(Regex("[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*")) ->
                    runCatching { java.util.Locale.Builder().setLanguageTag(value).build().toLanguageTag() }.getOrNull()
                else -> null
            }
            if (tag == null || tag == "und") {
                input.error = "Enter a language code such as en or en-US."
                return@setOnClickListener
            }
            settings.edit().putString("video-audio-language", tag).apply()
            dialog.dismiss()
            render()
        }
    }

    private fun pluginAttributions() {
        val content = column().apply { setPadding(dp(18), dp(8), dp(18), dp(14)) }
        content.addView(text("Orbit manages media you own or are authorized to access. Jellyfin receives sign-in and playback activity when connected. Plugin credentials are encrypted on this device.", 15))
        val raw = assets.open("orbit-attributions.json").bufferedReader().use { org.json.JSONArray(it.readText()) }
        for (i in 0 until raw.length()) {
            val row = raw.getJSONObject(i)
            if (!row.getJSONArray("platforms").toString().contains("\"android\"")) continue
            content.addView(text(row.getString("name") + " · " + row.getString("license"), 16, true))
            content.addView(text(row.getString("note"), 14))
            content.addView(action("Open " + row.getString("name") + " information") { openCreditLink(row.getString("url")) })
        }
        if (BuildConfig.PUBLIC_BETA) {
            val notice = assets.open("licenses/NOTICE.txt").bufferedReader().use { it.readText() }
            content.addView(text(notice, 14))
        }
        AlertDialog.Builder(this).setTitle("Attributions & Licenses").setNegativeButton("Close", null)
            .setView(ScrollView(this).apply { addView(content) }).show()
    }

    private fun pluginSettings(glass: SettingsGlass, content: LinearLayout) {
        for (card in pluginCatalogue.cards) {
            val enabled = pluginCatalogue.enabled(card.id)
            glass.addCard(content, card.name, card.description) {
                val state = if (!card.compatible) "Unavailable on Android" else if (enabled) "Enabled" else "Disabled"
                addView(glass.label(listOf(card.author, card.version, card.license, state)
                    .joinToString(" · "), 13, color = muted))
                addView(glass.label(card.permissions.joinToString("\n") { orbitPermissionText.getValue(it) }, 14))
                addView(glass.command(if (enabled) "Disable " + card.name else "Enable " + card.name,
                    SettingsGlass.connections) {
                    if (enabled) {
                        pluginCatalogue.setEnabled(card, false)
                        render()
                    } else AlertDialog.Builder(this@MainActivity).setTitle("Enable " + card.name)
                        .setMessage(card.permissions.joinToString("\n") { orbitPermissionText.getValue(it) })
                        .setNegativeButton("Cancel", null).setPositiveButton("Enable") { _, _ ->
                            pluginCatalogue.setEnabled(card, true)
                            render()
                        }.show()
                }.apply { isEnabled = card.compatible; if (!card.compatible) visibility = View.GONE })
                if (card.id != jellyfinPluginId || !enabled) return@addCard
                val saved = runCatching(jellyfin::connections)
                saved.exceptionOrNull()?.let { addView(glass.label(failureMessage(it), 14, color = muted)) }
                for (server in saved.getOrDefault(emptyList())) {
                    addView(glass.divider())
                    addView(glass.label(server.name, 16, true))
                    addView(glass.label(server.server, 13, color = muted))
                    addView(glass.label(pluginDiagnostics[server.id] ?: "Saved · test connection to verify", 13, color = muted))
                    addView(glass.command("Test connection", SettingsGlass.connections) {
                        requestProviders({ scope, _ -> jellyfin.test(server.id, scope) }) { result ->
                            pluginDiagnostics[server.id] = result.fold({ "Connected" }, ::failureMessage)
                            render()
                        }
                    })
                    addView(glass.command("Remove connection", OrbitStyle.info) {
                        AlertDialog.Builder(this@MainActivity).setTitle("Remove " + server.name + "?")
                            .setNegativeButton("Cancel", null).setPositiveButton("Remove") { _, _ ->
                                requestProviders({ _, _ -> jellyfin.remove(server.id) }) {
                                    it.onSuccess { pluginDiagnostics.remove(server.id); render() }
                                        .onFailure { failure -> android.widget.Toast.makeText(this@MainActivity,
                                            failureMessage(failure), android.widget.Toast.LENGTH_SHORT).show() }
                                }
                            }.show()
                    })
                }
                addView(glass.command("Add a Jellyfin server", SettingsGlass.connections) { jellyfinConnectDialog() })
            }
        }
    }

    private fun jellyfinConnectDialog() {
        val panel = column().apply { setPadding(dp(18), dp(9), dp(18), dp(12)) }
        val name = field("Connection name")
        val server = field("Server address").apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI }
        val user = field("Username")
        val password = field("Password").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled = false
        }
        listOf(name, server, user, password).forEach { it.setSingleLine(); panel.addView(it) }
        val status = text("", 14)
        panel.addView(status)
        val dialog = AlertDialog.Builder(this).setTitle("Connect Jellyfin")
            .setView(ScrollView(this).apply { addView(panel) }).setNegativeButton("Cancel", null).create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        panel.addView(action("Connect Jellyfin") {
            val values = listOf(name, server, user, password).map { it.text.toString() }
            password.text.clear()
            status.text = "Connecting…"
            requestProviders({ scope, _ -> jellyfin.connect(values[0], values[1], values[2], values[3], scope) }) { result ->
                result.onSuccess {
                    pluginDiagnostics[it.id] = "Connected"
                    dialog.dismiss()
                    render()
                }.onFailure { status.text = failureMessage(it) }
            }
        })
        dialog.setOnCancelListener { cancelProviderRequest(); password.text.clear() }
        dialog.show()
    }

    private fun pluginLibraryPage() {
        val selection = pluginSelection
        body.addView(iconAction("Back", OrbitStyle.back, click = ::leavePluginLibrary))
        heading(selection?.title ?: "Media sources", 25)
        if (selection == null) {
            val query = field("Search media sources").apply { setSingleLine() }
            body.addView(query)
            val status = text("", 14)
            val results = column()
            query.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    // Invalidate even if the user types the original text again before a reply.
                    cancelProviderRequest()
                    status.text = ""
                    results.removeAllViews()
                }
                override fun afterTextChanged(s: Editable?) = Unit
            })
            body.addView(action("Search sources") { searchPluginSources(query, status, results) })
            if (pluginCatalogue.enabled(localLibraryPluginId)) body.addView(action("Local library") {
                pluginSelection = PluginSelection(null, null, "Local library")
                show("plugin-library")
            })
            val connections = if (pluginCatalogue.enabled(jellyfinPluginId)) runCatching(jellyfin::connections) else Result.success(emptyList())
            connections.onFailure { status.text = failureMessage(it) }.getOrDefault(emptyList()).forEach { server ->
                body.addView(action(server.name) {
                    pluginSelection = PluginSelection(server, null, server.name)
                    show("plugin-library")
                })
            }
            body.addView(status)
            body.addView(results)
            return
        }
        val status = text("", 14)
        val results = column()
        body.addView(status)
        body.addView(results)
        if (selection.connection == null) {
            val all = videoEntries()
            val items = all.drop(selection.offset).take(30).map { entry ->
                OrbitPluginItem(entry.uri, entry.title, "Movie", "", local = entry)
            }
            renderPluginRows(results, null, items)
            if (items.isEmpty()) status.text = "There are no videos in this library yet."
            if (selection.offset + items.size < all.size) pluginNext(selection, selection.offset + items.size, results)
        } else {
            status.text = "Loading Jellyfin library…"
            requestProviders({ scope, _ -> jellyfin.browse(selection.connection.id, selection.parent, null, selection.offset, scope) }) { result ->
                result.onSuccess { browse ->
                    status.text = if (browse.items.isEmpty()) "There is no media here yet." else ""
                    renderPluginRows(results, selection.connection, browse.items)
                    browse.next?.let { pluginNext(selection, it, results) }
                }.onFailure { status.text = failureMessage(it) }
            }
        }
    }

    private fun leavePluginLibrary() {
        val selection = pluginSelection
        if (selection == null) show("home")
        else { pluginSelection = selection.back; show("plugin-library") }
    }

    private fun pluginNext(selection: PluginSelection, offset: Int, results: LinearLayout) {
        results.addView(action("Next page") {
            pluginSelection = selection.copy(offset = offset, back = selection)
            show("plugin-library")
        })
    }

    private fun searchPluginSources(field: EditText, status: TextView, results: LinearLayout) {
        val query = field.text.toString().trim()
        cancelProviderRequest()
        results.removeAllViews()
        if (query.length !in 2..160) { status.text = "Enter between 2 and 160 characters."; return }
        if (pluginCatalogue.enabled(localLibraryPluginId)) {
            val matches = videoEntries().asSequence().filter { it.title.contains(query, ignoreCase = true) }.take(30)
                .map { OrbitPluginItem(it.uri, it.title, "Movie", "", local = it) }.toList()
            renderPluginRows(results, null, matches)
        }
        val scope = RequestScope()
        val generation = requestVersion
        requestScope = scope
        providerExecutor.submit {
            val servers = if (pluginCatalogue.enabled(jellyfinPluginId)) runCatching(jellyfin::connections) else Result.success(emptyList())
            val connections = servers.getOrDefault(emptyList())
            runOnUiThread {
                if (isDestroyed || !currentPluginSearch(generation, requestVersion, query, field.text)) return@runOnUiThread
                if (connections.isEmpty()) {
                    status.text = servers.exceptionOrNull()?.let(::failureMessage)
                        ?: if (results.childCount == 0) "No matching media." else ""
                    return@runOnUiThread
                }
                status.text = "Searching media sources…"
                var remaining = connections.size
                var failure: String? = null
                for (connection in connections) providerExecutor.submit {
                    val response = runCatching { jellyfin.browse(connection.id, null, query, 0, scope) }
                    runOnUiThread update@{
                        if (isDestroyed || !currentPluginSearch(generation, requestVersion, query, field.text)) return@update
                        response.onSuccess { renderPluginRows(results, connection, it.items) }
                            .onFailure { failure = failureMessage(it) }
                        if (--remaining == 0) status.text = failure ?: if (results.childCount == 0) "No matching media." else ""
                    }
                }
            }
        }
    }

    private fun renderPluginRows(container: LinearLayout, server: JellyfinConnection?, items: List<OrbitPluginItem>) {
        val glass = settingsGlass()
        for (item in items) {
            val subtitle = listOfNotNull(item.year?.toString(), server?.name ?: "Local library").joinToString(" · ")
            container.addView(glass.command(item.title, if (item.browsable) OrbitStyle.library else OrbitStyle.film, subtitle,
                trailing = SettingsGlass.chevron, action = {
                    when {
                        item.local != null -> openVideo(item.local)
                        item.browsable && server != null -> {
                            pluginSelection = PluginSelection(server, item.id, item.title, back = pluginSelection)
                            show("plugin-library")
                        }
                        item.playable && server != null -> {
                            pluginTitle = server to item
                            show("plugin-title")
                        }
                    }
                }).apply { isEnabled = item.local != null || item.browsable || item.playable })
        }
    }

    private fun pluginTitlePage() {
        val (server, item) = pluginTitle ?: return
        body.addView(iconAction("Back", OrbitStyle.back) { show("plugin-library") })
        val details = column()
        details.addView(text(item.title, if (drivingLayout) 34 else 30, true).apply { isAccessibilityHeading = true })
        details.addView(text(listOfNotNull(item.year?.toString(), server.name).joinToString(" · "), 14))
        val status = text("", 14)
        details.addView(iconLabelAction(if (item.position > 0) "Resume" else "Play", OrbitStyle.play, true) {
            status.text = "Opening video from Jellyfin…"
            requestProviders({ scope, _ -> jellyfin.resolve(server.id, item.id, scope) }) { result ->
                result.onSuccess { video ->
                    audio?.pause()
                    val uri = OrbitMediaProvider.pluginVideo(applicationContext, video)
                    status.text = ""
                    motion.videoActive = true
        startActivity(Intent(this, PlaybackActivity::class.java).putExtra(playbackMovieExtra,
                        Movie(title = item.title, description = item.description, videoUrl = uri,
                            resumeSource = "jellyfin:${server.id}:${item.id}", pluginPlayback = video.ref,
                            handoff = VideoHandoff(video.position, item.duration, false, 1.0))))
                }.onFailure { status.text = failureMessage(it) }
            }
        })
        titleDetailsColumns(details, titleSynopsis(item.description))
        body.addView(status)
    }

    private fun appearanceSettings(glass: SettingsGlass, parent: LinearLayout) {
        val preview = View(this).also { motion.orbSlot = it }
        val colors = glass.column()
        if (resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE &&
            resources.configuration.screenWidthDp >= 720) {
            parent.addView(glass.row().apply {
                addView(colors, LinearLayout.LayoutParams(0, -2, 1f))
                addView(preview, LinearLayout.LayoutParams(dp(152), dp(162)))
            })
        } else {
            parent.addView(preview, LinearLayout.LayoutParams(-1, dp(152)))
            parent.addView(colors)
        }
        glass.addCard(colors, "Appearance", "Preview the active Orbit accent.") {
            val accents = listOf("Emerald" to 0xff62dfbf.toInt(), "Indigo" to 0xffaeb8ff.toInt(),
                "Amber" to 0xffffbf7b.toInt(), "Rose" to 0xffff9bcc.toInt())
            for (colors in accents.chunked(2)) {
                addView(glass.row().apply {
                    gravity = Gravity.TOP
                    colors.forEach { (name, color) ->
                        addView(glass.command(name, selected = accent == color, swatch = color) {
                            settings.edit().putInt("accent", color).apply()
                            render()
                        }, weighted())
                    }
                })
            }
            addView(glass.divider())
            glass.toggle(this, "RGB cycling", motion.cycling) {
                settings.edit().putBoolean("cycle-rgb", it).apply()
                render()
            }
        }
        glassMaterialSettings(glass, parent)
        glass.addCard(parent, "Background animation") {
            glass.toggle(this, "Animated background", motion.backgroundEnabled) {
                settings.edit().putBoolean("animated-background", it).apply()
                render()
            }
            glass.toggle(this, "Reduced motion", reducedMotion) {
                settings.edit().putBoolean("reduced-motion", it).apply()
                render()
            }
            if (motion.backgroundEnabled) {
                glass.range(this, "Background movement", settings.getInt("background-speed", 100), 25, 150) {
                    settings.edit().putInt("background-speed", it).apply()
                    motion.backgroundSpeed = it / 100f
                    motion.invalidate()
                }
                glass.range(this, "Background intensity", settings.getInt("background-intensity", 100), 0, 150) {
                    settings.edit().putInt("background-intensity", it).apply()
                    motion.targetIntensity = .5f * it / 100f
                    motion.invalidate()
                }
            }
        }
        reactiveAppearance.addTo(parent, glass)
    }

    private fun glassMaterialSettings(glass: SettingsGlass, parent: LinearLayout) {
        val preview = OrbitGlassPreview.create(this).apply {
            material = glassPrefs.material()
            accent = liveAccent
            reducedMotion = this@MainActivity.reducedMotion
            elasticEnabled = reactiveAppearance.active.effects
        }
        glassPreview = preview
        fun updatePreview() {
            val material = glassPrefs.material()
            preview.material = material
            root.material = material
        }
        glass.addCard(parent, "Liquid Glass") {
            addView(preview, LinearLayout.LayoutParams(-1, dp(136)))
            addView(glass.label("Swipe across the preview to see content move under the glass.", 13, color = muted).apply {
                setPadding(dp(4), dp(6), dp(4), dp(5))
            })
            glass.option(this, "Glass appearance", glassPrefs.mode.label) { anchor ->
                glass.popup(anchor, "Glass appearance", preserveScroll = true) { menu, popup ->
                    GlassAppearance.entries.forEach { mode ->
                        menu.addView(glass.command(mode.label, selected = glassPrefs.mode == mode) {
                            popup.dismiss()
                            glassPrefs.mode = mode
                            render()
                        })
                    }
                }
            }
            glass.toggle(this, "Reduced transparency", glassPrefs.reducedTransparency) { checked ->
                glassPrefs.reducedTransparency = checked
                updatePreview()
            }
            val controls = glass.column().apply { visibility = if (glassAdvanced) View.VISIBLE else View.GONE }
            addView(glass.command("Advanced glass settings", trailing = SettingsGlass.chevron) {
                glassAdvanced = !glassAdvanced
                controls.visibility = if (glassAdvanced) View.VISIBLE else View.GONE
            })
            addView(controls)
            glass.option(controls, "Glass rendering quality", glassPrefs.quality.label) { anchor ->
                glass.popup(anchor, "Glass rendering quality", preserveScroll = true) { menu, popup ->
                    VisualQuality.entries.forEach { quality ->
                        menu.addView(glass.command(quality.label, selected = glassPrefs.quality == quality) {
                            popup.dismiss()
                            glassPrefs.quality = quality
                            render()
                        })
                    }
                }
            }
            glass.option(controls, "Glass tint", if (glassPrefs.tint == accent) "Orbit accent" else "Custom") { anchor ->
                glass.popup(anchor, "Glass tint", "Used in Tinted mode", preserveScroll = true) { menu, popup ->
                    listOf("Orbit accent" to accent, "Indigo" to 0xffaeb8ff.toInt(), "Teal" to 0xff6ed9bc.toInt(),
                        "Copper" to 0xffefab76.toInt(), "Rose" to 0xfff4a6bb.toInt()).forEach { (name, tint) ->
                        menu.addView(glass.command(name, swatch = tint, selected = tint == glassPrefs.tint) {
                            glassPrefs.tint = tint
                            popup.dismiss()
                            render()
                        })
                    }
                }
            }
            GlassAdjustment.entries.forEach { adjustment ->
                glass.range(controls, adjustment.label, glassPrefs.value(adjustment), 0, 100) {
                    glassPrefs.adjust(adjustment, it)
                    updatePreview()
                }
            }
            controls.addView(glass.command("Restore glass defaults") {
                glassPrefs.restore()
                render()
            })
        }
    }

    private fun musicSyncPage() {
        val glass = settingsSubpage("Music Sync", SettingsSection.LIBRARY)
        val connection = runCatching { musicSync.computer }
        val paired = connection.getOrNull()
        if (paired == null) {
            connection.exceptionOrNull()?.let { paragraph(failureMessage(it)) }
            glass.addCard(body, "Pair a computer",
                "On your computer, open Settings → Library → Music Sync. Turn on Music Sync and choose Pair a tablet.") {
                addView(glass.command("Pair computer", SettingsGlass.connections, trailing = SettingsGlass.chevron,
                    outlined = true) { pairMusicComputer() })
            }
            return
        }
        glass.addCard(body, "Paired computer", paired.host) {
            musicSyncStatus = glass.label(musicSync.status(), color = muted).also(::addView)
            addView(glass.command("Save new tracks now", SettingsGlass.download, outlined = true) {
                runMusicSync("Saving music…") { musicSync.refresh(it, save = true) }
            })
            addView(glass.command("Check for new tracks", OrbitStyle.search) {
                runMusicSync("Checking music…") { musicSync.refresh(it, save = false) }
            })
        }
        glass.addCard(body, "Sync preferences", "Saved tracks stay available offline on this device.") {
            glass.toggle(this, "Automatically check for new tracks", musicSync.automatic,
                "Check while Orbit is open and periodically on Wi-Fi.") { checked ->
                musicSync.setAutomatic(checked)
                startMusicWatch(resetJob = true)
                render()
            }
            glass.toggle(this, "Save new tracks automatically", musicSync.automaticSave,
                "Turn on automatic checks and save new tracks to this device.") { checked ->
                musicSync.setAutomaticSave(checked)
                startMusicWatch(resetJob = true)
                render()
            }
            addView(glass.command("Open music library", OrbitStyle.library, trailing = SettingsGlass.chevron) {
                mode = "music"
                show("library")
            })
            addView(glass.command("Disconnect computer", SettingsGlass.connections) {
                musicWatch?.cancel()
                musicRequest?.cancel()
                musicRequest = null
                musicSync.disconnect()
                render()
            })
        }
    }

    private fun pairMusicComputer() {
        val input = field("Paste pairing details").apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        val dialog = AlertDialog.Builder(this).setTitle("Pair computer").setView(column().apply {
            setPadding(dp(19), dp(5), dp(19), 0)
            addView(input)
        }).setNegativeButton("Cancel", null).setPositiveButton("Pair", null).showOrbitDialog()
        val pair = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        pair.setOnClickListener {
            val code = input.text.toString().trim()
            pair.isEnabled = false
            runMusicSync("Pairing computer…", failure = {
                if (dialog.isShowing) {
                    pair.isEnabled = true
                    input.error = musicSync.status()
                }
            }, success = {
                input.text.clear()
                dialog.dismiss()
                render()
                startMusicWatch()
                if (!musicSync.automatic) {
                    runMusicSync("Checking your computer for new tracks…") { musicSync.refresh(it, save = false) }
                }
            }) { musicSync.pair(code, it) }
        }
    }

    private fun runMusicSync(message: String, failure: (() -> Unit)? = null, success: (() -> Unit)? = null,
                             work: (RequestScope) -> Unit) {
        if (musicRequest != null) return
        val scope = RequestScope()
        musicRequest = scope
        musicSyncStatus?.text = message
        musicSyncWorker.execute {
            val result = runCatching { work(scope) }
            runOnUiThread {
                if (isDestroyed || musicRequest !== scope) return@runOnUiThread
                musicRequest = null
                result.onFailure {
                    musicSync.problem(it)
                    failure?.invoke()
                }.onSuccess { success?.invoke() }
                refreshSyncedMusic()
            }
        }
    }

    private fun startMusicWatch(resetJob: Boolean = false) {
        musicWatch?.cancel()
        musicWatch = null
        importer.execute { musicSync.schedule(resetJob) }
        if (!musicSync.automatic || runCatching { musicSync.computer }.getOrNull() == null) return
        val scope = RequestScope()
        musicWatch = scope
        musicSyncWorker.execute {
            runCatching { musicSync.watch(scope) {
                runOnUiThread {
                    if (!isDestroyed && musicWatch === scope) refreshSyncedMusic()
                }
            } }
        }
    }

    private fun refreshSyncedMusic() {
        if (isDestroyed) return
        musicSyncStatus?.text = musicSync.status()
        if (!indexReady) return
        val updated = library.entries()
        if (updated == importedItems) return
        importedItems = updated
        if (mode == "music" && page in setOf("home", "library", "artists", "albums", "group", "favorites", "playlists", "playlist")) {
            render()
        }
    }

    private fun cancelProviderRequest() {
        requestVersion++
        activeCatalogueSearch = null
        dismissViewingLookupFeedback()
        requestScope?.cancel()
        requestScope = null
        request?.cancel(true)
        request = null
    }

    private fun <T> requestProviders(
        work: (RequestScope, DirectProviders) -> T,
        done: (Result<T>) -> Unit,
    ) {
        cancelProviderRequest()
        val id = requestVersion
        val scope = RequestScope()
        requestScope = scope
        request = providerExecutor.submit {
            val result = runCatching { work(scope, DirectProviders(this, scope)) }
            runOnUiThread {
                if (id != requestVersion || isFinishing || isDestroyed) return@runOnUiThread
                activeCatalogueSearch = null
                requestScope = null
                request = null
                done(result)
            }
        }
    }

    private fun failureMessage(failure: Throwable): String =
        (failure as? ProviderFailure)?.message ?: "Android could not finish the request. Try again."

    private fun isMetered(): Boolean = getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
    private fun networkAvailable(): Boolean = getSystemService(ConnectivityManager::class.java).activeNetwork != null

    private fun playVideo(entry: MediaEntry, uri: String, sourceOptions: List<PlaybackSourceOption> = emptyList()) {
        if (!allowDriveEntertainment { playVideo(entry, uri, sourceOptions) }) return
        audio?.pause()
        library.played(entry)
        motion.videoActive = true
        startActivity(Intent(this, PlaybackActivity::class.java).putExtra(playbackMovieExtra,
            Movie(title = entry.title, videoUrl = uri, resumeSource = entry.uri, identity = entry.playbackIdentity(),
                releaseName = entry.originalName.takeIf { it.isNotBlank() }, sourceOptions = sourceOptions)))
    }

    private fun openPlayable(entry: MediaEntry, status: TextView, button: View? = null) {
        button?.isEnabled = false
        status.visibility = View.VISIBLE
        status.text = if (TorBoxRef.parse(entry.uri) == null) "Opening video…" else "Opening video from TorBox…"
        requestProviders({ scope, providers ->
            PlaybackLookup(applicationContext, scope, providers).openSaved(entry)
        }) { result ->
            button?.isEnabled = true
            result.onSuccess { opened ->
                status.visibility = View.GONE
                if (opened.episodeRequest != null) playResolved(opened) else playVideo(entry, opened.uri)
            }.onFailure { status.text = failureMessage(it) }
        }
    }

    private fun openTorBox() {
        mode = "stream"
        torPage = 0
        torLibrary = null
        torLibraryError = ""
        show("torbox")
        browseTorBox()
    }

    private fun browseTorBox() {
        torLibrary = null
        torLibraryError = ""
        render()
        requestProviders({ _, provider -> provider.browse(torGroup, torPage) }) { result ->
            torLibrary = result.getOrNull()
            torLibraryError = result.exceptionOrNull()?.let(::failureMessage).orEmpty()
            render()
        }
    }

    private fun torBoxLibrary() {
        body.addView(row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(iconAction("Back", OrbitStyle.back) { show("watchlist") })
            addView(text("TorBox videos", 24, true))
        })
        body.addView(row().apply {
            TorBoxGroup.entries.forEach { group -> addView(action(group.label, group == torGroup) {
                torGroup = group
                torPage = 0
                browseTorBox()
            }, weighted()) }
        })
        val result = torLibrary
        if (result == null) {
            paragraph(torLibraryError.ifBlank { "Reading your TorBox library…" })
            if (torLibraryError.isNotBlank()) {
                body.addView(action("Retry") { browseTorBox() })
                body.addView(action("Connections") { show("connections") })
            }
        } else {
            if (result.files.isEmpty()) paragraph(result.videos.issueFor { true }
                ?: result.videos.downloadIssue ?: "No ready video files on this page.")
            result.files.groupBy { it.folder.ifBlank { "Files" } }.forEach { (folder, entries) ->
                heading(folder, 18)
                entries.forEach { torFileButton(body, it) }
            }
            if (torPage > 0) body.addView(action("Previous page") { torPage--; browseTorBox() })
            if (result.hasMore) body.addView(action("Next page") { torPage++; browseTorBox() })
            body.addView(action("Refresh") { browseTorBox() })
        }
    }

    private fun torFileButton(container: LinearLayout, file: TorBoxFile, identity: TitleIdentity? = null,
                              videoIdentity: VideoIdentity? = null) {
        val meta = listOfNotNull(file.ref.group.label, file.name.substringAfterLast('.').uppercase(),
            file.bytes?.let { android.text.format.Formatter.formatFileSize(this, it) })
        val thumb = artworkView(OrbitStyle.film)
        container.addView(mediaRow(file.title, meta.joinToString(" · "), thumb) {
            openVideo(registerTorBoxFile(file, identity, videoIdentity))
        })
        val status = text("", 14).apply { visibility = View.GONE }
        container.addView(iconLabelAction("Play", OrbitStyle.play) { openPlayable(registerTorBoxFile(file, identity, videoIdentity), status) })
        container.addView(status)
    }

    private fun registerTorBoxFile(file: TorBoxFile, identity: TitleIdentity?,
                                   videoIdentity: VideoIdentity? = null): MediaEntry {
        val target = videoIdentity ?: identity?.let { VideoIdentity(it.title, it.year, it.season, it.episode, it.imdb) }
        val entry = file.toMediaEntry(target)
        library.add(listOf(entry))
        importedItems = library.entries()
        return importedItems.first { it.uri == entry.uri }
    }

    private fun searchCatalogue(value: String, view: LinearLayout, suggestions: LinearLayout,
                                hideKeyboard: Boolean = true) {
        if (hideKeyboard) rememberDriveSearch(value)
        val term = value.trim()
        if (term.length !in 2..160) {
            view.removeAllViews()
            suggestions.removeAllViews()
            view.addView(text("Enter a title or an IMDb ID.", 15))
            return
        }
        if (hideKeyboard) getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(view.windowToken, 0)
        view.removeAllViews()
        suggestions.removeAllViews()
        catalogueSearchResult = null
        val online = networkAvailable()
        val providers = DirectProviders(this, RequestScope())
        val tmdb = online && providers.configured(Provider.TMDB)
        val imdb = online && providers.configured(Provider.IMDB)
        val recent = recentCatalogue.values.toList()
        val kind = catalogueSearchKind
        view.addView(text("Searching catalogue titles…", 15))
        requestProviders({ scope, provider ->
            val cached = recent + listOf("featured", "movies", "series", "saved-titles").flatMap { streamCache.titles(it) }
            catalogueTitleSearch(value, cached,
                fetch = if (tmdb) ({ title -> scope.check(); provider.catalogue(title) }) else null,
                lookupImdb = if (imdb) provider::lookupImdb else null, kindForRetry = kind, describe = ::failureMessage)
        }) {
            if (page != "search" || mode != "stream" || searchTerms["stream"] != value || !view.isAttachedToWindow)
                return@requestProviders
            view.removeAllViews()
            it.onSuccess { result ->
                result.observed.forEach { item ->
                    recentCatalogue.remove(item.route)
                    recentCatalogue[item.route] = item
                }
                while (recentCatalogue.size > 96) recentCatalogue.remove(recentCatalogue.keys.first())
                catalogueSearchResult = result
                renderCatalogueSearch(view, suggestions, result)
            }.onFailure { failure -> view.addView(text(failureMessage(failure), 15)) }
        }
    }

    private fun renderCatalogueSearch(view: LinearLayout, suggestions: LinearLayout, result: CatalogueTitleSearchResult) {
        val query = result.query
        fun matchingKind(item: CatalogueItem) = catalogueSearchKind?.let { it == item.series } ?: true
        val suggested = CatalogueSpelling.suggestions(result.ranked.filter { matchingKind(it.value) })
        val suggestedRoutes = suggested.mapTo(mutableSetOf(), CatalogueItem::route)
        val titles = result.titles.filter { matchingKind(it) && it.route !in suggestedRoutes }
        fun select(item: CatalogueItem) {
            openCatalogue(item, query.season?.takeIf { item.series }, requestedEpisode = query.episode?.takeIf { item.series })
        }
        val episodeLabel = query.episode?.let {
            String.format(java.util.Locale.ROOT, "S%02dE%02d", query.season, it)
        }
        suggestions.removeAllViews()
        if (suggested.isNotEmpty()) suggestions.addView(catalogueSuggestionRows(SettingsGlass(this, liveAccent),
            suggested, episodeLabel, { item -> catalogueImage(item, item.poster != null, 40) }, ::select))
        view.removeAllViews()
        catalogueRows(view, titles, ::select)
        imdbRow(view, result.imdb)
        val providers = DirectProviders(this, RequestScope())
        if (!networkAvailable()) {
            view.addView(text("Offline · Showing device and saved catalogue results.", 14))
        } else if (!providers.configured(Provider.TMDB) &&
            !(query.exactIdentifier && providers.configured(Provider.IMDB))) {
            view.addView(text("Connect TMDB to search the online catalogue.", 15))
            view.addView(action("Connections") { show("connections") })
        } else if (titles.isEmpty() && suggested.isEmpty() && result.imdb == null && result.warnings.isEmpty()) {
            view.addView(text("No catalogue titles found.", 15))
        }
        result.warnings.forEach { view.addView(text(it, 14)) }
        view.post { if (view.isAttachedToWindow) loadVisibleContent() }
    }

    private fun imdbRow(view: LinearLayout, match: ImdbTitle?) {
        if (match == null) return
        val rating = match.rating?.let { String.format(java.util.Locale.getDefault(), " · %.1f/10", it) }.orEmpty()
        view.addView(text("IMDb · ${match.name}$rating", 16, true))
    }

    private fun catalogueRows(view: LinearLayout, titles: List<CatalogueItem>,
                              select: (CatalogueItem) -> Unit = { openCatalogue(it) }) {
        if (titles.isEmpty()) return
        view.addView(text(if (page == "search") "Catalogue results" else "Catalogue titles", 20, true)
            .apply { setPadding(0, dp(14), 0, dp(8)) })
        titles.forEach { item ->
            if (page == "search") {
                val width = ((resources.configuration.screenWidthDp - 36) * .55f).toInt().coerceIn(100, 215)
                view.addView(row().apply {
                    gravity = Gravity.CENTER_VERTICAL
                    contentDescription = item.title
                    configureClickable(this, { select(item) }, OrbitStyle.surface)
                    addView(catalogueImage(item, item.backdrop == null), LinearLayout.LayoutParams(dp(width), dp(width * 9 / 16)))
                    addView(column().apply {
                        setPadding(dp(12), dp(6), dp(8), dp(6))
                        addView(text(item.title, 16, true).apply {
                            maxLines = 3
                            ellipsize = android.text.TextUtils.TruncateAt.END
                        })
                        addView(text(catalogueMeta(item), 13).apply { setTextColor(muted) })
                    }, LinearLayout.LayoutParams(0, -2, 1f))
                }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
            } else {
                view.addView(mediaRow(item.title, catalogueMeta(item), catalogueImage(item, true)) { select(item) })
            }
        }
    }

    private fun catalogueCredits() {
        val content = column().apply {
            setPadding(dp(22), dp(12), dp(22), dp(6))
            addView(ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.tmdb_attribution)
                scaleType = ImageView.ScaleType.FIT_CENTER
                contentDescription = "The Movie Database"
                configureClickable(this, { openCreditLink("https://www.themoviedb.org") })
            }, LinearLayout.LayoutParams(dp(110), dp(44)))
            addView(text("This product uses the TMDB API but is not endorsed or certified by TMDB.", 15))
            addView(text("IMDb supplies ratings when a compatible IMDb account is connected. Orbit recommends titles using viewing activity on this device.", 15)
                .apply { setPadding(0, dp(14), 0, 0) })
            addView(text("Netflix publishes the weekly US Top 10 chart.", 15).apply { setPadding(0, dp(14), 0, 0) })
            addView(text("Streaming availability data supplied by JustWatch through TMDB.", 15)
                .apply { setPadding(0, dp(14), 0, 0) })
        }
        AlertDialog.Builder(this).setTitle("Provider credits").setView(ScrollView(this).apply { addView(content) })
            .setPositiveButton("Done", null).showOrbitDialog()
    }

    private fun openCreditLink(url: String) {
        if (!openProviderPage(url)) android.widget.Toast.makeText(this, "No browser is available.",
            android.widget.Toast.LENGTH_SHORT).show()
    }

    private fun openSupportEmail() {
        try {
            startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:support@orbitmedia.app")))
        } catch (_: android.content.ActivityNotFoundException) {
            android.widget.Toast.makeText(this, "No email app is available.", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    private fun backFromCatalogue() {
        val previous = catalogueTrail.removeLastOrNull()
        if (previous == null) show(catalogueReturn)
        else openCatalogue(previous.first, previous.second, catalogueReturn, returning = true)
    }

    private fun openCatalogue(item: CatalogueItem, season: Int? = null, destination: String = page,
                              returning: Boolean = false, requestedEpisode: Int? = null) {
        if (destination == "catalogue") {
            catalogueItem?.let { previous ->
                if (catalogueTrail.size == 20) catalogueTrail.removeFirst()
                catalogueTrail.addLast(previous to catalogueSeason)
            }
        } else {
            if (!returning) catalogueTrail.clear()
            catalogueReturn = destination
        }
        catalogueInitialSeason = season
        catalogueRequestedEpisode = requestedEpisode
        catalogueItem = item
        catalogueDetails = null
        catalogueSeason = null
        catalogueEpisodes = emptyList()
        catalogueSeasonCache.clear()
        catalogueSeasonError = ""
        catalogueEpisodeLoading = false
        catalogueSources = null
        catalogueError = ""
        show("catalogue")
        loadCatalogueDetails(item)
    }

    private fun catalogueImageUrl(item: CatalogueItem, poster: Boolean, width: Int = 0): String? {
        val path = if (poster) item.poster else item.backdrop
        val size = if (poster) {
            if (width > 0 && dp(width) <= 250) "w185" else "w342"
        } else "w780"
        return path?.let { "https://image.tmdb.org/t/p/$size$it" }
    }

    private fun catalogueImage(item: CatalogueItem, poster: Boolean, width: Int = 0): ImageView {
        return catalogueArtwork(catalogueImageUrl(item, poster, width))
    }

    private fun catalogueArtwork(url: String?, contain: Boolean = false): ImageView {
        val image = artworkView(OrbitStyle.film)
        if (url == null) return image
        pendingVisible[image] = {
            val loader = com.bumptech.glide.Glide.with(this)
            val request = loader.load(url).diskCacheStrategy(com.bumptech.glide.load.engine.DiskCacheStrategy.ALL)
                .placeholder(OrbitIcon(OrbitStyle.film, dp(26), muted)).dontAnimate()
            if (contain) request.fitCenter().into(image.apply { scaleType = ImageView.ScaleType.FIT_CENTER })
            else request.centerCrop().into(image)
            image.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(view: View) = Unit
                override fun onViewDetachedFromWindow(view: View) {
                    loader.clear(image)
                    view.removeOnAttachStateChangeListener(this)
                }
            })
        }
        return image
    }

    private fun loadVisibleContent() {
        val pending = pendingVisible.entries.iterator()
        while (pending.hasNext()) {
            val (view, load) = pending.next()
            if (!view.isAttachedToWindow) pending.remove()
            else if (view.getGlobalVisibleRect(visibleBounds)) {
                pending.remove()
                load()
            }
        }
    }

    private fun cancelSeriesMetadata() {
        seriesMetadataScope?.cancel()
        seriesMetadataScope = null
    }

    private fun <T> requestSeriesMetadata(work: (DirectProviders) -> T, done: (Result<T>) -> Unit) {
        cancelSeriesMetadata()
        val scope = RequestScope().also { seriesMetadataScope = it }
        providerExecutor.execute {
            val result = runCatching { work(DirectProviders(this, scope)) }
            runOnUiThread {
                if (seriesMetadataScope !== scope || isFinishing || isDestroyed) return@runOnUiThread
                seriesMetadataScope = null
                done(result)
            }
        }
    }

    private fun prepareSavedSeries() {
        val entry = selectedVideo ?: return
        val identity = entry.playbackIdentity()?.takeIf { selectedVideoIsSeries || it.isSeries() } ?: return
        val series = savedSeries?.takeIf { it.entryId == entry.id && it.identity == identity }
            ?: SavedSeries(entry.id, identity).also {
                it.season = restoredSavedSeriesSeason
                restoredSavedSeriesSeason = null
                savedSeries = it
            }
        if (series.details == null && series.error.isBlank() && seriesMetadataScope == null) loadSavedSeries(series)
        else if (series.loadingEpisodes && seriesMetadataScope == null) series.season?.let { loadSavedSeason(series, it) }
    }

    private fun loadSavedSeries(series: SavedSeries) {
        series.error = ""
        catalogueEpisodeRefresh?.invoke()
        requestSeriesMetadata({ it.catalogueParentSeries(series.identity) }) { result ->
            if (page != "details" || savedSeries !== series || selectedVideo?.id != series.entryId) return@requestSeriesMetadata
            result.onSuccess { (item, details) ->
                series.item = item
                series.details = details
                val first = series.season?.takeIf(details.seasons::contains)
                    ?: series.identity.season?.takeIf(details.seasons::contains)
                    ?: details.seasons.firstOrNull { it > 0 } ?: details.seasons.firstOrNull()
                if (first != null) loadSavedSeason(series, first)
                // Apply the new artwork and synopsis without displacing a lookup already on screen.
                if (request == null) render() else catalogueEpisodeRefresh?.invoke()
            }.onFailure {
                series.error = failureMessage(it)
                catalogueEpisodeRefresh?.invoke()
            }
        }
    }

    private fun loadSavedSeason(series: SavedSeries, season: Int) {
        val item = series.item ?: return
        cancelSeriesMetadata()
        series.season = season
        series.seasonError = ""
        val cached = series.cache[season]
        series.episodes = cached.orEmpty()
        series.loadingEpisodes = cached == null
        catalogueEpisodeRefresh?.invoke()
        if (cached != null) return
        requestSeriesMetadata({ provider -> provider.catalogueEpisodes(item, season) }) { result ->
            if (page != "details" || savedSeries !== series || series.season != season) return@requestSeriesMetadata
            series.loadingEpisodes = false
            result.onSuccess {
                series.episodes = it
                series.cache[season] = it
                if (series.cache.size > 8) series.cache.remove(series.cache.keys.first())
            }.onFailure { series.seasonError = failureMessage(it) }
            catalogueEpisodeRefresh?.invoke()
        }
    }

    private fun loadCatalogueDetails(item: CatalogueItem) {
        catalogueError = ""
        catalogueEpisodeRefresh?.invoke()
        requestSeriesMetadata({ provider -> provider.catalogueDetails(item) }) { result ->
            if (catalogueItem?.route != item.route || page != "catalogue") return@requestSeriesMetadata
            catalogueDetails = result.getOrNull()
            catalogueError = result.exceptionOrNull()?.let(::failureMessage).orEmpty()
            val seasons = catalogueDetails?.seasons.orEmpty()
            val first = catalogueInitialSeason?.takeIf(seasons::contains) ?: seasons.firstOrNull { it > 0 } ?: seasons.firstOrNull()
            if (first != null) {
                catalogueSeason = first
                catalogueEpisodeLoading = true
                render()
                loadCatalogueSeason(item, first)
            } else render()
        }
    }

    private fun loadCatalogueSeason(item: CatalogueItem, season: Int) {
        cancelSeriesMetadata()
        catalogueSeasonError = ""
        catalogueSeason = season
        val cached = catalogueSeasonCache[season]
        catalogueEpisodes = cached.orEmpty()
        catalogueEpisodeLoading = cached == null
        catalogueEpisodeRefresh?.invoke()
        if (cached != null) return
        requestSeriesMetadata({ provider -> provider.catalogueEpisodes(item, season) }) { result ->
            if (catalogueItem?.route != item.route || page != "catalogue" || catalogueSeason != season) return@requestSeriesMetadata
            catalogueEpisodeLoading = false
            catalogueEpisodes = result.getOrElse { emptyList() }
            result.onSuccess {
                catalogueSeasonCache[season] = it
                if (catalogueSeasonCache.size > 8) catalogueSeasonCache.remove(catalogueSeasonCache.keys.first())
            }
            catalogueSeasonError = result.exceptionOrNull()?.let(::failureMessage).orEmpty()
            catalogueEpisodeRefresh?.invoke()
        }
    }

    private var catalogueEpisodeLoading = false

    private fun mediaDetailsHeader(image: ImageView, title: String, metadata: String, synopsis: String, back: () -> Unit) {
        body.addView(iconAction("Back", OrbitStyle.back, click = back))
        val scene = FrameLayout(this).apply {
            background = pill(OrbitStyle.surface, radius = 13)
            clipToOutline = true
            addView(image, FrameLayout.LayoutParams(-1, -1))
            addView(View(this@MainActivity).apply {
                background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(Color.TRANSPARENT, 0x45000000, 0xfc111219.toInt()))
            }, FrameLayout.LayoutParams(-1, -1))
        }
        val labels = column().apply {
            setPadding(dp(15), 0, dp(15), dp(16))
            addView(text(title, 30, true).apply { maxLines = 3; ellipsize = android.text.TextUtils.TruncateAt.END })
            if (metadata.isNotBlank()) addView(text(metadata, 14).apply {
                setPadding(0, dp(7), 0, 0)
                setTextColor(OrbitStyle.muted)
            })
        }
        scene.addView(labels, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        val height = (resources.configuration.screenHeightDp * .37f).toInt().coerceIn(190, 322)
        body.addView(scene, LinearLayout.LayoutParams(-1, dp(height)))
        if (synopsis.isBlank()) return
        val description = text(synopsis, 15).apply {
            setPadding(0, dp(8), 0, dp(8))
            maxLines = 3
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        body.addView(description)
        if (synopsis.length > 145) body.addView(action("Read more") {
            val expanded = description.maxLines > 3
            description.maxLines = if (expanded) 3 else Int.MAX_VALUE
            body.findViewWithTag<Button>("details-synopsis")?.text = if (expanded) "Read more" else "Read less"
        }.apply { tag = "details-synopsis" })
    }

    private fun titleBackdrop(backdrop: String?, poster: String?, fallback: (() -> ImageView)? = null) {
        val url = backdrop?.let { "https://image.tmdb.org/t/p/w1280$it" }
            ?: poster?.let { "https://image.tmdb.org/t/p/w342$it" }
        val image = if (url == null) fallback?.invoke() ?: return else catalogueArtwork(url, contain = backdrop == null)
        val height = (resources.configuration.screenHeightDp * .37f).toInt().coerceIn(145, 315)
        body.addView(FrameLayout(this).apply {
            background = pill(OrbitStyle.surface, radius = 16)
            clipToOutline = true
            addView(image, FrameLayout.LayoutParams(-1, -1))
            addView(View(this@MainActivity).apply {
                background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(Color.TRANSPARENT, 0x0d090d13, 0x990b1117.toInt()))
            }, FrameLayout.LayoutParams(-1, -1))
        }, LinearLayout.LayoutParams(-1, dp(height)).apply { bottomMargin = dp(14) })
    }

    private fun titleSynopsis(synopsis: String) = column().apply {
        if (synopsis.isNotBlank()) addView(text(synopsis, if (drivingLayout) 18 else 16).apply {
            setLineSpacing(dp(4).toFloat(), 1f)
        })
    }

    private fun titleDetailsColumns(left: LinearLayout, right: LinearLayout) {
        val width = resources.configuration.screenWidthDp - if (drivingLayout) drivePalette().dockWidth else 0
        if (width >= 570 && right.childCount > 0) body.addView(row().apply {
            addView(left, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(22) })
            addView(right, LinearLayout.LayoutParams(0, -2, 1.11f))
        }) else {
            body.addView(left)
            if (right.childCount > 0) body.addView(right, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        }
    }

    private fun cataloguePage() {
        val item = catalogueItem ?: return
        val details = catalogueDetails
        body.addView(iconAction("Back", OrbitStyle.back) { backFromCatalogue() })
        titleBackdrop(details?.backdrop ?: item.backdrop, item.poster)
        val left = column()
        val fallback = text(item.title, if (drivingLayout) 34 else 30, true).apply {
            isAccessibilityHeading = true
            setPadding(0, 0, 0, dp(7))
        }
        left.addView(fallback)
        details?.logo?.let { logo ->
            val image = ImageView(this).apply {
                scaleType = ImageView.ScaleType.FIT_START
                visibility = View.GONE
                contentDescription = item.title
                isAccessibilityHeading = true
            }
            left.addView(image, LinearLayout.LayoutParams(-1, dp(86)))
            com.bumptech.glide.Glide.with(this).load("https://image.tmdb.org/t/p/w500$logo").fitCenter()
                .diskCacheStrategy(com.bumptech.glide.load.engine.DiskCacheStrategy.ALL)
                .into(object : com.bumptech.glide.request.target.CustomViewTarget<ImageView, android.graphics.drawable.Drawable>(image) {
                    override fun onResourceReady(resource: android.graphics.drawable.Drawable,
                        transition: com.bumptech.glide.request.transition.Transition<in android.graphics.drawable.Drawable>?) {
                        image.setImageDrawable(resource)
                        image.visibility = View.VISIBLE
                        fallback.visibility = View.GONE
                    }
                    override fun onLoadFailed(errorDrawable: android.graphics.drawable.Drawable?) = Unit
                    override fun onResourceCleared(placeholder: android.graphics.drawable.Drawable?) {
                        image.setImageDrawable(null)
                        image.visibility = View.GONE
                        fallback.visibility = View.VISIBLE
                    }
                }.clearOnDetach())
        }
        val facts = listOfNotNull(item.year?.toString(), details?.rating, details?.runtime?.let { "$it min" },
            details?.genres?.take(3)?.joinToString(" · ")?.takeIf(String::isNotBlank)).joinToString(" · ")
        left.addView(text(facts.ifBlank { catalogueMeta(item) }, 15).apply { setTextColor(muted) })
        val primary = row().apply { gravity = Gravity.CENTER_VERTICAL }
        val buttons = row().apply {
            addView(watchlistButton(catalogueSaved(item)) {
                val list = streamCache.titles("saved-titles")
                val saved = catalogueSaved(item)
                streamCache.save("saved-titles", if (saved) list.filterNot { it.route == item.route } else list + item)
                val match = WatchIdentity.of(VideoIdentity(item.title, item.year, imdb = catalogueDetails?.imdb,
                    tmdb = item.id), list = true, series = item.series)
                watching.checkpoint(watching.start(match),0,0,if (saved) "removed" else "saved")
                android.widget.Toast.makeText(this@MainActivity, if (saved) "Removed from Watchlist" else "Saved to Watchlist",
                    android.widget.Toast.LENGTH_SHORT).show()
                !saved
            })
        }
        left.addView(row().apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(primary, weighted())
            addView(buttons)
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(9) })
        val synopsis = details?.synopsis?.takeIf(String::isNotBlank) ?: item.description
        val right = titleSynopsis(synopsis)
        details?.creators?.takeIf(List<String>::isNotEmpty)?.let { right.addView(text(
            (if (item.series) "Created by " else "Directed by ") + it.joinToString(", "), 14).apply {
            setTextColor(muted)
            setPadding(0, dp(10), 0, 0)
        }) }
        titleDetailsColumns(left, right)
        val results = column().also { catalogueResultsView = it }
        body.addView(results)
        if (!item.series && catalogueError.isNotBlank()) {
            paragraph(catalogueError)
            body.addView(action("Retry details") { loadCatalogueDetails(item) })
        } else if (!item.series && details == null) paragraph("Loading title information…")
        val episodes = column()
        if (item.series) body.addView(episodes, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        var lastAction: Pair<TitleIdentity?, Boolean>? = null
        fun refresh() {
            val target = if (item.series) catalogueStartEpisode(item, details) else item.identity.copy(imdb = details?.imdb)
            val saved = target?.let { identity ->
                val video = VideoIdentity(item.title, item.year, identity.season, identity.episode, identity.imdb, item.id)
                val libraryEntries = if (item.series) seriesProgressEntries(item, details?.imdb) else videoEntries()
                libraryEntries.any { entry -> entry.playbackIdentity()?.let { video.playMatch(it) == PlayMatch.VERIFIED } == true &&
                    library.progress(entry) > 0 && !library.watched(entry) }
            } == true
            if (lastAction != (target to saved)) {
                lastAction = target to saved
                primary.removeAllViews()
                if (target != null) primary.addView(iconLabelAction(if (saved) "Resume" else "Play", OrbitStyle.play, true) {
                    catalogueSourcesFor(target, results)
                }, LinearLayout.LayoutParams(-1, dp(49)))
            }
            if (item.series) renderSeriesEpisodes(episodes, item, catalogueDetails, catalogueSeason, catalogueEpisodes,
                catalogueEpisodeLoading, catalogueError, catalogueSeasonError,
                retryDetails = { loadCatalogueDetails(item) }, select = { loadCatalogueSeason(item, it) },
                play = { episode -> catalogueSourcesFor(episode.match, results, reveal = true) })
        }
        activeCatalogueSearch?.let { renderCatalogueLookup(results, it) }
            ?: catalogueSources?.takeIf { it.identity.tmdb == item.id }?.let { renderCatalogueSources(results, it) }
        catalogueEpisodeRefresh = ::refresh
        refresh()
        if (!details?.cast.isNullOrEmpty()) {
            heading("Cast", 19)
            paragraph(details?.cast.orEmpty().joinToString(" · "))
        }
        val related = (if (item.series) homeSeries else homeTitles).filter { candidate ->
            candidate.route != item.route && candidate.genreIds.any(item.genreIds::contains)
        }.take(8)
        if (related.isNotEmpty()) {
            heading("Related titles", 19)
            catalogueStrip(related)
        }
    }

    private fun renderSavedSeries(container: LinearLayout, results: LinearLayout, series: SavedSeries) {
        val savedSeason = series.identity.season
        val unavailableSeason = savedSeason != null && series.details?.seasons?.contains(savedSeason) == false
        renderSeriesEpisodes(container, series.item, series.details, series.season, series.episodes,
            series.loadingEpisodes, series.error, series.seasonError, retryDetails = { loadSavedSeries(series) },
            select = { loadSavedSeason(series, it) }, play = { lookupTitleSources(it, results, reveal = true) },
            note = if (unavailableSeason) "The catalogue doesn’t list your saved season. Resume still opens the saved episode." else null)
    }

    private fun seriesProgressEntries(item: CatalogueItem, imdb: String?) = (videoEntries() + syncedEntries(
        watching.visible().filter { record ->
            val identity = record.identity
            identity.kind == "episode" && (identity.video.tmdb == item.id || imdb != null && identity.video.imdb == imdb)
        })).distinctBy(MediaEntry::id)

    private fun renderSeriesEpisodes(container: LinearLayout, item: CatalogueItem?, details: CatalogueDetails?, selected: Int?,
                                     episodes: List<CatalogueEpisode>, loading: Boolean, detailsError: String, seasonError: String,
                                     retryDetails: () -> Unit, select: (Int) -> Unit, play: (VideoIdentity) -> Unit, note: String? = null) {
        container.removeAllViews()
        val compactHeader = resources.configuration.screenWidthDp >= 420 && resources.configuration.fontScale <= 1.35f
        val header = if (compactHeader) row().apply { gravity = Gravity.CENTER_VERTICAL } else column()
        container.addView(header)
        header.addView(text("Episodes", 21, true).apply {
            isAccessibilityHeading = true
            setPadding(0, 0, if (compactHeader) dp(14) else 0, 0)
        }, LinearLayout.LayoutParams(-2, -2))
        if (details == null || item == null) {
            container.addView(text(detailsError.ifBlank { "Loading seasons…" }, 15))
            if (detailsError.isNotBlank()) container.addView(action("Retry seasons", click = retryDetails))
            return
        }
        note?.let { container.addView(text(it, 14).apply { setTextColor(muted) }) }
        if (details.seasons.isEmpty()) {
            container.addView(text("No seasons listed by the catalogue.", 15))
            return
        }
        if (selected != null) {
            fun label(value: Int) = details.seasonNames[value]?.takeIf(String::isNotBlank)
                ?: if (value == 0) "Specials" else "Season $value"
            header.addView(action(label(selected) + "  ▾") {
                val picker = container.findViewWithTag<View>("catalogue-season") ?: return@action
                settingsGlass().popup(picker, "Select season", preserveScroll = true, animate = !reducedMotion) { panel, menu ->
                    details.seasons.forEach { season ->
                        panel.addView(settingsGlass().command(label(season), selected = season == selected) {
                            menu.dismiss()
                            if (season != selected) select(season)
                        })
                    }
                }
            }.apply { tag = "catalogue-season"; contentDescription = "Select season · " + label(selected) },
                LinearLayout.LayoutParams(-2, -2))
        }
        val list = column()
        container.addView(list)
        if (loading) {
            list.addView(text("Loading episodes…", 15))
            return
        }
        if (seasonError.isNotBlank()) {
            list.addView(text(seasonError, 15))
            if (selected != null) list.addView(action("Retry season") { select(selected) })
            return
        }
        if (episodes.isEmpty()) list.addView(text("No episodes listed for this season.", 15))
        val local = seriesProgressEntries(item, details.imdb).mapNotNull { entry ->
            val identity = entry.playbackIdentity() ?: return@mapNotNull null
            if (identity.season != selected || identity.episode == null) return@mapNotNull null
            val target = VideoIdentity(item.title, item.year, selected, identity.episode, details.imdb, item.id)
            (identity.episode to entry).takeIf { target.playMatch(identity) == PlayMatch.VERIFIED }
        }.groupBy({ it.first }, { it.second })
        episodes.forEach { episode ->
            val matches = local[episode.number].orEmpty()
            val progress = matches.maxOfOrNull { library.progressFraction(it) ?: 0f } ?: 0f
            val status = when {
                !episode.released -> "Release unconfirmed"
                matches.any(library::watched) -> "Watched"
                matches.any { library.progress(it) > 0 } -> "In progress"
                else -> null
            }
            list.addView(episodeRow(episode, status, progress) {
                play(VideoIdentity(item.title, item.year, selected, episode.number, details.imdb, item.id,
                    episode.title, details.seasons))
            })
        }
        if (!reducedMotion && list.isAttachedToWindow && episodes.isNotEmpty()) {
            list.alpha = .64f
            list.animate().alpha(1f).setDuration(170).start()
        }
    }

    private fun episodeRow(episode: CatalogueEpisode, status: String?, progress: Float, play: () -> Unit) = row().apply {
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(76)
        setPadding(0, dp(8), dp(3), dp(8))
        episode.still?.let {
            addView(catalogueArtwork("https://image.tmdb.org/t/p/w300$it"), LinearLayout.LayoutParams(dp(94), dp(53)))
        }
        val name = episode.title.ifBlank { "Episode ${episode.number}" }
        addView(column().apply {
            setPadding(dp(10), 0, dp(6), 0)
            addView(text(if (episode.title.isBlank()) name else "${episode.number}. $name", 16, true))
            val caption = listOfNotNull(episode.runtime?.let { "$it min" }, status).joinToString(" · ")
            if (caption.isNotBlank()) addView(text(caption, 12).apply { setTextColor(muted) })
            if (episode.overview.isNotBlank()) addView(text(episode.overview, 13).apply {
                setTextColor(muted)
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
                configureClickable(this, { maxLines = if (maxLines == 2) Int.MAX_VALUE else 2 })
            })
            if (progress > 0 && status != "Watched") addView(ProgressBar(this@MainActivity, null, android.R.attr.progressBarStyleHorizontal).apply {
                this.progress = (progress * 100).toInt()
                progressTintList = ColorStateList.valueOf(liveAccent)
                contentDescription = "Episode playback progress"
            }, LinearLayout.LayoutParams(-1, dp(4)))
        }, LinearLayout.LayoutParams(0, -2, 1f))
        if (episode.released) addView(iconAction(if (status == "In progress") "Resume episode ${episode.number}" else "Play episode ${episode.number}",
            OrbitStyle.play, click = play))
    }

    private fun catalogueStartEpisode(item: CatalogueItem, details: CatalogueDetails?): TitleIdentity? {
        catalogueRequestedEpisode?.let { requested ->
            val season = catalogueInitialSeason?.takeIf { details?.seasons?.contains(it) == true } ?: return null
            val episodes = catalogueSeasonCache[season] ?: catalogueEpisodes.takeIf { catalogueSeason == season }.orEmpty()
            return episodes.firstOrNull { it.number == requested && it.released }
                ?.let { item.identity.copy(imdb = details?.imdb, season = season, episode = it.number) }
        }
        val matches = seriesProgressEntries(item, details?.imdb).mapNotNull { entry ->
            val existing = entry.playbackIdentity() ?: return@mapNotNull null
            val season = existing.season ?: return@mapNotNull null
            val episode = existing.episode ?: return@mapNotNull null
            val target = VideoIdentity(item.title, item.year, season, episode, details?.imdb, item.id)
            (entry to target.match).takeIf { target.playMatch(existing) == PlayMatch.VERIFIED }
        }
        val continuing = library.continueWatching(matches.map { it.first }).firstOrNull()
        val resume = matches.firstOrNull { it.first == continuing }?.second
        val seasons = details?.seasons.orEmpty()
        val first = catalogueInitialSeason?.takeIf(seasons::contains) ?: seasons.firstOrNull { it > 0 } ?: seasons.firstOrNull()
        val firstEpisodes = first?.let(catalogueSeasonCache::get)
            ?: catalogueEpisodes.takeIf { catalogueSeason == first }.orEmpty()
        return resume ?: firstEpisodes.firstOrNull { it.released && first != null }
            ?.let { item.identity.copy(imdb = details?.imdb, season = first, episode = it.number) }
            ?: matches.minWithOrNull(compareBy({ it.second.season }, { it.second.episode }))?.second
    }

    private fun catalogueSourcesFor(identity: TitleIdentity, view: LinearLayout, reveal: Boolean = false,
                                    refreshTorBox: Boolean = false) {
        val item = catalogueItem ?: return
        val episodeTitle = catalogueEpisodes.firstOrNull { it.number == identity.episode && catalogueSeason == identity.season }?.title
        val videoIdentity = VideoIdentity(item.title, item.year, identity.season, identity.episode, identity.imdb,
            item.id, episodeTitle, catalogueDetails?.seasons.orEmpty())
        lookupTitleSources(videoIdentity, view, reveal, refreshTorBox)
    }

    private fun lookupTitleSources(videoIdentity: VideoIdentity, view: LinearLayout, reveal: Boolean = false,
                                   refreshTorBox: Boolean = false) {
        val route = (if (videoIdentity.isSeries()) "tv/" else "movie/") + videoIdentity.tmdb
        val key = Triple(route, videoIdentity.season, videoIdentity.episode)
        if (activeCatalogueSearch == key && request != null) return
        catalogueSources = null
        val catalogue = recentCatalogue.values.toList()
        requestProviders({ scope, provider ->
            val lookup = PlaybackLookup(applicationContext, scope, provider, catalogue).openBest(videoIdentity, refreshTorBox)
            CataloguePlaybackOptions(videoIdentity, lookup)
        }) { result ->
            val options = result.getOrElse { CataloguePlaybackOptions(videoIdentity, failedSourceLookup(it)) }
            val opened = options.lookup.opened
            if (opened != null) {
                catalogueResultsView?.removeAllViews()
                playResolved(opened)
            } else {
                catalogueSources = options
                catalogueResultsView?.let { renderCatalogueSources(it, options) }
            }
        }
        activeCatalogueSearch = key
        renderCatalogueLookup(view, key)
        if (reveal) pageScroll?.run {
            post {
                if (view.isAttachedToWindow) {
                    if (reducedMotion) scrollTo(0, view.top) else smoothScrollTo(0, view.top)
                }
            }
        }
    }

    private fun findingSourceRow(cancel: () -> Unit) = row().apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(4), 0, dp(4))
        val indicator = if (reducedMotion) View(this@MainActivity).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setStroke(dp(2), muted)
            }
        } else ProgressBar(this@MainActivity, null, android.R.attr.progressBarStyleSmall).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(liveAccent)
        }
        indicator.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        addView(indicator, LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(9) })
        addView(text("Finding source…", 15).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }, weighted())
        addView(action("Cancel search", click = cancel))
    }

    private fun renderCatalogueLookup(view: LinearLayout, key: Triple<String, Int?, Int?>) {
        view.removeAllViews()
        view.addView(findingSourceRow {
            if (activeCatalogueSearch == key && view === catalogueResultsView) {
                requestScope?.playbackTrace?.stage("Search canceled by user")
                cancelProviderRequest()
                view.removeAllViews()
            }
        })
    }

    private fun failedSourceLookup(failure: Throwable): PlaybackLookupResult {
        val outcome = when ((failure as? ProviderFailure)?.problem) {
            ProviderProblem.CONFIGURATION -> SourceLookupOutcome.CONNECTIONS_REQUIRED
            ProviderProblem.FILE -> SourceLookupOutcome.FILE_UNCONFIRMED
            ProviderProblem.FLAGGED -> SourceLookupOutcome.FLAGGED
            else -> SourceLookupOutcome.INCOMPLETE
        }
        return PlaybackLookupResult(opened = null, emptyMessage = failureMessage(failure),
            showConnections = outcome == SourceLookupOutcome.CONNECTIONS_REQUIRED, outcome = outcome)
    }

    private fun renderSourceLookupMessage(view: LinearLayout, lookup: PlaybackLookupResult, retry: () -> Unit) {
        val message = when (lookup.outcome) {
            SourceLookupOutcome.CHOOSE_FILE -> "Choose a file"
            SourceLookupOutcome.NO_MATCH -> if (lookup.sources.isEmpty()) "No matching source found."
                else "No matching source is ready to play."
            SourceLookupOutcome.CONNECTIONS_REQUIRED -> "Connect a discovery source to find this title."
            SourceLookupOutcome.INCOMPLETE -> "Couldn’t complete the search."
            SourceLookupOutcome.FLAGGED -> lookup.emptyMessage
            SourceLookupOutcome.FILE_UNCONFIRMED -> if (lookup.emptyMessage == invalidFlagMessage) invalidFlagMessage
                else "Couldn’t confirm a playable file for this source."
        }
        view.addView(text(message, 15))
        if (lookup.outcome == SourceLookupOutcome.INCOMPLETE) view.addView(action("Retry", click = retry))
        if (lookup.showConnections) view.addView(action("Open Connections") { show("connections") })
    }

    private fun renderSourceLookupDetails(view: LinearLayout, lookup: PlaybackLookupResult) {
        val notes = (listOf(lookup.emptyMessage) + lookup.notices + lookup.searchDetails).distinct()
        val details = column().apply {
            visibility = View.GONE
            notes.forEach { addView(text(it, 14)) }
        }
        lateinit var toggle: Button
        toggle = action("Details") {
            val opening = details.visibility != View.VISIBLE
            details.visibility = if (opening) View.VISIBLE else View.GONE
            toggle.text = if (opening) "Hide details" else "Details"
        }
        view.addView(toggle)
        view.addView(details)
    }

    private fun playResolved(opened: OpenedVideo) {
        opened.episodeRequest?.let { request ->
            if (!allowDriveEntertainment { playResolved(opened) }) return
            audio?.pause()
            motion.videoActive = true
            startActivity(Intent(this, PlaybackActivity::class.java).putExtra(playbackMovieExtra, request))
            return
        }
        library.add(listOf(opened.entry))
        importedItems = library.entries()
        playVideo(opened.entry, opened.uri, opened.alternatives)
    }

    private fun renderCatalogueSources(view: LinearLayout, options: CataloguePlaybackOptions) {
        view.removeAllViews()
        val candidates = options.lookup.candidates
        val fileUnconfirmed = options.lookup.outcome in setOf(SourceLookupOutcome.FILE_UNCONFIRMED, SourceLookupOutcome.FLAGGED)
        val showOutcome = candidates.isEmpty() || fileUnconfirmed || options.lookup.outcome == SourceLookupOutcome.CHOOSE_FILE
        if (showOutcome) renderSourceLookupMessage(view, options.lookup) { lookupTitleSources(options.identity, view) }
        if (candidates.isNotEmpty()) {
            view.addView(text(if (fileUnconfirmed) "Matching files" else "Available files", 21, true))
            candidates.take(16).forEach { candidate ->
                val entry = candidate.entry
                val status = text("", 14)
                val file = entry.originalName.ifBlank { entry.title }
                val source = if (candidate.onDevice) "On this device" else
                    TorBoxRef.parse(entry.uri)?.let { "TorBox · ${it.group.label}" } ?: "Direct stream"
                val label = if (candidate.match == PlayMatch.POSSIBLE) "$source · Check title or year" else source
                val open = {
                    status.text = "Opening video…"
                    requestProviders({ scope, provider -> PlaybackLookup(applicationContext, scope, provider).selected(options.identity, candidate, candidates) }) { result ->
                        result.onSuccess(::playResolved).onFailure { status.text = failureMessage(it) }
                    }
                }
                view.addView(mediaRow(file, label, artworkView(OrbitStyle.film)) {
                    if (candidate.match == PlayMatch.VERIFIED) open() else {
                        AlertDialog.Builder(this).setTitle("Confirm playback source")
                            .setMessage("Does this file match ${options.identity.match.display}?\n\n$file")
                            .setPositiveButton("Play this file") { _, _ -> open() }
                            .setNegativeButton("Cancel", null).showOrbitDialog()
                    }
                })
                view.addView(status)
            }
            if (!showOutcome && options.lookup.showConnections) view.addView(action("Open Connections") { show("connections") })
        }
        showProviderResults(view, ProviderResults(emptyList(), options.lookup.sources, emptyList(), options.identity.match),
            showEmpty = false, videoIdentity = options.identity)
        renderSourceLookupDetails(view, options.lookup)
        val providers = DirectProviders(this, RequestScope())
        if (providers.configured(Provider.TORBOX)) {
            val plan = ProviderSearchPreferences(settings)
            view.addView(action("Browse TorBox files", click = ::openTorBox))
            view.addView(action("Play a TorBox magnet") { torBoxMagnetDialog(view, options.identity) })
            if (plan.enabled(ProviderSearchMethod.TORBOX) && options.lookup.sources.isEmpty() && candidates.isEmpty()) {
                view.addView(action("Refresh TorBox library") {
                    lookupTitleSources(options.identity, view, refreshTorBox = true)
                })
            }
            val selected = listOfNotNull(
                providers.torznabConnection().takeIf { plan.enabled(ProviderSearchMethod.TORZNAB) },
                OptionalDiscovery.AVAILABILITY.takeIf { plan.enabled(ProviderSearchMethod.AVAILABILITY) && options.identity.imdb != null },
            )
            selected.filter { providers.status(it).configured }.forEach { source ->
                view.addView(action("Search ${source.label.lowercase(java.util.Locale.ROOT)}") {
                    catalogueOptionalSources(view, options, source)
                })
            }
        }
    }

    private fun catalogueOptionalSources(view: LinearLayout, options: CataloguePlaybackOptions, source: OptionalDiscovery) {
        view.findViewWithTag<View>("optional-provider-progress")?.let(view::removeView)
        val feedback = text("Checking ${source.label}…", 14).apply { tag = "optional-provider-progress" }
        view.addView(feedback)
        requestProviders({ _, providers -> providers.optionalSources(options.identity.match, source) }) { result ->
            if (!view.isAttachedToWindow || catalogueSources !== options) return@requestProviders
            result.onSuccess { found ->
                if (found.sources.isEmpty()) {
                    feedback.text = found.warnings.firstOrNull() ?: "${source.label} returned no matching releases."
                    return@onSuccess
                }
                val references = (options.lookup.sources + found.sources).groupBy(DiscoveredSource::hash).values.map { rows ->
                    rows.firstOrNull { it.cached == true } ?: rows.first()
                }
                val updated = options.copy(lookup = options.lookup.copy(sources = references,
                    notices = (options.lookup.notices + found.warnings).distinct()))
                catalogueSources = updated
                renderCatalogueSources(view, updated)
            }.onFailure { feedback.text = failureMessage(it) }
        }
    }

    private fun torBoxMagnetDialog(view: LinearLayout, identity: VideoIdentity) {
        val input = field("Magnet link").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        val content = column().apply {
            setPadding(dp(18), dp(8), dp(18), dp(8))
            addView(text("Paste an authorized magnet for this title. Orbit opens it if TorBox has it cached.", 14))
            addView(input)
        }
        val dialog = AlertDialog.Builder(this).setTitle("Play a TorBox magnet").setView(content)
            .setNegativeButton("Cancel", null).setPositiveButton("Check and play", null).create()
        dialog.showOrbitDialog()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val magnet = input.text.toString().trim()
            if (magnetHash(magnet) == null) {
                input.error = "Enter a valid torrent magnet link."
                return@setOnClickListener
            }
            dialog.dismiss()
            val progress = text("Checking the TorBox cache…", 15)
            view.addView(progress)
            requestProviders({ scope, provider ->
                PlaybackLookup(applicationContext, scope, provider).openCachedMagnet(identity, magnet) { message ->
                    runOnUiThread { if (progress.isAttachedToWindow) progress.text = message }
                }
            }) { result ->
                result.onSuccess(::playResolved).onFailure {
                    if (it is ChooseFile) renderCatalogueSources(view, CataloguePlaybackOptions(it.target,
                        PlaybackLookupResult(null, it.files, outcome = SourceLookupOutcome.CHOOSE_FILE)))
                    else progress.text = failureMessage(it)
                }
            }
        }
    }

    private fun showProviderResults(view: LinearLayout, result: ProviderResults, showEmpty: Boolean = true,
                                    videoIdentity: VideoIdentity? = null) {
        fun torBoxItems() {
            if (result.files.isEmpty()) return
            view.addView(text("TorBox library", 21, true))
            result.files.forEach { torFileButton(view, it, result.identity, videoIdentity) }
        }
        fun discoveredItems() {
            val connected = DirectProviders(this, RequestScope()).configured(Provider.TORBOX)
            for ((provider, sources) in result.sources.groupBy(DiscoveredSource::provider)) {
                view.addView(text(if (provider == Provider.TORBOX) "Discovery results" else "Orion sources", 21, true))
                sources.take(12).forEach { source ->
                    val details = listOfNotNull(source.resolution, source.codec, source.audio, source.container,
                        source.bytes?.takeIf { it > 0 }?.let { android.text.format.Formatter.formatFileSize(this, it) },
                        if (source.cached == true) "TorBox cached" else null).map(String::trim).filter {
                            when (it.lowercase(java.util.Locale.ROOT)) {
                                "", "null", "undefined", "nan" -> false
                                else -> true
                            }
                        }
                    view.addView(text(source.title, 17, true))
                    if (details.isNotEmpty()) view.addView(text(details.joinToString(" · "), 14))
                    val status = text("", 14)
                    val matchingFiles = column()
                    val button = action(if (connected) "Save to TorBox" else "Connect TorBox") {
                        if (!connected) show("connections")
                        else {
                            status.text = "Adding to TorBox…"
                            val addButton = view.findViewWithTag<Button>(source.hash)
                            addButton?.isEnabled = false
                            requestProviders({ _, p ->
                                val id = p.addToTorBox(source)
                                    ?: throw ProviderFailure("TorBox did not confirm the save. Check TorBox files before trying again.")
                                p.savedDownloadFiles(id)
                            }) { response ->
                                response.onSuccess { files ->
                                    status.text = torBoxSaveMessage(files)
                                    val target = videoIdentity?.match ?: result.identity
                                    val exact = files.filter { file ->
                                        target == null || file.identity?.let(target::playMatch) != null
                                    }
                                    if (target != null && exact.any { it.identity?.let(target::playMatch) == PlayMatch.POSSIBLE })
                                        status.text = "Choose a file"
                                    exact.forEach { torFileButton(matchingFiles, it, target, videoIdentity) }
                                    if (files.isNotEmpty() && exact.isEmpty()) {
                                        status.text = "Added to TorBox. Choose the matching episode under TorBox files."
                                    }
                                }.onFailure {
                                    addButton?.isEnabled = true
                                    status.text = failureMessage(it)
                                }
                            }
                        }
                    }.apply { tag = source.hash }
                    view.addView(button)
                    view.addView(status)
                    view.addView(matchingFiles)
                }
            }
        }
        torBoxItems()
        discoveredItems()
        if (showEmpty && result.files.isEmpty() && result.sources.isEmpty()) view.addView(text("No matching provider sources.", 15))
        val warnings = if (page == "search") result.warnings.map { it.substringAfter(" · ") }.distinct()
        else result.warnings
        warnings.forEach { view.addView(text(it, 14)) }
    }

    private fun connections() {
        val glass = settingsSubpage("Connections", SettingsSection.PROVIDERS)
        val current = DirectProviders(this, RequestScope())
        glass.addCard(body, "Direct providers", "Connections run on this Android device.") {
            addView(glass.command("Sign in to Orbit to import keys", OrbitStyle.profile, outlined = true) { orbitTransferDialog() })
            Provider.entries.forEach { provider ->
                val status = current.status(provider)
                val summary = when {
                    !current.enabled(provider) -> "Disabled"
                    provider == Provider.IMDB && !status.configured &&
                        runCatching { current.credentials.imdbKey() != null }.getOrDefault(false) -> "API key imported · Add AWS access details"
                    else -> providerSummary(status, credentialsRequired = true)
                }
                addView(glass.command(provider.label, SettingsGlass.connections, summary, trailing = SettingsGlass.chevron,
                    accessLabel = "Configure ${provider.label}") { providerDialog(provider) })
            }
        }
        glass.addCard(body, "Provider tools") {
            addView(glass.command("Browse TorBox files", OrbitStyle.film, trailing = SettingsGlass.chevron) { openTorBox() })
            addView(glass.command("YouTube / yt-dlp", OrbitStyle.music, trailing = SettingsGlass.chevron) { show("youtube") })
        }
        glass.addCard(body, "Subtitles") {
            val preferences = SubtitlePreferences(this@MainActivity)
            val summary = when {
                !preferences.enabled -> "Disabled"
                runCatching { current.credentials.openSubtitles() }.getOrNull() == null -> "Configuration required"
                else -> subtitleServiceMessage(JSONObject().put("status", settings.getString("opensubtitles-status", "ready"))
                    .put("allowance", runCatching { JSONObject(settings.getString("opensubtitles-allowance", "{}").orEmpty()) }.getOrNull()))
            }
            addView(glass.command("OpenSubtitles", SettingsGlass.connections, summary,
                trailing = SettingsGlass.chevron) { OpenSubtitlesDialog(this@MainActivity) { render() }.show() })
        }
        searchFunctions(glass, current)
        glass.addCard(body, "Optional discovery", if (current.hasDiscoveryConfiguration())
            "Live title queries use a configured service. RSS feeds and imported catalogues search catalogue entries."
            else "External discovery is not configured. Add a source to search beyond your libraries.") {
            addView(glass.command("Direct Torznab", SettingsGlass.connections,
                "Search from this device · " + providerSummary(current.status(OptionalDiscovery.DIRECT_TORZNAB)),
                trailing = SettingsGlass.chevron) {
                localDiscoveryEndpointDialog(current, LocalDiscoverySource.LIVE)
            })
            addView(glass.command("Local discovery sources", SettingsGlass.connections,
                "Imported catalogues, RSS subscriptions, and live queries", trailing = SettingsGlass.chevron) {
                localDiscoveryDialog()
            })
            addView(glass.command("Availability service", SettingsGlass.connections,
                "Configured HTTPS service required · " + providerSummary(current.status(OptionalDiscovery.AVAILABILITY))) {
                torBoxAvailabilityDialog()
            })
            addView(glass.command("Hosted Torznab", SettingsGlass.connections,
                "Configured HTTPS server required · " + providerSummary(current.status(OptionalDiscovery.REMOTE_TORZNAB))) {
                hostedTorznabDialog(current)
            })
            addView(glass.command("Paired Torznab computer", SettingsGlass.connections,
                "Personal computer required · ${providerSummary(current.status(OptionalDiscovery.PAIRED_TORZNAB))}") {
                torznabComputerDialog(current)
            })
        }
        glass.addCard(body, "Connection preferences") {
            preferenceChoice(glass, "Connection timeout", "provider-timeout", listOf("5 s", "12 s", "20 s", "30 s"), listOf(5, 12, 20, 30), 12)
            preferenceChoice(glass, "TorBox search response timeout", "torbox-search-response",
                listOf("15 s", "30 s", "45 s", "60 s"), listOf(15, 30, 45, 60), 30)
            preferenceChoice(glass, "TorBox search retry", "torbox-search-retries",
                listOf("Off", "Once"), listOf(0, 1), 1)
            preferenceToggle(glass, "Wi-Fi-only downloads", "downloads-wifi", true)
            preferenceToggle(glass, "Allow metered streaming", "mobile-streaming", true)
            preferenceChoice(glass, "Streaming memory per reader", "stream-blocks", listOf("2 MB", "4 MB", "8 MB", "16 MB"),
                listOf(4, 8, 16, 32), 8)
        }
        glass.addCard(body, "Diagnostics", "Video engine · mpv\nDownload engine · Android scheduled jobs") {
            PlaybackDiagnostics.latest?.let { trace ->
                addView(glass.command("Copy playback diagnostics", OrbitStyle.info) {
                    getSystemService(android.content.ClipboardManager::class.java)
                        .setPrimaryClip(android.content.ClipData.newPlainText("Orbit playback diagnostics", trace.report()))
                    android.widget.Toast.makeText(this@MainActivity, "Playback diagnostics copied", android.widget.Toast.LENGTH_SHORT).show()
                })
            }
            preferenceChoice(glass, "Simultaneous downloads", "downloads-concurrency", listOf("1", "2", "3"), listOf(1, 2, 3), 1)
            val storage = android.text.format.Formatter.formatFileSize(this@MainActivity, filesDir.usableSpace)
            addView(glass.command("Downloads and storage", SettingsGlass.download, "$storage available",
                trailing = SettingsGlass.chevron) { show("downloads") })
            addView(glass.command("Provider credits", OrbitStyle.info) { catalogueCredits() })
        }
    }

    private fun searchFunctions(glass: SettingsGlass, providers: DirectProviders) {
        val plan = ProviderSearchPreferences(settings)
        glass.addCard(body, "Search Functions", "Orbit waits for each enabled, configured method in this order.") {
            val torznab = providers.torznabConnection()
            ProviderSearchMethod.entries.forEachIndexed { index, method ->
                if (index > 0) addView(glass.divider())
                if (method == ProviderSearchMethod.TORZNAB) {
                    torznabSearchMode(glass, this, plan, providers, torznab, "${index + 1}. ${method.label}")
                    return@forEachIndexed
                }
                val status = when (method) {
                    ProviderSearchMethod.LOCAL, ProviderSearchMethod.BLENDER -> null
                    ProviderSearchMethod.TORBOX -> providers.status(Provider.TORBOX)
                    ProviderSearchMethod.TORBOX_API -> providers.torBoxApiSearchStatus()
                    ProviderSearchMethod.TORZNAB -> null
                    ProviderSearchMethod.ORION -> providers.status(Provider.ORION)
                    ProviderSearchMethod.AVAILABILITY -> providers.status(OptionalDiscovery.AVAILABILITY)
                }
                val dependency = when (method) {
                    ProviderSearchMethod.LOCAL -> "Files and saved copies on this device"
                    ProviderSearchMethod.TORBOX -> "Direct TorBox connection"
                    ProviderSearchMethod.TORBOX_API -> "Fresh search of your TorBox downloads"
                    ProviderSearchMethod.TORZNAB -> ""
                    ProviderSearchMethod.ORION -> "Uses TorBox to verify and open files"
                    ProviderSearchMethod.AVAILABILITY -> "Requires a configured HTTPS service and TorBox"
                    ProviderSearchMethod.BLENDER -> "Searches Blender Studio’s open films and checks TorBox for a cached copy"
                }
                val step = providers.searchStep(method, plan, torznab)
                val summary = if (step.availability == SearchAvailability.READY) status?.let { providerSummary(it) } ?: "Ready"
                    else listOfNotNull(step.availability.label, step.detail).joinToString(" · ")
                val detail = "$summary · $dependency"
                glass.toggle(this, "${index + 1}. ${method.label}", plan.enabled(method), detail) { checked ->
                    plan.setEnabled(method, checked)
                    render()
                }
                if (status != null) addView(glass.command("Connection details", SettingsGlass.connections,
                    accessLabel = "Connection details for ${method.label}") {
                    when (method) {
                        ProviderSearchMethod.TORBOX, ProviderSearchMethod.TORBOX_API -> providerDialog(Provider.TORBOX)
                        ProviderSearchMethod.ORION -> providerDialog(Provider.ORION)
                        ProviderSearchMethod.AVAILABILITY -> torBoxAvailabilityDialog()
                        ProviderSearchMethod.TORZNAB, ProviderSearchMethod.LOCAL, ProviderSearchMethod.BLENDER -> Unit
                    }
                })
            }
        }
    }

    private fun torznabSearchMode(glass: SettingsGlass, container: LinearLayout, plan: ProviderSearchPreferences,
                                  providers: DirectProviders, selected: OptionalDiscovery?, label: String) {
        val mode = plan.discoveryMode()
        lateinit var picker: View
        val step = providers.searchStep(ProviderSearchMethod.TORZNAB, plan, selected)
        val summary = if (step.availability == SearchAvailability.READY)
            selected?.let { if (it == OptionalDiscovery.IMPORTED_CATALOGUE) "Ready · Searches this device" else providerSummary(providers.status(it)) }
            else listOfNotNull(step.availability.label, step.detail).joinToString(" · ")
        picker = glass.command(label, SettingsGlass.connections, listOfNotNull(mode.label, summary).distinct().joinToString(" · "),
            trailing = SettingsGlass.chevron) {
            glass.popup(picker, "Discovery mode", preserveScroll = true, animate = !reducedMotion) { panel, menu ->
                DiscoveryMode.entries.forEach { choice ->
                    panel.addView(glass.command(choice.label, selected = mode == choice) {
                        menu.dismiss()
                        if (choice == DiscoveryMode.DIRECT && (!providers.credentials.hasLocalDiscovery(LocalDiscoverySource.LIVE) ||
                                providers.localDiscovery.needsLiveTest())) {
                            localDiscoveryEndpointDialog(providers, LocalDiscoverySource.LIVE)
                        } else {
                            plan.setDiscoveryMode(choice)
                            render()
                        }
                    })
                }
            }
        }.apply { tag = "discovery-mode-picker" }
        container.addView(picker)
        when (mode) {
            DiscoveryMode.LOCAL -> container.addView(glass.command("Manage local sources", SettingsGlass.connections,
                "Imported catalogues, RSS subscriptions, and direct Torznab queries",
                trailing = SettingsGlass.chevron) { localDiscoveryDialog() })
            DiscoveryMode.IMPORTED -> container.addView(glass.command("Manage imported catalogues", SettingsGlass.connections,
                "Searches saved entries on this device", trailing = SettingsGlass.chevron) { localDiscoveryDialog() })
            DiscoveryMode.RSS, DiscoveryMode.DIRECT -> {
                val source = if (mode == DiscoveryMode.RSS) LocalDiscoverySource.FEED else LocalDiscoverySource.LIVE
                val dependency = if (mode == DiscoveryMode.RSS) "Searches entries from an authorized feed"
                    else "This device contacts your Torznab indexer directly"
                container.addView(glass.command("Connection details", SettingsGlass.connections, dependency,
                    trailing = SettingsGlass.chevron) { localDiscoveryEndpointDialog(providers, source) })
            }
            DiscoveryMode.REMOTE -> {
                lateinit var remote: View
                remote = glass.command("Remote Torznab connection", SettingsGlass.connections,
                    selected?.label ?: "Select a connection", trailing = SettingsGlass.chevron) {
                    glass.popup(remote, "Remote connection", preserveScroll = true, animate = !reducedMotion) { panel, menu ->
                        ProviderSearchPreferences.torznabConnections.forEach { source ->
                            panel.addView(glass.command(source.label, subtitle = providerSummary(providers.status(source)),
                                selected = source == selected) {
                                plan.setTorznabConnection(source)
                                menu.dismiss()
                                render()
                            })
                        }
                    }
                }
                container.addView(remote)
                container.addView(glass.command("Connection details", SettingsGlass.connections,
                    accessLabel = "Connection details for Torznab Fallback") {
                    if (selected == OptionalDiscovery.PAIRED_TORZNAB) torznabComputerDialog(providers)
                    else hostedTorznabDialog(providers)
                })
            }
            DiscoveryMode.DISABLED -> Unit
        }
    }

    private fun providerSummary(status: ProviderStatus, credentialsRequired: Boolean = false) = when {
        !status.enabled -> "Disabled"
        !status.configured -> if (credentialsRequired) "Credentials missing" else "Configuration required"
        status.failed -> listOfNotNull(status.problem?.searchStatus(), status.lastError).distinct().joinToString(" · ")
        status.time == 0L -> "Configured · Test connection to verify"
        status.latency > 0 -> "Ready · Last verified response in ${status.latency} ms"
        else -> "Ready · Verified response"
    }

    private fun providerDiagnostics(status: ProviderStatus, authentication: Boolean = true): String {
        val tested = status.time > 0 || status.failed
        val problem = status.problem.takeIf { status.failed }
        val connected = tested && problem !in setOf(ProviderProblem.DNS, ProviderProblem.TIMEOUT,
            ProviderProblem.TLS, ProviderProblem.UNREACHABLE, ProviderProblem.CONFIGURATION, ProviderProblem.RUNTIME)
        val endpoint = when (problem) {
            ProviderProblem.DNS -> "DNS resolution failed"
            ProviderProblem.TIMEOUT -> "Request timed out"
            ProviderProblem.TLS -> "TLS validation failed"
            ProviderProblem.UNREACHABLE -> "Unreachable"
            ProviderProblem.RUNTIME -> "Provider runtime unavailable"
            else -> if (connected) "HTTPS endpoint replied" else "Awaiting a connection test"
        }
        val date = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT)
        return buildList {
            add("Endpoint · $endpoint")
            if (authentication) add("Authentication · " + when (problem) {
                ProviderProblem.AUTHENTICATION -> "Credentials rejected"
                ProviderProblem.ACCESS -> "Access denied"
                else -> if (status.time > 0) "Accepted on last successful call" else "Awaiting verification"
            })
            add("API · " + when {
                problem == ProviderProblem.INCOMPATIBLE -> "Incompatible response"
                status.time > 0 -> "Verified response"
                else -> "Awaiting verification"
            })
            if (status.time > 0) add("Last success · ${date.format(status.time)} · ${status.latency} ms")
            if (status.lastError != null) add("Last error · ${status.lastError}")
        }.joinToString("\n")
    }

    private fun youtubeSettings() {
        val glass = settingsSubpage("YouTube / yt-dlp", SettingsSection.PROVIDERS)
        glass.addCard(body, "Runtime", "Orbit runs the bundled tools on this device. Runtime updates arrive with Orbit updates.") {
            preferenceToggle(glass, "Enable yt-dlp", "youtube-enabled", true)
            val runtime = glass.label("Test the runtime to check its installed tools.", 13, color = muted).also(::addView)
            addView(glass.command("Test Runtime", OrbitStyle.info) { action ->
                action.isEnabled = false
                runtime.text = "Testing yt-dlp, Python, FFmpeg, FFprobe and QuickJS…"
                requestProviders({ _, _ -> DeviceMusicSearch(applicationContext).runtimeReport() }) { result ->
                    action.isEnabled = true
                    runtime.text = result.fold({ it.summary() }, ::failureMessage)
                }
            })
        }
        glass.addCard(body, "Downloads", "Search or paste a YouTube video or playlist URL in Music.") {
            addView(glass.command("Open YouTube search", OrbitStyle.search) {
                mode = "music"
                show("search")
            })
            addView(glass.command("Open download queue", SettingsGlass.download) { show("downloads") })
            preferenceChoice(glass, "Audio format", "youtube-audio-format", youtubeAudioFormats)
            preferenceChoice(glass, "MP3 quality", "youtube-audio-quality", listOf("320", "256", "192", "128"))
            addView(glass.label("MP3 quality sets the output encoding bitrate. Source quality is unchanged.", 13, color = muted))
            preferenceChoice(glass, "Video container", "youtube-video-format", listOf("mkv", "mp4", "original"))
            preferenceToggle(glass, "Wi-Fi-only downloads", "downloads-wifi", true)
            preferenceChoice(glass, "Simultaneous downloads", "downloads-concurrency", listOf("1", "2", "3"), listOf(1, 2, 3), 1)
            preferenceChoice(glass, "Delay between YouTube jobs", "youtube-job-delay",
                listOf("None", "2 seconds", "5 seconds", "10 seconds"), listOf(0, 2, 5, 10), 0)
            for ((key, label) in listOf("youtube-music-directory" to "Music download folder", "youtube-video-directory" to "Video download folder")) {
                val location = if (settings.getString(key, "").isNullOrBlank()) "Orbit storage" else "Selected folder"
                glass.option(this, label, location) { chooseDownloadFolder(key, label, it) }
            }
            if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                addView(glass.command("Enable download notifications", SettingsGlass.download) {
                    requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 917)
                })
            }
        }
        val credentials = ProviderCredentials(this)
        val configured = credentials.hasYoutubeCookies()
        glass.addCard(body, "Authentication",
            if (configured) "A private cookie file is stored on this device." else "No cookie file imported.") {
            preferenceToggle(glass, "Enable authenticated requests", "youtube-auth", false)
            val accountLabel = settings.getString("youtube-account-label", "").orEmpty()
            addView(glass.command("Set account label", OrbitStyle.profile, accountLabel.takeIf(String::isNotBlank)) {
                val label = field("Optional account label").apply { setText(accountLabel) }
                AlertDialog.Builder(this@MainActivity).setTitle("YouTube account label").setView(label)
                    .setNegativeButton("Cancel", null).setPositiveButton("Save") { _, _ ->
                        settings.edit().putString("youtube-account-label", label.text.toString().trim().take(60)).apply()
                        render()
                    }.showOrbitDialog()
            })
            val last = settings.getLong("youtube-auth-last", 0)
            if (last > 0) addView(glass.label("Last authenticated request · " +
                android.text.format.DateFormat.getMediumDateFormat(this@MainActivity).format(last), 13, color = muted))
            addView(glass.command(if (configured) "Replace cookies.txt" else "Import cookies.txt", OrbitStyle.library) {
                @Suppress("DEPRECATION")
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 914)
            })
            if (configured) {
                addView(glass.command("Test authentication", SettingsGlass.connections) { testYoutubeAuthentication() })
                addView(glass.command("Remove cookies", OrbitStyle.close) {
                    credentials.forgetYoutubeCookies()
                    settings.edit().remove("youtube-auth-last").putBoolean("youtube-auth", false).apply()
                    render()
                })
            }
        }
    }

    private fun testYoutubeAuthentication() {
        val url = field("YouTube URL your account can access")
        AlertDialog.Builder(this).setTitle("Test authentication").setView(url)
            .setNegativeButton("Cancel", null).setPositiveButton("Test") { _, _ ->
                val raw = url.text.toString()
                val previous = settings.getLong("youtube-auth-last", 0)
                requestProviders({ _, _ ->
                    if (youtubeTarget(raw)?.startsWith("https://www.youtube.com/watch?") != true) {
                        throw ProviderFailure("Enter a YouTube video URL.")
                    }
                    DeviceMusicSearch(applicationContext).search(raw, java.util.UUID.randomUUID().toString())
                }) { result ->
                    val message = result.fold({
                        if (settings.getLong("youtube-auth-last", 0) > previous) "YouTube accepted the imported session."
                        else "The request succeeded without using cookies."
                    }, ::failureMessage)
                    AlertDialog.Builder(this).setMessage(message).setPositiveButton("OK", null).showOrbitDialog()
                }
            }.showOrbitDialog()
    }

    private fun torBoxAvailabilityDialog() {
        val current = DirectProviders(this, RequestScope())
        val source = OptionalDiscovery.AVAILABILITY
        val content = column().apply { setPadding(dp(18), dp(8), dp(18), dp(8)) }
        content.addView(text("Use an HTTPS service that supports the desktop TorBox availability format. " +
            "It receives IMDb and episode identifiers when you request a search. Clear the address to disable it.", 14))
        val address = field("HTTPS base address").apply {
            setText(settings.getString("torbox-availability-base", ""))
            isSaveEnabled = false
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        content.addView(address)
        val imdb = field("IMDb ID to test").apply { setSingleLine() }
        content.addView(imdb)
        val status = text(providerDiagnostics(current.status(source), authentication = false), 14)
        content.addView(status)
        val dialog = discoveryDialog(source, content)
        content.addView(action("Test connection") {
            val base = torBoxAvailabilityBase(address.text.toString())
            val testId = imdb.text.toString().trim()
            if (base == null) {
                address.error = "Enter an HTTPS base address without credentials, a query, or a fragment."
                return@action
            }
            if (!imdbPattern.matches(testId)) {
                imdb.error = "Enter the IMDb ID of a title you can access."
                return@action
            }
            testDiscovery(dialog, status, source, authentication = false) { it.testAvailability(base, testId) }
        })
        content.addView(action("Save", true) {
            val value = address.text.toString().trim()
            if (value.isNotEmpty() && torBoxAvailabilityBase(value) == null) {
                address.error = "Enter an HTTPS base address without credentials, a query, or a fragment."
            } else {
                if (value != settings.getString("torbox-availability-base", "")) current.resetStatus(source.name)
                settings.edit().putString("torbox-availability-base", value).apply()
                dialog.dismiss()
            }
        })
        dialog.showOrbitDialog()
    }

    private fun localDiscoveryDialog(message: String? = null) {
        val current = DirectProviders(this, RequestScope())
        val sources = column()
        val content = column().apply {
            setPadding(dp(18), dp(8), dp(18), dp(8))
            message?.let { addView(text(it, 14)) }
            addView(text("Imported catalogues are snapshots. Subscribed RSS feeds refresh on demand. Live queries send the selected title to the source you configure.", 14))
            addView(sources)
        }
        val dialog = discoveryDialog(OptionalDiscovery.LOCAL_TORZNAB, content)
        content.addView(action("Import Torznab RSS catalogue") {
            dialog.dismiss()
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 915)
        })
        LocalDiscoverySource.entries.forEach { source ->
            content.addView(action(source.label) {
                dialog.dismiss()
                localDiscoveryEndpointDialog(current, source)
            })
        }
        dialog.showOrbitDialog()
        sources.addView(text("Reading imported catalogues…", 14))
        requestProviders({ _, providers -> providers.localTorznab.catalogues() }) { result ->
            if (!dialog.isShowing) return@requestProviders
            sources.removeAllViews()
            result.onSuccess { catalogues ->
                if (catalogues.isEmpty()) sources.addView(text("No imported catalogues", 14))
                catalogues.forEach { catalogue ->
                    sources.addView(text("${catalogue.label} · ${catalogue.entries} references", 14))
                    sources.addView(action("Remove ${catalogue.label}") {
                        AlertDialog.Builder(this).setMessage("Remove this imported catalogue from Orbit?")
                            .setNegativeButton("Cancel", null).setPositiveButton("Remove") { _, _ ->
                                requestProviders({ _, providers -> providers.localTorznab.remove(catalogue.id) }) { removed ->
                                    dialog.dismiss()
                                    localDiscoveryDialog(removed.exceptionOrNull()?.let(::failureMessage))
                                }
                            }.showOrbitDialog()
                    })
                }
            }.onFailure { sources.addView(text(failureMessage(it), 14)) }
        }
    }

    private fun localDiscoveryEndpointDialog(current: DirectProviders, source: LocalDiscoverySource) {
        var saved = runCatching { current.credentials.localDiscovery(source) }.getOrNull()
        val feed = source == LocalDiscoverySource.FEED
        val address = field(if (feed) "HTTPS feed URL" else "HTTPS Torznab API URL").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
            setSingleLine()
            setText(saved?.url?.toASCIIString().orEmpty())
        }
        val secret = field(if (feed) "Optional bearer token" else "Optional Torznab API key").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
            setSingleLine()
            if (saved?.key?.isNotEmpty() == true) hint = "Leave blank to keep the credential for this address"
        }
        val useCredential = android.widget.Switch(this).apply {
            text = if (feed) "Use a bearer token" else "Use an API key"
            isChecked = saved?.key?.isNotEmpty() == true
            secret.visibility = if (isChecked) View.VISIBLE else View.GONE
            setOnCheckedChangeListener { _, checked -> secret.visibility = if (checked) View.VISIBLE else View.GONE }
        }
        val status = text("", 14)
        fun showStatus(message: String? = null) {
            val last = current.localDiscovery.lastSuccess(source)
            val whenText = if (last > 0) java.text.DateFormat.getDateTimeInstance().format(java.util.Date(last)) else "Never"
            val activity = if (feed) "Last successful refresh" else "Last successful request"
            status.text = listOfNotNull("$activity · $whenText", message ?: current.localDiscovery.lastError(source)).joinToString("\n")
        }
        showStatus()
        val content = column().apply {
            setPadding(dp(18), dp(8), dp(18), dp(8))
            addView(text(if (feed) "Subscribe to an authorized RSS feed with torrent hashes or magnets. Orbit checks it after 24 hours on the next eligible search."
                else "Enter your authorized indexer’s HTTPS API address. This device sends searches directly to the indexer. Use an independent service to search while your computer is off.", 14))
            addView(address)
            addView(useCredential)
            addView(secret)
            if (feed) addView(android.widget.Switch(this@MainActivity).apply {
                text = "Refresh automatically on eligible searches"
                isChecked = current.localDiscovery.autoRefresh
                setOnCheckedChangeListener { _, checked -> current.localDiscovery.setAutoRefresh(checked) }
            })
            addView(status)
        }
        val dialog = AlertDialog.Builder(this).setTitle(source.label).setView(ScrollView(this).apply { addView(content) })
            .setNegativeButton("Close", null).create().apply { window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE) }
        fun formEndpoint() = source.formEndpoint(address.text.toString(), useCredential.isChecked, secret.text.toString(), saved)
        content.addView(action("Save source", true) {
            val endpoint = formEndpoint()
            if (endpoint == null) {
                if (source.address(address.text.toString()) == null) address.error = "Enter a valid HTTPS address."
                else secret.error = "Enter a valid credential for this address."
                return@action
            }
            val submitted = secret.text.toString()
            requestProviders({ _, providers -> providers.localDiscovery.save(source, endpoint) }) { result ->
                if (dialog.isShowing) {
                    result.onSuccess {
                        saved = endpoint
                        if (secret.text.toString() == submitted) secret.setText("")
                        secret.hint = if (endpoint.key.isNotEmpty()) "Leave blank to keep the credential for this address"
                            else if (feed) "Optional bearer token" else "Optional Torznab API key"
                    }
                    showStatus(result.fold({
                        if (!feed && current.localDiscovery.needsLiveTest()) "Source saved. Test the connection to use it."
                        else "Source saved."
                    }, ::failureMessage))
                }
            }
        })
        if (feed) content.addView(action("Refresh now") {
            val expected = formEndpoint()?.takeIf { it.matchesDiscoveryEndpoint(saved) }
            if (expected == null) {
                showStatus("Save the feed before refreshing it.")
                return@action
            }
            status.text = "Refreshing the authorized feed…"
            requestProviders({ _, providers -> providers.localDiscovery.refreshFeed(manual = true, expected = expected) }) { result ->
                if (dialog.isShowing) showStatus(result.fold({ if (it) "Catalogue refreshed." else "Catalogue is current." }, ::failureMessage))
            }
        })
        else {
            val plan = ProviderSearchPreferences(settings)
            fun testDirect(activate: Boolean) {
                val expected = formEndpoint()?.takeIf { it.matchesDiscoveryEndpoint(saved) }
                if (expected == null) {
                    showStatus("Save the Torznab source before testing it.")
                    return
                }
                status.text = "Testing Torznab capabilities and search…"
                requestProviders({ _, providers -> providers.localDiscovery.testLiveSource(expected) }) { result ->
                    if (dialog.isShowing) showStatus(result.fold({
                        when {
                            !expected.matchesDiscoveryEndpoint(formEndpoint()) || !expected.matchesDiscoveryEndpoint(saved) ->
                                "The source changed. Save and test again."
                            !activate -> "Torznab search verified."
                            else -> {
                                plan.setDiscoveryMode(DiscoveryMode.DIRECT)
                                "Direct Torznab is enabled on this device."
                            }
                        }
                    }, ::failureMessage))
                }
            }
            if (plan.discoveryMode() != DiscoveryMode.DIRECT) {
                content.addView(action("Test and use Direct Torznab") { testDirect(activate = true) })
            }
            content.addView(action("Test connection") { testDirect(activate = false) })
        }
        if (saved != null) content.addView(action("Remove source") {
            requestProviders({ _, providers -> providers.localDiscovery.save(source, null) }) { result ->
                result.onSuccess { dialog.dismiss() }.onFailure { showStatus(failureMessage(it)) }
            }
        })
        dialog.setOnDismissListener {
            cancelProviderRequest()
            if (!isDestroyed && !isFinishing) render()
        }
        dialog.showOrbitDialog()
    }

    private fun hostedTorznabDialog(current: DirectProviders) {
        val source = OptionalDiscovery.REMOTE_TORZNAB
        val saved = runCatching { current.credentials.hostedTorznab() }.getOrNull()
        val address = field("Full HTTPS Torznab API address").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSaveEnabled = false
            setSingleLine()
            setText(saved?.url?.toASCIIString().orEmpty())
        }
        val key = field(if (saved?.key.isNullOrBlank()) "API key (if required)" else "API key saved").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
            setSingleLine()
        }
        val status = text(providerDiagnostics(current.status(source)), 14)
        val content = column().apply {
            setPadding(dp(18), dp(8), dp(18), dp(8))
            addView(text("Use a Torznab server you’re authorized to access. It provides search references. TorBox checks whether the matching file is available.", 14))
            addView(address)
            addView(key)
            addView(status)
        }
        val dialog = discoveryDialog(source, content)
        fun connection(save: Boolean) {
            val url = torBoxAvailabilityBase(address.text.toString())
            if (url == null) {
                address.error = "Enter a full HTTPS API address without credentials, a query, or a fragment."
                return
            }
            val secret = key.text.toString().trim().ifEmpty {
                saved?.key?.takeIf { saved.url == url }.orEmpty()
            }
            val endpoint = TorznabEndpoint(url, secret)
            testDiscovery(dialog, status, source) { providers ->
                providers.testHostedTorznab(endpoint)
                if (save) providers.credentials.saveHostedTorznab(endpoint)
            }
        }
        content.addView(action("Test connection") { connection(save = false) })
        content.addView(action("Test and save", true) { connection(save = true) })
        if (current.credentials.hasHostedTorznab()) content.addView(action("Disconnect") {
            current.credentials.forgetHostedTorznab()
            current.resetStatus(source.name)
            dialog.dismiss()
        })
        dialog.showOrbitDialog()
    }

    private fun discoveryDialog(source: OptionalDiscovery, content: LinearLayout): AlertDialog =
        AlertDialog.Builder(this).setTitle(source.label).setView(ScrollView(this).apply { addView(content) })
            .setNegativeButton("Close", null).create().apply {
                window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                setOnDismissListener {
                    cancelProviderRequest()
                    if (!isDestroyed && !isFinishing) render()
                }
            }

    private fun testDiscovery(dialog: AlertDialog, feedback: TextView, source: OptionalDiscovery,
                              authentication: Boolean = true, test: (DirectProviders) -> Unit) {
        feedback.text = "Testing connection…"
        requestProviders({ _, providers -> test(providers) }) { result ->
            if (!dialog.isShowing) return@requestProviders
            val status = DirectProviders(this, RequestScope()).status(source)
            feedback.text = result.fold({ providerDiagnostics(status, authentication) }, {
                listOf(failureMessage(it), providerDiagnostics(status, authentication)).distinct().joinToString("\n")
            })
        }
    }

    private fun torznabComputerDialog(current: DirectProviders) {
        val source = OptionalDiscovery.PAIRED_TORZNAB
        val credentials = current.credentials
        val address = field("Torznab pairing link").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
            setSingleLine()
        }
        val status = text(providerDiagnostics(current.status(source)), 14)
        val content = column().apply {
            setPadding(dp(18), dp(8), dp(18), dp(8))
            addView(text("This optional search requires the paired computer to be online. TorBox library playback connects directly.", 14))
            addView(address)
            addView(status)
        }
        val dialog = discoveryDialog(source, content)
        content.addView(action("Test connection") {
            val raw = address.text.toString().trim()
            testDiscovery(dialog, status, source) { providers ->
                val server = if (raw.isBlank()) providers.credentials.torznabComputer() else parseTorznabComputer(raw)
                providers.testPairedTorznab(server ?: throw ProviderFailure("Enter a valid Torznab pairing link."))
            }
        })
        content.addView(action("Save", true) {
            val server = parseTorznabComputer(address.text.toString())
            if (server == null) address.error = "Paste the pairing link from your Torznab computer."
            else runCatching { credentials.saveTorznabComputer(server) }
                .onSuccess {
                    current.resetStatus(source.name)
                    dialog.dismiss()
                }
                .onFailure { address.error = "Android could not save the Torznab connection." }
        })
        if (credentials.hasTorznabComputer()) content.addView(action("Disconnect") {
            credentials.forgetTorznabComputer()
            current.resetStatus(source.name)
            dialog.dismiss()
        })
        dialog.showOrbitDialog()
    }

    private fun LinearLayout.preferenceToggle(glass: SettingsGlass, label: String, key: String, default: Boolean) {
        glass.toggle(this, label, settings.getBoolean(key, default)) { enabled ->
            settings.edit().putBoolean(key, enabled).apply()
        }
    }

    private fun catalogueSaved(item: CatalogueItem): Boolean {
        val identity = WatchIdentity.of(VideoIdentity(item.title, item.year, tmdb = item.id),
            list = true, series = item.series)
        return watching.record(identity)?.let { it.status == "saved" }
            ?: streamCache.titles("saved-titles").any { it.route == item.route }
    }

    private fun watchingSummary() = when {
        watching.status.isNotBlank() -> watching.status
        !watching.linked -> "This device is unlinked."
        !watching.active -> "Synchronization paused."
        watching.pending > 0 -> "${watching.pending} changes waiting to sync."
        watching.last > 0 -> "Last synchronized " + java.text.DateFormat.getDateTimeInstance(
            java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(java.util.Date(watching.last))
        else -> "Connecting to Orbit…"
    }

    private fun synchronizationSettings(glass: SettingsGlass, parent: LinearLayout) {
        glass.addCard(parent, "Watching synchronization",
            "Continue watching and recover your Watchlist on linked devices through Orbit.") {
            val status = text(watchingSummary(), 14).also { synchronizationStatus = it }
            addView(status)
            fun action(name: String, value: String = "", complete: (org.json.JSONObject) -> Unit = { render() }) {
                status.text = "Contacting Orbit…"
                watching.deviceAction(name, value) { result ->
                    if (!status.isAttachedToWindow) return@deviceAction
                    result.onSuccess(complete).onFailure { status.text = failureMessage(it) }
                }
            }
            if (!watching.linked) {
                addView(glass.command("Create sync profile") { action("create") })
                addView(glass.command("Join a sync profile") {
                    val code = android.widget.EditText(this@MainActivity).apply {
                        hint = "Link code"
                        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                        setSingleLine()
                    }
                    AlertDialog.Builder(this@MainActivity).setTitle("Join a sync profile").setView(code)
                        .setPositiveButton("Link") { _, _ -> action("join", code.text.toString().trim()) }
                        .setNegativeButton("Cancel", null).showOrbitDialog()
                })
            } else {
                glass.toggle(this, "Automatic synchronization", watching.active) { action("enable", it.toString()) }
                addView(glass.command("Link another device", SettingsGlass.connections) {
                    action("link") { answer ->
                        status.text = watchingSummary()
                        val code = answer.getString("code").chunked(4).joinToString("-")
                        AlertDialog.Builder(this@MainActivity).setTitle("Link another device")
                            .setMessage("Enter this code on the other device within 10 minutes.\n\n$code")
                            .setPositiveButton("Done", null).showOrbitDialog()
                    }
                })
                addView(glass.command("Linked devices", OrbitStyle.profile) {
                    action("devices") { answer ->
                        status.text = watchingSummary()
                        val devices = answer.getJSONArray("devices")
                        val others = (0 until devices.length()).mapNotNull(devices::optJSONObject)
                        val names = others.map { it.optString("label") + if (it.optString("id") == watching.device) " · This device" else "" }
                        AlertDialog.Builder(this@MainActivity).setTitle("Linked devices").setItems(names.toTypedArray()) { _, index ->
                            val target = others[index]
                            if (target.optString("id") != watching.device) AlertDialog.Builder(this@MainActivity)
                                .setTitle("Revoke access for " + target.optString("label") + "?")
                                .setPositiveButton("Revoke") { _, _ -> action("revoke", target.getString("id")) }
                                .setNegativeButton("Cancel", null).showOrbitDialog()
                        }.setNegativeButton("Done", null).showOrbitDialog()
                    }
                })
                addView(glass.command("Disconnect this device") { action("disconnect") })
                addView(glass.command("Delete synced history") {
                    AlertDialog.Builder(this@MainActivity).setTitle("Delete synced history?")
                        .setMessage("This clears progress and Watchlist data shared by all devices in this sync profile.")
                        .setPositiveButton("Delete") { _, _ -> action("delete-history") }
                        .setNegativeButton("Cancel", null).showOrbitDialog()
                })
            }
        }
    }

    private fun bufferingSettings(glass: SettingsGlass, parent: LinearLayout) {
        val preferences = VideoBuffering(settings)
        glass.addCard(parent, "Buffering") {
            glass.option(this, "Buffer profile", preferences.mode.label) { anchor ->
                glass.popup(anchor, "Buffer profile") { panel, menu ->
                    for (mode in VideoBufferMode.entries) panel.addView(glass.command(
                        mode.label, selected = preferences.mode == mode,
                    ) {
                        settings.edit().putString("video-buffer-mode", mode.name).apply()
                        menu.dismiss()
                        render()
                    })
                }
            }
            preferenceToggle(glass, "Continue buffering while paused", "video-buffer-while-paused", true)
            preferenceToggle(glass, "Wi-Fi only for extended buffering", "video-buffer-wifi", true)
            if (preferences.mode == VideoBufferMode.CUSTOM) {
                glass.range(this, "Maximum forward buffer (seconds)", preferences.forwardSeconds, 10, 180) {
                    settings.edit().putInt("video-buffer-seconds", it).apply()
                }
                glass.range(this, "Maximum cache size (MiB)", preferences.maximumMiB, 16, 256) {
                    settings.edit().putInt("video-buffer-mib", it).apply()
                }
            }
            addView(glass.command("Clear temporary video cache", OrbitStyle.close,
                subtitle = "Clears inactive playback files. Offline downloads stay available.") {
                importer.execute {
                    val cleared = VideoRangeFiles.clearInactive(applicationContext)
                    runOnUiThread {
                        if (!isDestroyed) android.widget.Toast.makeText(this@MainActivity,
                            if (cleared) "Temporary video files cleared." else "Some temporary video files could not be cleared.",
                            android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            })
        }
    }

    private fun headphoneSettings(glass: SettingsGlass, parent: LinearLayout) {
        glass.addCard(parent, "Headphone Controls") {
            preferenceToggle(glass, "External media controls", "external-media-controls", true)
            preferenceToggle(glass, "Pause when headphones disconnect", "pause-unplugged", true)
            preferenceToggle(glass, "Resume when headphones reconnect", "resume-headphones", false)
            preferenceChoice(glass, "Video seek interval", "video-seek-seconds",
                listOf("5 seconds", "10 seconds", "15 seconds", "30 seconds"), listOf(5, 10, 15, 30), 10)
            addView(glass.label(audio?.mediaSessionStatus() ?: "Playback service is starting.",
                13, color = muted))
        }
    }

    private fun LinearLayout.preferenceChoice(glass: SettingsGlass, label: String, key: String,
                                               options: List<String>, values: List<Int> = emptyList(), default: Int = 0) {
        val active = (if (values.isEmpty()) options.indexOf(settings.getString(key, options.first()))
            else values.indexOf(settings.getInt(key, default))).coerceAtLeast(0)
        glass.option(this, label, options[active]) { anchor ->
            val menuGlass = SettingsGlass(this@MainActivity, liveAccent)
            menuGlass.popup(anchor, label) { panel, menu ->
                options.forEachIndexed { index, title ->
                    val selected = index == active
                    panel.addView(menuGlass.command(title, selected = selected,
                        trailing = SettingsGlass.check.takeIf { selected }) {
                        val editor = settings.edit()
                        if (values.isEmpty()) editor.putString(key, title) else editor.putInt(key, values[index])
                        editor.apply()
                        menu.dismiss()
                        render()
                    })
                }
            }
        }
    }

    private fun providerDialog(provider: Provider) {
        val content = column().apply { setPadding(dp(18), dp(8), dp(18), dp(8)) }
        fun secret(label: String) = field(label).apply {
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            transformationMethod = android.text.method.PasswordTransformationMethod.getInstance()
        }
        val key = secret(when (provider) {
            Provider.TORBOX -> "TorBox API key"
            Provider.ORION -> "Orion application key"
            Provider.TMDB -> "TMDB API key or read access token"
            Provider.IMDB -> "IMDb API key"
        })
        val user = if (provider == Provider.ORION) secret("Orion user key") else null
        val imdbFields = if (provider == Provider.IMDB) listOf(
            secret("AWS access key ID"),
            secret("AWS secret access key"),
            secret("AWS session token (temporary credentials only)"),
            field("Data Exchange dataset ID").apply { isSaveEnabled = false; setSingleLine() },
            field("Data Exchange revision ID").apply { isSaveEnabled = false; setSingleLine() },
            field("Data Exchange asset ID").apply { isSaveEnabled = false; setSingleLine() },
        ) else emptyList()
        val fields = listOfNotNull(key, user) + imdbFields
        val current = DirectProviders(this, RequestScope())
        val hasImdbKey = provider == Provider.IMDB &&
            runCatching { current.credentials.imdbKey() != null }.getOrDefault(false)
        if (hasImdbKey) key.hint = "IMDb key saved · leave blank to use it"
        content.addView(text(when (provider) {
            Provider.TORBOX -> "Test account access, browse completed files and open compatible videos directly."
            Provider.ORION -> "Orion requires an application key and a user key. It searches source references. TorBox handles file access."
            Provider.TMDB -> "Use your TMDB read access token or API key to search titles, seasons and episodes."
            Provider.IMDB -> "Use your IMDb Graph API subscription through AWS Data Exchange. Enter an AWS key with access to the subscribed asset. IMDb ID searches can then show the title and rating."
        }, 15))
        fun diagnostics(): String = buildList {
            val state = current.status(provider)
            add("Direct HTTPS connection · ${providerSummary(state)}")
            add(providerDiagnostics(state))
            if (provider == Provider.TORBOX) {
                add("Provider engine · Bundled Python")
                TorBoxGroup.entries.forEach { group ->
                    val section = current.torBoxLibraryStatus(group)
                    if (section.time > 0 || section.failed) add("${group.label} · ${providerSummary(section)}")
                }
            }
        }.joinToString("\n")
        val status = text(diagnostics(), 14)
        val dialog = AlertDialog.Builder(this).setTitle(provider.label).setView(ScrollView(this).apply {
            addView(content)
        }).setNegativeButton("Close", null).create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        when (provider) {
            Provider.TMDB -> content.addView(action("Open TMDB API settings") {
                if (!openProviderPage("https://www.themoviedb.org/settings/api")) {
                    status.text = "Open TMDB in a browser and go to Settings, then API."
                }
            })
            Provider.IMDB -> content.addView(action("Get IMDb API credentials") {
                if (!openProviderPage("https://data.imdb.com/documentation/api-documentation/getting-access/")) {
                    status.text = "Open data.imdb.com in a browser and look for Getting Access to the Graph API."
                }
            })
            Provider.TORBOX, Provider.ORION -> Unit
        }
        fields.forEach(content::addView)
        content.addView(status)
        fun connect(saved: Boolean) {
            val newKey = key.text.toString().trim()
            val newUser = user?.text.toString()?.trim().orEmpty()
            val imdb = imdbFields.takeIf { !saved && it.isNotEmpty() }?.map { it.text.toString().trim() }?.let {
                ImdbAccount(newKey, it[0], it[1], it[2], it[3], it[4], it[5])
            }
            status.text = "Testing direct connection…"
            requestProviders({ _, providers ->
                if (saved) providers.testSaved(provider)
                else when (provider) {
                    Provider.TORBOX -> providers.connectTorBox(newKey)
                    Provider.ORION -> providers.connectOrion(newKey, newUser)
                    Provider.TMDB -> providers.connectTmdb(newKey)
                    Provider.IMDB -> {
                        val account = checkNotNull(imdb)
                        val imdbKey = account.apiKey.ifBlank { providers.credentials.imdbKey().orEmpty() }
                        providers.connectImdb(ImdbAccount(imdbKey, account.accessKeyId, account.secretAccessKey,
                            account.sessionToken, account.dataSetId, account.revisionId, account.assetId))
                    }
                }
            }) { result ->
                if (!dialog.isShowing) return@requestProviders
                result.onSuccess {
                    if (!saved) settings.edit().putBoolean("enabled:${provider.name}", true).apply()
                    fields.forEach { it.text.clear() }
                    catalogueSearchResult = null
                    val summary = if (saved) "Connection verified" else "Connection verified and saved securely"
                    status.text = "$summary\n" + diagnostics()
                }.onFailure {
                    status.text = failureMessage(it) + "\n" + diagnostics()
                }
            }
        }
        content.addView(action("Test and save", true) { connect(false) })
        if (current.credentials.configured(provider)) {
            content.addView(action("Test saved connection") { connect(true) })
            content.addView(action(if (current.enabled(provider)) "Disable ${provider.label}" else "Enable ${provider.label}") {
                settings.edit().putBoolean("enabled:${provider.name}", !current.enabled(provider)).apply()
                catalogueSearchResult = null
                dialog.dismiss()
            })
        }
        if (current.credentials.configured(provider) || hasImdbKey) {
            content.addView(action("Remove credentials") {
                cancelProviderRequest()
                current.credentials.forget(provider)
                current.resetStatus(provider.name)
                catalogueSearchResult = null
                dialog.dismiss()
            })
        }
        dialog.setOnDismissListener {
            cancelProviderRequest()
            fields.forEach { it.text.clear() }
            if (provider == Provider.TMDB || provider == Provider.IMDB) resetHomeCatalogue()
            if (!isDestroyed && !isFinishing) render()
        }
        dialog.showOrbitDialog()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun openProviderPage(url: String): Boolean = try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    }

    private fun orbitTransferDialog() {
        val panel = column().apply { setPadding(dp(18), dp(8), dp(18), dp(8)) }
        val status = text("Preparing a one-time Orbit transfer…", 16)
        panel.addView(status)
        val dialog = AlertDialog.Builder(this).setTitle("Import provider keys")
            .setView(panel).setNegativeButton("Cancel", null).create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.setOnDismissListener {
            cancelProviderRequest()
            if (!isDestroyed && !isFinishing) render()
        }
        dialog.showOrbitDialog()
        requestProviders({ scope, _ -> OrbitAccountTransfer(scope).register() }) { result ->
            result.onSuccess { registration ->
                status.text = "Code ${registration.code}. Sign in to your Orbit account and approve within five minutes."
                val browser = action("Open Orbit sign-in", true) {
                    if (!openProviderPage(registration.approvalUrl)) {
                        status.text = "On another device, open orbitmedia.app/account-sync/provider-transfer " +
                            "and enter ${registration.code}."
                    }
                }
                panel.addView(browser)
                requestProviders({ scope, providers ->
                    providers.importOrbitKeys(OrbitAccountTransfer(scope).await(registration))
                }) { completed ->
                    panel.removeView(browser)
                    status.text = completed.fold({ results ->
                        catalogueSearchResult = null
                        resetHomeCatalogue()
                        if (results.isEmpty()) "No TorBox, IMDb or TMDB keys are saved in this Orbit account."
                        else results.joinToString("\n\n")
                    }, ::failureMessage)
                    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).text = "Close"
                }
            }.onFailure {
                status.text = failureMessage(it)
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).text = "Close"
            }
        }
    }


    private fun chooseDownloadFolder(key: String, label: String, anchor: View? = null) {
        fun choose() {
            directoryPreference = key
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), 913)
        }
        fun reset() {
            settings.edit().remove(key).apply()
            render()
        }
        if (anchor == null) {
            AlertDialog.Builder(this).setTitle(label)
                .setItems(arrayOf("Choose folder", "Use Orbit storage")) { _, choice ->
                    if (choice == 1) reset() else choose()
                }.showOrbitDialog()
        } else {
            val glass = SettingsGlass(this, liveAccent)
            glass.popup(anchor, label) { panel, menu ->
                panel.addView(glass.command("Choose folder", OrbitStyle.library) {
                    menu.dismiss()
                    choose()
                })
                panel.addView(glass.command("Use Orbit storage", SettingsGlass.download) {
                    menu.dismiss()
                    reset()
                })
            }
        }
    }

    private fun downloadsPage() {
        val glass = settingsSubpage("Downloads", SettingsSection.STORAGE)
        glass.addCard(body, "Save locations") {
            for ((key, label) in listOf("movie-directory" to "Movie folder", "tv-directory" to "TV folder")) {
                val location = if (settings.getString(key, "").isNullOrBlank()) "Orbit storage" else "Selected folder"
                glass.option(this, label, location) { chooseDownloadFolder(key, label, it) }
            }
        }
        val items = downloads.all()
        val labels = mutableMapOf<String, TextView>()
        downloadLabels = labels
        downloadStates = items.associate { it.key to it.status }
        glass.addCard(body, "Download queue", if (items.isEmpty()) "No downloads yet." else "Saved media is available offline.") {
            addView(glass.command("Refresh downloads", OrbitStyle.repeat) { importedItems = library.entries(); render() })
        }
        for (item in items) {
            glass.addCard(body, item.title) {
                labels[item.key] = glass.label(downloadSummary(item), 14, color = muted).also(::addView)
                when (item.status) {
                    "complete" -> {
                        val music = YoutubeDownloadRef.parse(item.source)?.music == true
                        val status = glass.label("", 14, color = muted).apply { visibility = View.GONE }
                        addView(glass.command(if (music) "Play saved audio" else "Play saved video", OrbitStyle.play, outlined = true) {
                            val entry = library.entries().firstOrNull { it.id == item.key } ?: MediaEntry(item.source, item.title, false)
                            status.text = "Opening saved media…"
                            status.visibility = View.VISIBLE
                            requestProviders({ _, _ -> downloads.savedUri(item.key) }) { result ->
                                val uri = result.getOrNull()
                                if (uri == null) status.text = "The saved file is no longer accessible."
                                else {
                                    status.visibility = View.GONE
                                    if (music) {
                                        val track = library.entries().firstOrNull { it.uri == uri }
                                            ?: MediaEntry(uri, item.title, true, item.artist, item.album)
                                        playSongs(listOf(track))
                                    } else playVideo(entry, uri)
                                }
                            }
                        })
                        addView(status)
                        }
                    "queued", "resolving", "downloading" -> {
                        addView(glass.command("Pause download", OrbitStyle.pause) { downloads.request(item, "paused"); render() })
                        addView(glass.command("Cancel download", OrbitStyle.close) { downloads.request(item, "cancelled"); render() })
                    }
                    "paused", "failed", "cancelled" -> {
                        addView(glass.command(if (item.status == "paused") "Resume download" else "Retry download", OrbitStyle.repeat) {
                            downloads.request(item, "queued")
                            render()
                        })
                    }
                }
            }
        }
    }

    private fun downloadSummary(item: OrbitDownload): String {
        val size = if (item.total > 0) "${(100.0 * item.done / item.total).toInt().coerceIn(0, 100)}%" else ""
        val rate = if (item.speed > 0) android.text.format.Formatter.formatFileSize(this, item.speed) + "/s" else ""
        val eta = if (item.speed > 0 && item.total > item.done)
            formatTime(((item.total - item.done) / item.speed * 1000).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()) + " left" else ""
        val status = item.youtubeStage?.label ?: item.status.replaceFirstChar(Char::titlecase)
        val waiting = if (item.status != "queued") "" else when {
            !networkAvailable() -> "Waiting for a network connection"
            settings.getBoolean("downloads-wifi", true) && isMetered() -> "Waiting for unmetered Wi-Fi"
            else -> ""
        }
        return listOf(status, size, rate, eta, waiting, item.problem)
            .filter(String::isNotBlank).joinToString(" · ")
    }

    private fun refreshDownloadProgress() {
        val items = downloads.all()
        if (downloadStates != items.associate { it.key to it.status }) {
            val position = pageScroll?.scrollY ?: 0
            render()
            pageScroll?.run { post { scrollTo(0, position) } }
        } else items.forEach { item ->
            downloadLabels[item.key]?.let { label ->
                val summary = downloadSummary(item)
                if (label.text.toString() != summary) label.text = summary
            }
        }
    }

    private fun appearancePreview() {
        val preview = View(this)
        motion.orbSlot = preview
        body.addView(preview, LinearLayout.LayoutParams(-1, dp(134)))
    }

    private fun accentChoices() {
        val colors = intArrayOf(0xff62dfbf.toInt(), 0xffaeb8ff.toInt(), 0xffffbf7b.toInt())
        body.addView(row().apply {
            listOf("Emerald", "Indigo", "Amber").forEachIndexed { index, name ->
                addView(action(name, accent == colors[index]) {
                    settings.edit().putInt("accent", colors[index]).apply()
                    render()
                }, weighted())
            }
        })
    }

    private fun regularPlayerWidth(): Int {
        val width = resources.configuration.screenWidthDp
        return if (wideMusicShell()) (width - musicSidebarWidth - 36).coerceAtMost(780)
        else (if (width > 780) 744 else width) - 36
    }

    private fun nowPlaying() {
        heading("Now Playing", 22)
        val controls = DriveUi(this, drivePrefs, liveAccent, automotive = false) { liveColors.add(it) }
        val content = column()
        body.addView(content, LinearLayout.LayoutParams(dp(regularPlayerWidth()), -2).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        })
        musicPlayer(controls, content, compact = false)
        audio?.error?.let(::paragraph)
    }

    private fun queuePage() {
        body.addView(iconAction("Back to Now Playing", OrbitStyle.back) { show("now-playing") })
        heading("Queue", 25)
        val glass = settingsGlass()
        val player = audio
        renderedQueue = player?.queue
        renderedQueueIndex = player?.currentIndex
        if (player == null || player.queue.isEmpty()) {
            paragraph("The queue is empty.")
            return
        }
        if (player.queue.size > 1) body.addView(glass.command("Keep current track only", OrbitStyle.playlist) {
            player.clearUpcoming()
        })
        val entries = player.queue
        entries.forEachIndexed { index, item ->
            val current = index == player.currentIndex
            val subtitle = listOfNotNull("Now playing".takeIf { current }, item.artist.takeIf(String::isNotBlank)).joinToString(" · ")
            body.addView(row().apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(glass.command(item.title, if (current) OrbitStyle.play else OrbitStyle.music,
                    subtitle = subtitle.takeIf(String::isNotBlank), selected = current) {
                    player.play(entries, index)
                }, LinearLayout.LayoutParams(0, -2, 1f))
                if (entries.size > 1) {
                    val more = iconAction("Queue options for " + item.title, OrbitStyle.more) {
                        val options = linkedMapOf<String, () -> Unit>()
                        if (index > 0) options["Move up"] = { player.moveQueued(index, index - 1) }
                        if (index < entries.lastIndex) options["Move down"] = { player.moveQueued(index, index + 1) }
                        if (!current) options["Remove from queue"] = { player.removeQueued(index) }
                        AlertDialog.Builder(this@MainActivity).setTitle(item.title)
                            .setItems(options.keys.toTypedArray()) { _, which ->
                                options.values.elementAt(which).invoke()
                            }.showOrbitDialog()
                    }
                    addView(more)
                }
            })
            if (index < entries.lastIndex) body.addView(glass.divider())
        }
    }

    private fun applyReactiveLook() {
        val look = reactiveAppearance.active
        motion.reactiveBackground = look.background
        motion.reactiveBackgroundEnabled = look.audioReactive
        motion.reactiveEffectsEnabled = look.effects
        motion.reactiveIntensity = look.intensity / 100f
        motion.reactiveSensitivity = look.sensitivity / 100f
        motion.reactiveQuality = look.quality
        motion.reactivePalette = look.palette
        root.elasticEnabled = look.effects
        root.material = root.material.copy(light = look.glassLight / 100f, jelly = look.jelly / 100f)
        glassPreview?.let { preview ->
            preview.elasticEnabled = look.effects
            preview.reducedMotion = reducedMotion
            preview.material = preview.material.copy(light = root.material.light, jelly = root.material.jelly)
        }
        motion.invalidate()
    }

    private fun configureVisualizer() {
        val selected = visualPrefs.mode
        motion.visualizer = selected
        motion.visualizerOptions = visualPrefs.options(selected)
    }

    private fun selectVisualizer(mode: MusicVisual) {
        visualPrefs.mode = mode
        configureVisualizer()
        motion.invalidate()
    }

    private fun updateAudioAnalysis() {
        setVisualizerAnalysis(motion.running && motion.visualizerVisible, motion.visualizer)
    }

    private fun setVisualizerAnalysis(enabled: Boolean, visual: MusicVisual) {
        // Every visualizer reads the same full-rate playback PCM window as the web and Linux players.
        audio?.enableAnalysis(enabled, xbox = true)
    }

    private fun dimensionVisualizerSettings(glass: SettingsGlass, parent: LinearLayout, current: MusicVisual) {
        if (!current.dimensionFamily) return
        if (current == MusicVisual.PRISM) {
            val selected = visualPrefs.world()
            glass.option(parent, "Prism environment", selected.label) { anchor ->
                glass.popup(anchor, "Prism environment") { choices, menu ->
                    PrismWorld.entries.forEach { world ->
                        choices.addView(glass.command(world.label, selected = world == selected) {
                            menu.dismiss()
                            visualPrefs.setWorld(world)
                            configureVisualizer()
                            render()
                        })
                    }
                }
            }
        } else if (current == MusicVisual.PHOSPHOR) {
            val selected = visualPrefs.phosphorMode()
            glass.option(parent, "Audio trace", selected.label) { anchor ->
                glass.popup(anchor, "Audio trace") { choices, menu ->
                    PhosphorMode.entries.forEach { trace ->
                        choices.addView(glass.command(trace.label, selected = trace == selected) {
                            menu.dismiss()
                            visualPrefs.setPhosphorMode(trace)
                            configureVisualizer()
                            render()
                        })
                    }
                }
            }
        }
        val palette = visualPrefs.palette(current)
        glass.option(parent, "Scene palette", palette.label) { anchor ->
            glass.popup(anchor, "Scene palette") { choices, menu ->
                DimensionPalette.entries.forEach { choice ->
                    choices.addView(glass.command(choice.label, selected = palette == choice) {
                        menu.dismiss()
                        visualPrefs.setPalette(current, choice)
                        configureVisualizer()
                        render()
                    })
                }
            }
        }
        glass.toggle(parent, "Ambient movement when paused", visualPrefs.ambientWhenPaused(current)) {
            visualPrefs.setAmbientWhenPaused(current, it)
            configureVisualizer()
            motion.invalidate()
        }
    }

    private fun selectedVisualizerLabel(): String = when (visualPrefs.mode) {
        MusicVisual.PRISM -> "Prism · " + visualPrefs.world().label
        MusicVisual.PHOSPHOR -> "Phosphor · " + visualPrefs.phosphorMode().label
        else -> visualPrefs.mode.label
    }

    private fun visualizerOverlaySettings(glass: SettingsGlass, parent: LinearLayout) {
        glass.addCard(parent, "Fullscreen visualizer") {
            val existing = VisualOverlay.saved(settings.getString("music-visual-overlay",
                if (drivingLayout) drivePrefs.choice("overlay", "Always visible") else "Always visible"))
            glass.option(this, "Overlay visibility", existing.label) { anchor ->
                glass.popup(anchor, "Overlay visibility") { choices, menu ->
                    for (value in VisualOverlay.entries) choices.addView(glass.command(value.label, OrbitStyle.waves,
                        selected = value == existing) {
                        settings.edit().putString("music-visual-overlay", value.name).apply()
                        menu.dismiss()
                        render()
                    })
                }
            }
            glass.toggle(this, "Show album artwork", settings.getBoolean("music-visual-artwork", true)) {
                settings.edit().putBoolean("music-visual-artwork", it).apply()
            }
            glass.toggle(this, "Show playback controls",
                settings.getBoolean("music-visual-transport", !drivingLayout || drivePrefs.flag("visualizer-controls", true))) {
                settings.edit().putBoolean("music-visual-transport", it).apply()
            }
            glass.toggle(this, "Show volume controls", settings.getBoolean("music-visual-volume", true)) {
                settings.edit().putBoolean("music-visual-volume", it).apply()
            }
        }
    }

    private data class MiniPlaybackStamp(val track: MediaEntry, val playing: Boolean, val next: Boolean, val error: String?)

    private fun updateMiniPlayer() {
        if (drivingLayout) return
        val bar = compactControls ?: return
        val current = audio
        val track = current?.current
        if (current == null || track == null || mode != "music" ||
            page == "setup" || page == "now-playing" || page == "queue") {
            if (bar.childCount > 0) bar.removeAllViews()
            bar.tag = null
            return
        }
        val stamp = MiniPlaybackStamp(track, current.playing, current.hasNext, current.error)
        if (bar.tag == stamp) return
        bar.tag = stamp
        bar.removeAllViews()
        bar.addView(row().apply {
            setPadding(dp(8), dp(4), dp(7), dp(3))
            if ((bar.parent as? View)?.parent !== root.foreground) setBackgroundColor(0xf218211d.toInt())
            gravity = Gravity.CENTER_VERTICAL
            val cover = artwork(track)
            val summary = mediaRow(track.title, track.artist, cover) {
                if (!reducedMotion && cover.isShown) {
                    val start = IntArray(2)
                    cover.getLocationOnScreen(start)
                    miniArtworkOrigin = android.graphics.Rect(start[0], start[1], start[0] + cover.width, start[1] + cover.height)
                }
                nowPlayingReturn = page
                show("now-playing")
            }.apply { contentDescription = "Now playing " + track.title }
            addView(summary, LinearLayout.LayoutParams(0, -2, 1f))
            addView(iconAction(if (current.playing) "Pause" else "Play", if (current.playing) OrbitStyle.pause else OrbitStyle.play) {
                current.toggle()
            })
            addView(iconAction("Next", OrbitStyle.next) { current.next() }.apply { isEnabled = current.hasNext })
        })
        if (current.error != null) bar.addView(text(current.error.orEmpty(), 14))
    }

    private fun artworkView(vector: String): ImageView = ImageView(this).apply {
        setImageDrawable(OrbitIcon(vector, dp(29), muted))
        scaleType = ImageView.ScaleType.CENTER_INSIDE
        background = pill(OrbitStyle.raised, radius = 9)
        clipToOutline = true
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun artwork(entry: MediaEntry, large: Boolean = false): ImageView {
        val matched = videoCatalogueArt[entry.id]
        if (!entry.music && matched != null && (matched.poster != null || matched.backdrop != null)) {
            if (large) return catalogueImage(matched, matched.backdrop == null)
            return catalogueImage(matched, matched.poster != null, 88)
        }
        val image = artworkView(if (entry.music) OrbitStyle.music else OrbitStyle.film)
        if (OrbitArtwork.supports(entry)) {
            if (large) mediaArtwork.load(image, entry, true)
            else pendingVisible[image] = { mediaArtwork.load(image, entry) }
        }
        return image
    }

    private fun mediaRow(title: String, subtitle: String, thumb: ImageView, open: () -> Unit): LinearLayout = row().apply {
        contentDescription = title
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(54)
        val coverSize = if (drivingLayout) 53 else 44
        setPadding(dp(3), dp(if (drivingLayout) 6 else 3), dp(5), dp(if (drivingLayout) 6 else 3))
        configureClickable(this, open)
        addView(thumb, LinearLayout.LayoutParams(dp(coverSize), dp(coverSize)))
        addView(column().apply {
            setPadding(dp(9), 0, 0, 0)
            addView(text(title, 15, true).apply {
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            if (subtitle.isNotBlank()) addView(text(subtitle, 12).apply {
                setTextColor(muted)
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
        }, LinearLayout.LayoutParams(0, -2, 1f))
    }

    private fun mediaRows(container: LinearLayout, entries: List<MediaEntry>, playlist: MusicPlaylist? = null) {
        trackAdapter?.let { adapter ->
            adapter.setTracks(entries, playlist)
            if (page == "search") trackList?.setSelection(0)
            return
        }
        val limitKey = "$renderedRoute:${entries.firstOrNull()?.id}:${entries.size}"
        val limit = rowLimits[limitKey] ?: if (page == "home" && mode == "stream") 12 else 60
        entries.take(limit).forEachIndexed { index, entry ->
            container.addView(row().apply {
                gravity = Gravity.CENTER_VERTICAL
                val subtitle = if (entry.music) entry.artist else entry.originalName.substringAfterLast('.', "").uppercase()
                addView(mediaRow(entry.title, subtitle, artwork(entry)) {
                    if (entry.music) playSongs(entries, index) else openVideo(entry)
                }, LinearLayout.LayoutParams(0, -2, 1f))
                if (entry.music) {
                    val favorite = iconAction(
                        if (library.selected("favorites", entry)) "Remove favorite" else "Add favorite",
                        OrbitStyle.favorite, library.selected("favorites", entry)
                    ) {
                        library.toggle("favorites", entry)
                        if (page == "search") {
                            val button = getChildAt(1)
                            val saved = library.selected("favorites", entry)
                            button.contentDescription = if (saved) "Remove favorite" else "Add favorite"
                            button.alpha = if (saved) 1f else .7f
                        } else render()
                    }
                    addView(favorite)
                    addView(iconAction("Options for " + entry.title, OrbitStyle.more) { trackOptions(entry, playlist) })
                }
            })
            container.addView(View(this).apply { setBackgroundColor(OrbitStyle.divider) },
                LinearLayout.LayoutParams(-1, dp(1)))
        }
        if (entries.size > limit) container.addView(action("Show more") {
            rowLimits[limitKey] = limit + 60
            if (page == "search") {
                container.removeAllViews()
                mediaRows(container, entries, playlist)
            } else render()
        })
    }

    private inner class TrackAdapter : BaseAdapter() {
        private var tracks: List<MediaEntry> = emptyList()
        private var playlist: MusicPlaylist? = null

        fun setTracks(entries: List<MediaEntry>, collection: MusicPlaylist?) {
            tracks = entries
            playlist = collection
            notifyDataSetChanged()
        }

        override fun getCount() = tracks.size
        override fun getItem(position: Int) = tracks[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: android.view.ViewGroup): View =
            (convertView as? TrackRow ?: TrackRow()).apply { bind(tracks, position, playlist) }
    }

    private inner class TrackRow : LinearLayout(this@MainActivity) {
        private val cover = artworkView(OrbitStyle.music)
        private val title = text("", 15, true).apply {
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        private val artist = text("", 12).apply {
            setTextColor(muted)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        private var tracks: List<MediaEntry> = emptyList()
        private var position = 0
        private lateinit var entry: MediaEntry
        private var playlist: MusicPlaylist? = null
        private var saved = false
        private var favoriteColor = Color.TRANSPARENT
        private val favorite = iconAction("Add favorite", OrbitStyle.favorite) {
            library.toggle("favorites", entry)
            saved = library.selected("favorites", entry)
            updateFavorite()
            if (page == "favorites" && !saved) render()
        }
        private val options = iconAction("Track options", OrbitStyle.more) { trackOptions(entry, playlist) }
        private val item = row().apply {
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(54)
            setPadding(dp(3), dp(if (drivingLayout) 6 else 3), dp(5), dp(if (drivingLayout) 6 else 3))
            configureClickable(this, { playSongs(tracks, position) })
            val size = dp(if (drivingLayout) 53 else 44)
            addView(cover, LinearLayout.LayoutParams(size, size))
            addView(column().apply {
                setPadding(dp(9), 0, 0, 0)
                addView(title)
                addView(artist)
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }

        init {
            gravity = Gravity.CENTER_VERTICAL
            addView(item, LinearLayout.LayoutParams(0, -2, 1f))
            addView(favorite)
            addView(options)
        }

        fun bind(values: List<MediaEntry>, index: Int, collection: MusicPlaylist?) {
            tracks = values
            position = index
            playlist = collection
            val next = values[index]
            if (!::entry.isInitialized || next != entry) {
                entry = next
                item.contentDescription = entry.title
                title.text = entry.title
                artist.text = entry.artist
                artist.visibility = if (entry.artist.isBlank()) GONE else VISIBLE
                options.contentDescription = "Options for " + entry.title
                cover.tag = null
                cover.scaleType = ImageView.ScaleType.CENTER_INSIDE
                cover.setImageDrawable(OrbitIcon(OrbitStyle.music, dp(29), muted))
                pendingVisible.remove(cover)
                if (OrbitArtwork.supports(entry)) pendingVisible[cover] = { mediaArtwork.load(cover, next) }
            }
            saved = library.selected("favorites", entry)
            updateFavorite()
        }

        fun updateFavorite() {
            val label = if (saved) "Remove favorite" else "Add favorite"
            if (favorite.contentDescription != label) {
                favorite.contentDescription = label
                favorite.isSelected = saved
            }
            val color = if (saved) liveAccent else OrbitStyle.text
            if (favoriteColor != color) {
                favoriteColor = color
                favorite.imageTintList = ColorStateList.valueOf(color)
            }
        }
    }

    private fun playSongs(entries: List<MediaEntry>, index: Int = 0) {
        if (entries.isEmpty()) return
        val player = audio ?: return
        player.play(entries, index)
    }

    @Suppress("DEPRECATION")
    private fun pick(music: Boolean) {
        pickerMusic = music
        val documents = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(if (music) "audio/*" else "video/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        startActivityForResult(documents, 1)
    }

    private fun heading(value: String, size: Int = 29) {
        body.addView(text(value, size, true).apply { setPadding(0, dp(8), 0, dp(7)) })
    }

    private fun paragraph(value: String) {
        body.addView(text(value, 14).apply { setTextColor(muted); setPadding(0, dp(4), 0, dp(9)) })
    }

    private fun field(hintText: String) = EditText(this).apply {
        hint = hintText
        setSingleLine()
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        textSize = 16f
        setTextColor(Color.WHITE)
        setHintTextColor(muted)
        background = pill(OrbitStyle.surface, OrbitStyle.divider, 12)
        minimumHeight = dp(48)
        setPadding(dp(14), dp(8), dp(14), dp(8))
    }

    private fun text(value: String, size: Int, bold: Boolean = false) = TextView(this).apply {
        text = value
        textSize = size * (if (drivingLayout) drivePrefs.number("text-size", 100).coerceIn(90, 120) / 100f else 1f)
        setTextColor(OrbitStyle.text)
        if (bold) typeface = mediumTypeface
    }

    private fun TextView.followAccentText() {
        setTextColor(OrbitGlass.readableAccent(liveAccent))
        liveColors.add { if (isAttachedToWindow) setTextColor(OrbitGlass.readableAccent(it)) }
    }

    private fun accentActionBackground(view: View, radius: Int): StateListDrawable {
        val tone = OrbitGlass.accentActionSurface(liveAccent)
        val rest = pill(tone, radius = radius)
        val pressed = pill(tone, OrbitStyle.accentActionText, radius)
        val focused = pill(tone, radius = radius).apply { setStroke(dp(2), OrbitStyle.accentActionText) }
        val states = StateListDrawable().apply {
            addState(intArrayOf(-android.R.attr.state_enabled), pill(0xff172126.toInt(), radius = radius))
            addState(intArrayOf(android.R.attr.state_pressed), pressed)
            addState(intArrayOf(android.R.attr.state_focused), focused)
            addState(intArrayOf(), rest)
        }
        liveColors.add { color ->
            if (view.isAttachedToWindow && view.background === states) {
                val current = OrbitGlass.accentActionSurface(color)
                rest.setColor(current)
                pressed.setColor(current)
                focused.setColor(current)
            }
        }
        return states
    }

    private fun action(label: String, selected: Boolean = false, radius: Int = 11, click: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        isFocusable = true
        minimumWidth = dp(44)
        minWidth = dp(44)
        minimumHeight = dp(46)
        minHeight = dp(if (drivingLayout) 54 else 46)
        setPadding(dp(9), dp(5), dp(9), dp(5))
        setTextColor(ColorStateList(
            arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
            intArrayOf(muted, if (selected) OrbitStyle.accentActionText else OrbitStyle.text)
        ))
        textSize = 14f
        background = if (selected) accentActionBackground(this, radius) else StateListDrawable().apply {
            val size = dp(radius).toFloat()
            val solid = orbitGlassMaterial.reducedTransparency
            addState(intArrayOf(-android.R.attr.state_enabled), pill(0xff172126.toInt(), radius = radius))
            addState(intArrayOf(android.R.attr.state_pressed), OrbitGlass.surface(size, dp(1), liveAccent, solid = solid))
            addState(intArrayOf(android.R.attr.state_focused), OrbitGlass.surface(size, dp(2), focused = true, solid = solid))
            addState(intArrayOf(), OrbitGlass.surface(size, dp(1), solid = solid))
        }
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(4); bottomMargin = dp(4) }
        setOnClickListener { click() }
    }

    private fun iconAction(label: String, vector: String, selected: Boolean = false, click: () -> Unit) =
        android.widget.ImageButton(this).apply {
            contentDescription = label
            val icon = OrbitIcon(vector, dp(21), if (selected) OrbitStyle.accentActionText else OrbitStyle.text)
            setImageDrawable(icon)
            scaleType = ImageView.ScaleType.CENTER
            minimumWidth = dp(45)
            minimumHeight = dp(46)
            layoutParams = LinearLayout.LayoutParams(dp(45), dp(46))
            if (selected) {
                isFocusable = true
                background = accentActionBackground(this, 10)
                setOnClickListener { click() }
            } else configureClickable(this, click)
        }

    private fun watchlistButton(saved: Boolean, toggle: () -> Boolean): android.widget.ImageButton {
        val button = iconAction("Watchlist", OrbitStyle.bookmark) {}
        val active = pill(navTint(liveAccent), liveAccent, 10)
        button.background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), pill(OrbitStyle.raised, OrbitStyle.text, 10))
            addState(intArrayOf(android.R.attr.state_pressed), pill(OrbitStyle.raised, liveAccent, 10))
            addState(intArrayOf(android.R.attr.state_selected), active)
            addState(intArrayOf(), pill(Color.TRANSPARENT, radius = 10))
        }
        fun paint(color: Int) {
            active.setColor(navTint(color))
            active.setStroke(dp(1), color)
            (button.drawable as OrbitIcon).tint(if (button.isSelected) OrbitGlass.readableAccent(color) else OrbitStyle.text)
        }
        fun select(value: Boolean) {
            button.isSelected = value
            button.stateDescription = if (value) "Saved" else "Not saved"
            paint(liveAccent)
        }
        select(saved)
        liveColors.add(::paint)
        button.setOnClickListener { select(toggle()) }
        return button
    }

    private fun configureClickable(view: View, click: () -> Unit, fill: Int = Color.TRANSPARENT): GradientDrawable {
        view.isFocusable = true
        val base = pill(fill, radius = 10)
        view.background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), pill(OrbitStyle.raised, OrbitStyle.text, 10))
            addState(intArrayOf(android.R.attr.state_pressed), pill(OrbitStyle.raised, liveAccent, 10))
            addState(intArrayOf(), base)
        }
        view.setOnClickListener { click() }
        return base
    }

    private fun pill(fill: Int, stroke: Int = Color.TRANSPARENT, radius: Int = 14) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        if (stroke != Color.TRANSPARENT) setStroke(dp(1), stroke)
    }

    private fun row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun weighted() = LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(4); bottomMargin = dp(4) }
    private fun partitionLibrary() {
        if (partitionSource === importedItems) return
        val (songs, videos) = importedItems.partition(MediaEntry::music)
        musicItems = songs
        videoItems = videos
        sortedMusic.clear()
        partitionSource = importedItems
    }

    private fun musicEntries(): List<MediaEntry> {
        partitionLibrary()
        return musicItems
    }

    private fun videoEntries(): List<MediaEntry> {
        partitionLibrary()
        return videoItems
    }
    private fun dp(value: Int) = (value * resources.displayMetrics.density + .5f).toInt()

    companion object {
        private const val background = OrbitStyle.background
        private const val surface = OrbitStyle.surface
        private const val muted = OrbitStyle.muted

        private fun formatTime(ms: Int): String {
            val seconds = ms / 1000
            return "%d:%02d".format(seconds / 60, seconds % 60)
        }
    }
}

internal fun torBoxSaveMessage(files: List<TorBoxFile>) =
    if (files.isEmpty()) "Added to TorBox. Refresh TorBox files once it is ready."
    else "Available in your TorBox library."

internal fun currentPluginSearch(generation: Long, version: Long, submitted: String, entered: CharSequence) =
    generation == version && submitted == entered.toString().trim()
