package com.example.orbittv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Binder
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.Future
import kotlin.math.abs

internal data class VideoTransportState(
    val title: String, val subtitle: String, val duration: Long, val position: Long,
    val speed: Float, val state: Int, val prepared: Boolean,
)

@OptIn(UnstableApi::class)
internal class OrbitAudioService : Service() {
    inner class Connection : Binder() { val playback get() = this@OrbitAudioService }

    private val listeners = mutableSetOf<() -> Unit>()
    private lateinit var library: OrbitLibrary
    private lateinit var session: MediaSession
    private lateinit var manager: AudioManager
    private lateinit var focus: AudioFocusRequest
    private var video: PlaybackActivity? = null
    private var lastVideoState: VideoTransportState? = null
    private var lastVideoPublished = 0L
    private var foregroundMedia = false
    private var lastMetadata: SessionMetadata? = null
    private var coverFor: MediaEntry? = null
    private var sessionCover: Bitmap? = null
    private val imageWorker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var closed = false
    private val mediaSettings = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "external-media-controls") publish()
    }

    private data class SessionMetadata(
        val title: String, val artist: String, val album: String, val duration: Long, val cover: Bitmap?,
    )
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private var player: ExoPlayer? = null
    private val analysis = OrbitAudioAnalysis()
    private val ready get() = player?.playbackState == Player.STATE_READY
    private var recordedCurrent = false
    private var musicStopped = false
    private var requested = false
    private var resumeOnFocus = false
    private var resumeOnReconnect = false
    private var index = 0
    private val tvMusicQueue by lazy { TvMusicQueue(applicationContext) }
    private val tvQueueWorker = if (BuildConfig.FIRE_TV) Executors.newSingleThreadExecutor() else null
    private var pendingTvCheckpoint: Future<*>? = null
    private var restoredTvQueue: TvMusicQueueState? = null
    private var lastTvCheckpoint: TvMusicQueueState? = null
    var queue: List<MediaEntry> = emptyList()
        private set
    var error: String? = null
        private set
    var repeat = false
        private set
    var volume = 1f
        set(value) {
            field = value.coerceIn(0f, 1f)
            player?.volume = field
        }
    val currentIndex get() = index
    val current get() = queue.getOrNull(index)
    val hasNext get() = index < queue.lastIndex
    val playing get() = ready && player?.isPlaying == true
    val preparing get() = requested && player?.playbackState != Player.STATE_READY &&
        player?.playbackState != Player.STATE_ENDED
    val position get() = restoredTvQueue?.position
        ?: (player?.currentPosition ?: 0L).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
    val duration get() = restoredTvQueue?.duration
        ?: (player?.duration ?: C.TIME_UNSET).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
    private val headphones = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!library.preferences.getBoolean("pause-unplugged", true)) return
            val reconnect = isActivePlaying() && library.preferences.getBoolean("resume-headphones", false)
            pauseActive()
            resumeOnReconnect = reconnect
        }
    }
    private val audioDevices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            if (!resumeOnReconnect || !library.preferences.getBoolean("resume-headphones", false)) return
            val external = added.any { device -> device.isSink && when (device.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET,
                AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_HEARING_AID -> true
                else -> false
            } }
            if (external) resumeActive()
        }
    }

    override fun onCreate() {
        super.onCreate()
        library = OrbitLibrary(this)
        manager = getSystemService(AudioManager::class.java)
        session = MediaSession(this, "Orbit")
        session.setPlaybackToLocal(attributes)
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() { if (externalEnabled()) resumeActive(userInitiated = true) }
            override fun onPause() { if (externalEnabled()) pauseActive(userInitiated = true) }
            override fun onStop() { if (externalEnabled()) stopActive() }
            override fun onSkipToPrevious() { if (externalEnabled() && video == null) previous() }
            override fun onSkipToNext() { if (externalEnabled() && video == null) next() }
            override fun onFastForward() { if (externalEnabled()) skipActive(seekInterval()) }
            override fun onRewind() { if (externalEnabled()) skipActive(-seekInterval()) }
            override fun onSeekTo(pos: Long) {
                if (!externalEnabled()) return
                val screen = video
                if (screen != null) screen.seekFromMediaSession(pos) else seek(pos.coerceIn(0, Int.MAX_VALUE.toLong()).toInt())
            }
            override fun onCustomAction(action: String, extras: android.os.Bundle?) {
                if (!externalEnabled() || video != null || current == null) return
                when (action) {
                    "orbit.repeat" -> toggleRepeat()
                    "orbit.shuffle-upcoming" -> shuffleUpcoming()
                }
            }
        }, main)
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attributes)
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener { change ->
                when (change) {
                    AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocus) {
                        resumeOnFocus = false
                        val screen = video
                        if (BuildConfig.FIRE_TV && screen != null) {
                            resumeOnReconnect = false
                            screen.resumeFromAudioFocus()
                        } else resumeActive()
                    }
                    AudioManager.AUDIOFOCUS_LOSS -> pauseActive()
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                        val screen = video
                        resumeOnFocus = resumeOnFocus || if (screen != null) screen.requestsVideoAudio() else playing || preparing
                        if (screen != null) screen.pauseFromAudioFocus() else {
                            requested = false
                            player?.pause()
                        }
                        publish()
                    }
                }
            }.build()
        val channel = NotificationChannel("orbit_playback", "Orbit playback", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        ContextCompat.registerReceiver(
            this, headphones, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        manager.registerAudioDeviceCallback(audioDevices, main)
        library.preferences.registerOnSharedPreferenceChangeListener(mediaSettings)
        tvQueueWorker?.execute {
            val saved = tvMusicQueue.read() ?: return@execute
            main.post {
                if (!closed && queue.isEmpty()) {
                    queue = saved.entries
                    index = saved.index
                    restoredTvQueue = saved
                    lastTvCheckpoint = saved
                    if (video == null) publish() else listeners.toList().forEach { it() }
                }
            }
        }
    }

    internal fun checkpointTvMusic() {
        val worker = tvQueueWorker ?: return
        val track = current ?: return
        // The selected file keeps its known duration while opening or after a failed open.
        val savedDuration = duration.takeIf { it > 0 }
            ?: lastTvCheckpoint?.takeIf { it.entries.getOrNull(it.index)?.uri == track.uri }?.duration
            ?: 0
        val checkpoint = TvMusicQueueState(queue, index, position, savedDuration)
        if (checkpoint == lastTvCheckpoint) return
        lastTvCheckpoint = checkpoint
        pendingTvCheckpoint?.cancel(false)
        pendingTvCheckpoint = worker.submit { tvMusicQueue.save(checkpoint) }
    }

    override fun onBind(intent: Intent): IBinder = Connection()

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (externalEnabled()) when (intent?.action) {
            "previous" -> if (video == null) previous() else skipActive(-seekInterval())
            "toggle" -> if (isActivePlaying()) pauseActive(userInitiated = true) else resumeActive(userInitiated = true)
            "next" -> if (video == null) next() else skipActive(seekInterval())
        }
        return START_NOT_STICKY
    }

    private fun externalEnabled() = library.preferences.getBoolean("external-media-controls", true)
    private fun seekInterval() = library.preferences.videoSeekStepMillis()
    private fun isActivePlaying() = video?.requestsVideoAudio() ?: (playing || preparing)
    private fun resumeActive(userInitiated: Boolean = false) {
        resumeOnReconnect = false
        video?.resumeFromMediaSession(userInitiated) ?: resume()
    }
    private fun pauseActive(userInitiated: Boolean = false) {
        resumeOnReconnect = false
        video?.pauseFromMediaSession(userInitiated) ?: pause()
    }
    private fun skipActive(delta: Long) {
        val screen = video
        if (screen != null) screen.seekFromMediaSession((screen.videoTransport().position + delta).coerceAtLeast(0))
        else seek((position + delta).coerceIn(0, Int.MAX_VALUE.toLong()).toInt())
    }

    private fun stopActive() {
        resumeOnReconnect = false
        val screen = video
        if (screen != null) {
            screen.stopFromMediaSession()
            return
        }
        requested = false
        resumeOnFocus = false
        musicStopped = true
        player?.stop()
        manager.abandonAudioFocusRequest(focus)
        if (foregroundMedia) stopForeground(STOP_FOREGROUND_REMOVE)
        foregroundMedia = false
        stopSelf()
        publish()
    }

    internal fun attachVideo(screen: PlaybackActivity) {
        if (video === screen) return
        pause()
        video = screen
        lastVideoState = null
        publish()
    }

    internal fun releaseVideo(screen: PlaybackActivity) {
        if (video !== screen) return
        abandonVideoFocus(screen)
        video = null
        lastVideoState = null
        if (current == null && foregroundMedia) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            foregroundMedia = false
            stopSelf()
        }
        publish()
    }

    internal fun requestVideoFocus(screen: PlaybackActivity): Boolean {
        if (video !== screen) return false
        resumeOnReconnect = false
        ensureForeground()
        return manager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    internal fun abandonVideoFocus(screen: PlaybackActivity) {
        if (video !== screen) return
        resumeOnReconnect = false
        resumeOnFocus = false
        manager.abandonAudioFocusRequest(focus)
    }

    internal fun videoChanged(screen: PlaybackActivity) {
        if (video !== screen) return
        val next = screen.videoTransport()
        val previous = lastVideoState
        val projected = if (previous?.state == PlaybackState.STATE_PLAYING)
            previous.position + ((SystemClock.elapsedRealtime() - lastVideoPublished) * previous.speed).toLong()
        else previous?.position ?: 0L
        if (previous == null || previous.copy(position = next.position) != next || abs(next.position - projected) > 900) publish()
    }

    internal fun mediaSessionStatus(): String = when {
        !externalEnabled() -> "Android media commands are disabled."
        video != null -> "Android media session is controlling video."
        current != null -> "Android media session is controlling music."
        else -> "Android media session is ready when media starts."
    }

    fun observe(listener: () -> Unit) { listeners.add(listener) }
    fun forget(listener: () -> Unit) { listeners.remove(listener) }

    fun play(entries: List<MediaEntry>, start: Int) {
        if (start !in entries.indices) return
        video?.let { screen ->
            screen.stopFromMediaSession()
            releaseVideo(screen)
        }
        queue = entries.toList()
        index = start
        load()
    }

    fun enqueue(entry: MediaEntry) {
        if (current == null) {
            play(listOf(entry), 0)
        } else {
            queue = queue + entry
            publish()
        }
    }

    fun moveQueued(from: Int, to: Int) {
        if (from !in queue.indices || to !in queue.indices || from == to) return
        queue = movedItem(queue, from, to)
        index = when {
            index == from -> to
            from < index && to >= index -> index - 1
            from > index && to <= index -> index + 1
            else -> index
        }
        publish()
    }

    fun removeQueued(at: Int) {
        if (at !in queue.indices || at == index) return
        queue = queue.filterIndexed { item, _ -> item != at }
        if (at < index) index--
        publish()
    }

    fun clearUpcoming() {
        val entry = current ?: return
        queue = listOf(entry)
        index = 0
        publish()
    }

    internal fun shuffleUpcoming() {
        if (!hasNext) return
        queue = queue.take(index + 1) + queue.drop(index + 1).shuffled()
        publish()
    }

    fun next() {
        if (index < queue.lastIndex) {
            index += 1
            load()
        }
    }

    fun previous() {
        if (position > 3000 || index == 0) {
            seek(0)
        } else {
            index -= 1
            load()
        }
    }

    fun toggle() {
        if (playing || preparing) pause() else resume()
    }

    fun toggleRepeat() {
        repeat = !repeat
        publish()
    }

    fun seek(target: Int) {
        restoredTvQueue?.let { restored ->
            restoredTvQueue = restored.copy(position = target.coerceIn(0, restored.duration))
            publish()
            return
        }
        if (!ready || duration == 0) return
        player?.seekTo(target.coerceIn(0, duration).toLong())
        publish()
    }

    fun pause() {
        resumeOnReconnect = false
        requested = false
        resumeOnFocus = false
        player?.pause()
        manager.abandonAudioFocusRequest(focus)
        publish()
    }

    fun enableAnalysis(enabled: Boolean, xbox: Boolean = false) {
        analysis.setEnabled(enabled, xbox)
    }

    fun sampleMusic(target: OrbitMusicSignal) {
        if (playing) analysis.copyInto(target) else target.silence()
    }

    fun sampleXbox(target: WebsiteXboxSignal, parked: Boolean) {
        if (playing) analysis.copyXboxInto(target, parked) else target.silence()
    }

    private fun resume() {
        if (player == null || error != null) {
            if (current != null) load(if (BuildConfig.FIRE_TV) position else 0)
            return
        }
        if (requestPlayback()) {
            musicStopped = false
            if (player?.playbackState == Player.STATE_IDLE) player?.prepare()
            if (player?.playbackState == Player.STATE_ENDED) player?.seekTo(0)
            player?.play()
            publish()
        }
    }

    private fun requestPlayback(): Boolean {
        if (video != null) return false
        resumeOnReconnect = false
        ensureForeground()
        requested = manager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (!requested) fail("Audio is in use by another app.")
        return requested
    }

    private fun ensureForeground() {
        if (foregroundMedia) return
        startForeground(17, notification())
        foregroundMedia = true
        startService(Intent(this, OrbitAudioService::class.java))
    }

    private fun load(startPosition: Int = 0) {
        val entry = current ?: return
        val restored = restoredTvQueue
        if (restored != null && restored.entries[restored.index].uri != entry.uri) restoredTvQueue = null
        error = null
        musicStopped = false
        recordedCurrent = false
        if (!requestPlayback()) return
        try {
            val media = player ?: createPlayer().also { player = it }
            val serverSource = if (BuildConfig.FIRE_TV) tvMusicMediaSource(this, entry) else null
            when {
                serverSource != null -> media.setMediaSource(serverSource, startPosition.toLong())
                BuildConfig.FIRE_TV -> media.setMediaItem(MediaItem.fromUri(Uri.parse(entry.uri)), startPosition.toLong())
                else -> media.setMediaItem(MediaItem.fromUri(Uri.parse(entry.uri)))
            }
            restoredTvQueue = null
            media.prepare()
            media.play()
            publish()
        } catch (_: Exception) {
            fail("This audio file could not be opened.")
        }
    }

    private fun createPlayer(): ExoPlayer {
        val renderers = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(context: Context, outputFloat: Boolean, playbackParameters: Boolean): AudioSink {
                val sink = DefaultAudioSink.Builder(context).setEnableFloatOutput(false)
                    .setAudioProcessors(arrayOf(analysis)).build()
                return object : ForwardingAudioSink(sink) {
                    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
                        analysis.inputPresentationUs = presentationTimeUs
                        return super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
                    }

                    override fun getCurrentPositionUs(sourceEnded: Boolean): Long =
                        super.getCurrentPositionUs(sourceEnded).also { position ->
                            analysis.playbackPositionUs = if (position == Long.MIN_VALUE) C.TIME_UNSET else position
                        }
                }
            }
        }
        return ExoPlayer.Builder(this, renderers).build().apply {
            volume = this@OrbitAudioService.volume
            addListener(object : Player.Listener {
                override fun onEvents(eventPlayer: Player, events: Player.Events) {
                    if (eventPlayer.playbackState == Player.STATE_ENDED && requested) {
                        when {
                            repeat -> eventPlayer.seekTo(0)
                            index < queue.lastIndex -> next()
                            else -> pause()
                        }
                    }
                    if (eventPlayer.isPlaying && !recordedCurrent) {
                        current?.let(library::played)
                        recordedCurrent = true
                    }
                    if (events.containsAny(Player.EVENT_IS_PLAYING_CHANGED, Player.EVENT_PLAYBACK_STATE_CHANGED)) {
                        publish()
                    }
                }

                override fun onPlayerError(failure: PlaybackException) {
                    fail("This audio file could not be played.")
                }
            })
        }
    }

    private fun fail(message: String) {
        error = message
        requested = false
        player?.pause()
        manager.abandonAudioFocusRequest(focus)
        publish()
    }

    private fun publish() {
        val entry = current
        val screen = video?.videoTransport()
        if (screen == null) checkpointTvMusic()
        lastVideoState = screen
        lastVideoPublished = SystemClock.elapsedRealtime()
        val enabled = externalEnabled()
        session.isActive = enabled && (screen != null || entry != null)
        if (screen == null && entry != null) loadSessionCover(entry)
        val metadata = if (screen != null) SessionMetadata(screen.title, screen.subtitle, "", screen.duration, null)
            else entry?.let { SessionMetadata(it.title, it.artist, it.album, duration.toLong(), sessionCover) }
        if (lastMetadata != metadata) {
            lastMetadata = metadata
            session.setMetadata(metadata?.let {
                MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, it.title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, it.artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, it.album)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, it.duration.coerceAtLeast(0))
                    .apply { it.cover?.let { image -> putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, image) } }
                    .build()
            })
        }
        val state = screen?.state ?: when {
            entry == null -> PlaybackState.STATE_NONE
            error != null -> PlaybackState.STATE_ERROR
            preparing -> PlaybackState.STATE_BUFFERING
            playing -> PlaybackState.STATE_PLAYING
            musicStopped -> PlaybackState.STATE_STOPPED
            else -> PlaybackState.STATE_PAUSED
        }
        val builder = PlaybackState.Builder().setState(state, screen?.position ?: position.toLong(),
            screen?.speed ?: if (playing) 1f else 0f, lastVideoPublished)
        if (enabled && metadata != null) {
            var actions = PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or
                PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_STOP
            if (screen?.prepared == true || (screen == null && duration > 0)) actions = actions or
                PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND
            if (screen == null) {
                actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
                if (hasNext) actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
                builder.addCustomAction("orbit.repeat", if (repeat) "Turn repeat off" else "Turn repeat on",
                    android.R.drawable.ic_menu_revert)
                if (hasNext) builder.addCustomAction("orbit.shuffle-upcoming", "Shuffle upcoming tracks",
                    android.R.drawable.ic_menu_sort_by_size)
            }
            builder.setActions(actions)
        }
        session.setPlaybackState(builder.build())
        if (foregroundMedia) {
            getSystemService(NotificationManager::class.java).notify(17, notification())
        }
        listeners.toList().forEach { it() }
    }

    private fun loadSessionCover(entry: MediaEntry) {
        if (coverFor == entry) return
        coverFor = entry
        sessionCover = null
        imageWorker.execute {
            val bitmap = runCatching { OrbitArtwork.sessionCover(applicationContext, entry) }.getOrNull()
            main.post {
                if (!closed && coverFor == entry && current == entry) {
                    sessionCover = bitmap
                    if (bitmap != null) publish()
                }
            }
        }
    }

    private fun notification(): Notification {
        fun control(action: String, id: Int) = PendingIntent.getService(
            this, id, Intent(this, OrbitAudioService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE
        )
        val screen = video?.videoTransport()
        val open = if (screen != null) Intent(this, PlaybackActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        else Intent(this, MainActivity::class.java)
        val active = isActivePlaying()
        val builder = Notification.Builder(this, "orbit_playback")
            .setContentTitle(screen?.title ?: current?.title ?: "Orbit")
            .setContentText(screen?.subtitle?.ifBlank { "Video" } ?: current?.artist?.ifBlank { "Orbit" } ?: "Orbit")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(active)
        if (externalEnabled()) {
            fun action(label: String, resource: Int, name: String, code: Int) {
                builder.addAction(Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, resource),
                    label, control(name, code)).build())
            }
            action(if (screen == null) "Previous" else "Back", if (screen == null) android.R.drawable.ic_media_previous
                else android.R.drawable.ic_media_rew, "previous", 2)
            action(if (active) "Pause" else "Play", if (active) android.R.drawable.ic_media_pause
                else android.R.drawable.ic_media_play, "toggle", 3)
            val forward = screen != null || hasNext
            if (forward) action(if (screen == null) "Next" else "Forward",
                if (screen == null) android.R.drawable.ic_media_next else android.R.drawable.ic_media_ff, "next", 4)
            val compact = if (forward) intArrayOf(0, 1, 2) else intArrayOf(0, 1)
            builder.setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(*compact))
        }
        return builder.build()
    }

    override fun onDestroy() {
        checkpointTvMusic()
        tvQueueWorker?.shutdown()
        closed = true
        imageWorker.shutdownNow()
        library.preferences.unregisterOnSharedPreferenceChangeListener(mediaSettings)
        unregisterReceiver(headphones)
        manager.unregisterAudioDeviceCallback(audioDevices)
        manager.abandonAudioFocusRequest(focus)
        player?.release()
        analysis.close()
        session.release()
        super.onDestroy()
    }
}
