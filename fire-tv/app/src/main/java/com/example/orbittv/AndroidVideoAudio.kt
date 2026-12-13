package com.example.orbittv

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioProfile
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.Spatializer
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONArray
import org.json.JSONObject

/**
 * Audio inspection and reconfiguration share the existing private mpv IPC endpoint. JNI audio
 * reconfiguration can wait on the native output, so this work stays off the playback UI thread.
 */
internal class AndroidVideoAudio(
    context: Context,
    private val endpoint: File,
    releaseName: String?,
    private val publish: (VideoAudioDetails, Map<Int, String>) -> Unit,
) : AutoCloseable {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val revision = AtomicInteger()
    private val releaseClaimsAtmos = releaseName?.contains(Regex("\\batmos\\b", RegexOption.IGNORE_CASE)) == true
    private val decoders = mutableMapOf<VideoAudioFormat, String?>()
    private val deviceListener = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<AudioDeviceInfo>) = refresh()
        override fun onAudioDevicesRemoved(removedDevices: Array<AudioDeviceInfo>) = refresh()
    }
    private val routePoll = Runnable { refresh() }
    private var closed = false
    private var started = false
    private var watching = false
    private var running = false
    private var rerun = false
    private var preferences = VideoAudioPreferences()
    private var manual = false
    private var normalSpeed = true
    private var requestedBitstream = ""

    fun start(initial: VideoAudioPreferences) {
        preferences = initial
        started = true
        watching = runCatching {
            manager.registerAudioDeviceCallback(deviceListener, handler)
        }.isSuccess
        refresh()
    }

    fun refresh(
        settings: VideoAudioPreferences = preferences,
        manualTrack: Boolean = manual,
        atNormalSpeed: Boolean = normalSpeed,
    ) {
        if (closed || !started) return
        if (settings != preferences || manualTrack != manual || atNormalSpeed != normalSpeed) {
            revision.incrementAndGet()
        }
        preferences = settings
        manual = manualTrack
        normalSpeed = atNormalSpeed
        handler.removeCallbacks(routePoll)
        if (running) {
            rerun = true
            return
        }
        running = true
        val version = revision.get()
        worker.execute {
            val result = runCatching { inspect(settings, manualTrack, atNormalSpeed, version) }.getOrNull()
            handler.post {
                if (closed) return@post
                running = false
                if (revision.get() == version && result != null) publish(result.first, result.second)
                if (rerun) {
                    rerun = false
                    refresh()
                } else if (preferences.output == VideoAudioMode.PASSTHROUGH ||
                    preferences.output == VideoAudioMode.AUTOMATIC && preferences.preferAtmos) {
                    // A user can switch between connected endpoints without an add/remove callback.
                    handler.postDelayed(routePoll, 3_000)
                }
            }
        }
    }

    override fun close() {
        closed = true
        revision.incrementAndGet()
        handler.removeCallbacks(routePoll)
        if (watching) runCatching { manager.unregisterAudioDeviceCallback(deviceListener) }
        worker.shutdownNow()
    }

    private fun inspect(settings: VideoAudioPreferences, manualTrack: Boolean, normal: Boolean, version: Int):
        Pair<VideoAudioDetails, Map<Int, String>> = LocalSocket().use { socket ->
        socket.connect(LocalSocketAddress(endpoint.path, LocalSocketAddress.Namespace.FILESYSTEM))
        socket.soTimeout = 400
        val ipc = AudioIpc(socket)
        val rows = ipc.property("track-list") as? JSONArray ?: JSONArray()
        val tracks = (0 until minOf(rows.length(), 128)).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            if (row.optString("type") != "audio") return@mapNotNull null
            val id = row.optInt("id", -1).takeIf { it > 0 } ?: return@mapNotNull null
            VideoAudioTrack(id, row.optString("codec"), row.optString("codec-profile"), row.optString("lang"),
                row.optBoolean("visual-impaired"), row.optBoolean("commentary"), row.optBoolean("selected"),
                row.optInt("demux-samplerate"), row.optInt("demux-channel-count"))
        }
        val current = tracks.firstOrNull { it.selected }
        val backend = ipc.property("current-ao") as? String
        val decoder = (ipc.property("current-tracks/audio/decoder-desc") as? String)?.take(120)
        val output = ipc.property("audio-out-params") as? JSONObject
        val (outputLabel, encoded) = observedAudioOutput(output?.optString("format").orEmpty(),
            output?.optInt("channel-count") ?: 0, backend)
        val devices = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            runCatching { manager.getAudioDevicesForAttributes(attributes) }.getOrDefault(emptyList())
        } else emptyList()
        val route = devices.singleOrNull()
        val profiles by lazy {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runCatching { manager.getDirectProfilesForAttributes(attributes) }.getOrDefault(emptyList())
            } else emptyList()
        }
        val direct = mutableMapOf<Pair<VideoAudioFormat, Int>, Boolean>()
        val selection = decideVideoAudio(tracks, settings, manualTrack, normal) { track ->
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                (backend == "audiotrack" || backend == null && requestedBitstream.isNotEmpty()) &&
                route != null && direct.getOrPut(track.format to track.sampleRate) {
                    canSendBitstream(route, track, profiles)
                }
        }
        if (revision.get() == version) {
            if (requestedBitstream != selection.bitstream &&
                ipc.set("options/audio-spdif", selection.bitstream)) {
                requestedBitstream = selection.bitstream
            }
            if (selection.track != null && current?.id != selection.track.id) ipc.set("aid", selection.track.id)
        }
        val note = buildList {
            if (encoded) add("Receiver controls volume and audio processing. Atmos rendering is not confirmed.")
            else if (current != null && (settings.output == VideoAudioMode.PASSTHROUGH ||
                    settings.output == VideoAudioMode.AUTOMATIC && settings.preferAtmos && current.format.atmos)) {
                if (!normal) add("Decoded audio while using playback speed.")
                else if (outputLabel != "Pending" && selection.bitstream.isNotEmpty() && requestedBitstream == selection.bitstream) {
                    add("Encoded audio requested. The observed output is still decoded.")
                } else if (selection.bitstream.isEmpty()) add("This route has no confirmed compatible encoded path.")
            }
            if (releaseClaimsAtmos && current?.format?.atmos != true) add("Release name claims Atmos. The selected stream does not verify it.")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                backend == "audiotrack" && !encoded && route != null && supportsSpatialization(output)) {
                add("Android spatial audio is available for this PCM format.")
            }
            if (current != null && current.format != VideoAudioFormat.OTHER) {
                if (decoders.getOrPut(current.format) { platformDecoder(current) } != null) {
                    add("Android exposes a compatible decoder. Orbit playback uses mpv.")
                }
            }
        }.joinToString(" ").ifBlank { null }
        val details = VideoAudioDetails(current?.description, outputLabel, backend?.takeUnless { it == "null" },
            if (devices.size > 1) "Multiple system media outputs" else route?.let(::routeLabel),
            encoded, note, settings.output, decoder)
        details to tracks.mapNotNull { track -> track.description?.let { track.id to it } }.toMap()
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun canSendBitstream(route: AudioDeviceInfo, track: VideoAudioTrack, profiles: List<AudioProfile>): Boolean = runCatching {
        val hdmi = route.type in setOf(AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_HDMI_EARC, AudioDeviceInfo.TYPE_HDMI_ARC)
        val encoding = when (track.format) {
            VideoAudioFormat.DIGITAL -> {
                if (!hdmi && route.type != AudioDeviceInfo.TYPE_LINE_DIGITAL) return false
                AudioFormat.ENCODING_AC3
            }
            VideoAudioFormat.DIGITAL_PLUS, VideoAudioFormat.DIGITAL_PLUS_ATMOS -> {
                if (!hdmi) return false
                if (track.format.atmos) AudioFormat.ENCODING_E_AC3_JOC else AudioFormat.ENCODING_E_AC3
            }
            VideoAudioFormat.TRUEHD, VideoAudioFormat.TRUEHD_ATMOS -> {
                if (route.type !in setOf(AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_HDMI_EARC)) return false
                AudioFormat.ENCODING_DOLBY_TRUEHD
            }
            VideoAudioFormat.OTHER -> return false
        }
        if (encoding !in route.encodings || track.sampleRate !in 8_000..192_000) return false
        if (profiles.none { it.format == encoding && (it.sampleRates.isEmpty() || track.sampleRate in it.sampleRates) }) return false
        val carrier = if (track.format == VideoAudioFormat.DIGITAL) track.sampleRate else 192_000
        // AudioTrack in the packaged mpv writes stereo IEC 61937, not bare E-AC-3 or TrueHD.
        directBitstream(encoding, track.sampleRate) && directBitstream(AudioFormat.ENCODING_IEC61937, carrier)
    }.getOrDefault(false)

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun directBitstream(encoding: Int, sampleRate: Int): Boolean {
        val format = AudioFormat.Builder().setEncoding(encoding).setSampleRate(sampleRate)
            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build()
        return AudioManager.getDirectPlaybackSupport(format, attributes) and
            AudioManager.DIRECT_PLAYBACK_BITSTREAM_SUPPORTED != 0
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun supportsSpatialization(output: JSONObject?): Boolean = runCatching {
        val rate = output?.optInt("samplerate") ?: return false
        val mask = when (output.optString("channels")) {
            "mono" -> AudioFormat.CHANNEL_OUT_MONO
            "stereo" -> AudioFormat.CHANNEL_OUT_STEREO
            "5.1" -> AudioFormat.CHANNEL_OUT_5POINT1
            "7.1" -> AudioFormat.CHANNEL_OUT_7POINT1_SURROUND
            else -> return false
        }
        val encoding = when (output.optString("format")) {
            "float", "floatp" -> AudioFormat.ENCODING_PCM_FLOAT
            "s16", "s16p" -> AudioFormat.ENCODING_PCM_16BIT
            else -> return false
        }
        val spatializer = manager.spatializer
        spatializer.immersiveAudioLevel != Spatializer.SPATIALIZER_IMMERSIVE_LEVEL_NONE &&
            spatializer.isAvailable && spatializer.isEnabled &&
            spatializer.canBeSpatialized(attributes, AudioFormat.Builder().setEncoding(encoding)
                .setSampleRate(rate).setChannelMask(mask).build())
    }.getOrDefault(false)

    private fun platformDecoder(track: VideoAudioTrack): String? = runCatching {
        val mime = when (track.format) {
            VideoAudioFormat.DIGITAL -> MediaFormat.MIMETYPE_AUDIO_AC3
            VideoAudioFormat.DIGITAL_PLUS -> MediaFormat.MIMETYPE_AUDIO_EAC3
            VideoAudioFormat.DIGITAL_PLUS_ATMOS -> MediaFormat.MIMETYPE_AUDIO_EAC3_JOC
            VideoAudioFormat.TRUEHD, VideoAudioFormat.TRUEHD_ATMOS -> MediaFormat.MIMETYPE_AUDIO_DOLBY_TRUEHD
            VideoAudioFormat.OTHER -> return null
        }
        if (track.sampleRate !in 8_000..192_000 || track.channels !in 1..32) return null
        MediaCodecList(MediaCodecList.ALL_CODECS).findDecoderForFormat(
            MediaFormat.createAudioFormat(mime, track.sampleRate, track.channels))
    }.getOrNull()

    private class AudioIpc(socket: LocalSocket) {
        private val input = socket.inputStream.bufferedReader()
        private val output = socket.outputStream
        private var sequence = 0
        fun property(name: String): Any? = request("get_property", name).opt("data").takeUnless { it == JSONObject.NULL }
        fun set(name: String, value: Any) = request("set_property", name, value).optString("error") == "success"

        private fun request(vararg args: Any): JSONObject {
            val id = ++sequence
            val request = JSONObject().put("command", JSONArray(args.toList())).put("request_id", id)
            output.write((request.toString() + "\n").toByteArray())
            repeat(16) {
                val line = input.readLine() ?: throw IOException("mpv audio IPC closed")
                val message = JSONObject(line)
                if (message.optInt("request_id") == id) return message
            }
            throw IOException("mpv audio IPC response missing")
        }
    }

    private companion object {
        val attributes: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()

        fun routeLabel(device: AudioDeviceInfo) = when (device.type) {
            AudioDeviceInfo.TYPE_HDMI -> "HDMI"
            AudioDeviceInfo.TYPE_HDMI_ARC -> "HDMI ARC"
            AudioDeviceInfo.TYPE_HDMI_EARC -> "HDMI eARC"
            AudioDeviceInfo.TYPE_LINE_DIGITAL -> "Digital audio"
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Device speakers"
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Wired headphones"
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_HEARING_AID -> "Bluetooth audio"
            else -> "Android media output"
        }
    }
}
