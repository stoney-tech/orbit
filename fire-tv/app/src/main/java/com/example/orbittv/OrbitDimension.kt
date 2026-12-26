package com.example.orbittv

import kotlin.math.exp

internal enum class PrismWorld(val shaderIndex: Int, val label: String) {
    JOURNEY(-1, "Continuous Journey"),
    TUNNEL(0, "Infinite Tunnel"),
    CATHEDRAL(1, "Crystal Cathedral"),
    MANDALA(2, "Mandala Vortex"),
    PORTALS(3, "Endless Portals"),
    LIQUID(4, "Liquid Infinity");

    companion object {
        fun saved(value: String?) = entries.firstOrNull { it.name == value } ?: JOURNEY
    }
}

internal enum class DimensionPalette(val label: String) {
    ORIGINAL("Original scene"), THEME("Theme colors"), SPECTRUM("Cyan and violet"), WARM("Warm iridescence");

    companion object {
        fun saved(value: String?) = entries.firstOrNull { it.name == value } ?: ORIGINAL
    }
}

/** One mutable presentation snapshot, copied between the UI and graphics threads. */
internal class DimensionFrame {
    var mode = MusicVisual.OBSIDIAN
    var time = 0f
    var travel = 0f
    var from = 0
    var to = 0
    var blend = 1f
    var autoJourney = false
    var bass = 0f
    var mid = 0f
    var treble = 0f
    var rms = 0f
    var onset = 0f
    var audioPositionUs = -1L
    var audioCaptureNanos = 0L
    var intensity = 1f
    var seed = .31f
    var palette = DimensionPalette.ORIGINAL
    var accent = 0xff49ffc3.toInt()
    var exposure = 1f
    var targetSeconds = 1f / 60f
    var elapsed = 0f
    var frozen = false
    var throttled = false
    var phosphorMode = PhosphorMode.XY
    private var stereoFrame: PhosphorFrame? = null
    val stereo: PhosphorFrame
        get() = stereoFrame ?: PhosphorFrame().also { stereoFrame = it }

    fun copyFrom(other: DimensionFrame) {
        mode = other.mode
        time = other.time; travel = other.travel; from = other.from; to = other.to; blend = other.blend; autoJourney = other.autoJourney
        bass = other.bass; mid = other.mid; treble = other.treble; rms = other.rms; onset = other.onset
        audioPositionUs = other.audioPositionUs; audioCaptureNanos = other.audioCaptureNanos
        intensity = other.intensity; seed = other.seed; palette = other.palette; accent = other.accent
        exposure = other.exposure; elapsed = other.elapsed; frozen = other.frozen; throttled = other.throttled
        phosphorMode = other.phosphorMode; targetSeconds = other.targetSeconds
        if (mode == MusicVisual.PHOSPHOR) stereo.copyFrom(other.stereo)
        else stereoFrame?.silence()
    }
}

/** Continuous bounded camera/transition state. Audio values come from the existing player FFT. */
internal class DimensionMotion {
    private var clock = 0.0
    private var distance = 0.0
    private var speed = 1.0
    private var sceneAge = 0.0
    private var transition = transitionSeconds
    private var initialized = false
    private var requested = PrismWorld.JOURNEY
    private var lastEpoch = -1
    private var lastOnset = false
    private var onsetAge = 0.0
    private var beatConfidence = 0f
    private val output = DimensionFrame()

    /** Prime a replacement surface on the UI thread, before its first GL draw.
     * This is a snapshot. It must never advance the playback camera or reacquire PCM. */
    fun prime(target: DimensionFrame, mode: MusicVisual, options: MusicVisualOptions, seed: Float) {
        target.copyFrom(output)
        target.mode = mode
        target.seed = seed
        target.palette = options.palette
        target.exposure = options.brightness.coerceIn(.08f, 1.45f)
        target.autoJourney = mode == MusicVisual.PRISM && options.world == PrismWorld.JOURNEY
        if (mode == MusicVisual.PRISM && !target.autoJourney) {
            target.to = options.world.shaderIndex
            target.from = target.to
            target.blend = 1f
        }
        if (mode == MusicVisual.PHOSPHOR) {
            target.phosphorMode = options.phosphorMode
            target.stereo.silence()
        }
    }

    fun advance(mode: MusicVisual, options: MusicVisualOptions, signal: WebsiteXboxSignal,
                seconds: Float, allowMotion: Boolean, allowAudio: Boolean, seed: Float, accent: Int,
                exposure: Float, nowNanos: Long): DimensionFrame {
        val wall = seconds.coerceIn(0f, .25f)
        val present = allowAudio && signal.reactive.current(nowNanos)
        val moving = allowMotion && (options.ambientWhenPaused || signal.active || signal.stereoAvailable())
        val dt = if (moving) wall.toDouble() else 0.0
        output.mode = mode
        val features = signal.reactive
        if (present && features.epoch != lastEpoch) {
            lastEpoch = features.epoch
            output.bass = 0f; output.mid = 0f; output.treble = 0f; output.rms = 0f; output.onset = 0f
            lastOnset = false
            beatConfidence = 0f
            onsetAge = 0.0
        }
        if (present) {
            output.bass = (features.bands[0] * .38f + features.bands[1] * .62f).coerceIn(0f, 1f)
            output.mid = (features.bands[2] * .25f + features.bands[3] * .45f + features.bands[4] * .3f).coerceIn(0f, 1f)
            output.treble = features.bands[5].coerceIn(0f, 1f)
            output.rms = features.rms.coerceIn(0f, 1f)
            output.onset = features.onset.coerceIn(0f, 1f)
        } else {
            val decay = exp(-wall / .28f)
            output.bass *= decay; output.mid *= decay; output.treble *= decay
            output.rms *= decay; output.onset *= decay
        }
        onsetAge += dt
        val onset = present && output.onset > .29f
        if (onset && !lastOnset) {
            beatConfidence = if (onsetAge in .26..1.5) (beatConfidence * .65f + .35f).coerceAtMost(1f) else beatConfidence * .55f
            onsetAge = 0.0
        }
        if (onsetAge > 1.6) beatConfidence *= exp(-wall * .8f)
        lastOnset = onset
        // Camera inertia responds to sustained low-band energy, avoiding per-kick velocity jumps.
        val targetSpeed = (options.speed * (1f + output.bass * .22f)).coerceIn(0f, 3f)
        speed += (targetSpeed - speed) * (1.0 - exp(-dt / .75))
        clock = (clock + dt) % coordinatePeriod
        distance = (distance + dt * speed * 2.5) % coordinatePeriod
        output.autoJourney = mode == MusicVisual.PRISM && options.world == PrismWorld.JOURNEY
        if (mode == MusicVisual.PRISM) updateWorld(options.world, dt, onset)
        output.time = clock.toFloat()
        output.travel = distance.toFloat()
        output.intensity = options.sensitivity.coerceIn(0f, 2f)
        output.seed = seed
        output.palette = options.palette
        output.accent = accent
        output.exposure = (exposure * options.brightness).coerceIn(.08f, 1.45f)
        output.elapsed = wall
        output.frozen = !allowMotion
        output.throttled = !moving || !present || signal.pcmRms < .001f
        output.phosphorMode = options.phosphorMode
        output.audioPositionUs = if (present) features.positionUs else -1L
        output.audioCaptureNanos = if (present) features.captureNanos else 0L
        if (mode == MusicVisual.PHOSPHOR) {
            if (allowAudio) output.stereo.copyFrom(signal.stereo) else output.stereo.silence()
            if (output.stereo.available) {
                output.audioPositionUs = output.stereo.positionUs
                output.audioCaptureNanos = output.stereo.captureNanos
            }
            if (output.phosphorMode == PhosphorMode.XY && output.stereo.available && output.stereo.channels == 1) {
                // Keep the owner's saved XY selection, while making mono output truthful.
                output.phosphorMode = PhosphorMode.WAVEFORM
            }
        }
        return output
    }

    private fun updateWorld(selection: PrismWorld, dt: Double, onset: Boolean) {
        if (!initialized) {
            initialized = true
            requested = selection
            output.to = selection.shaderIndex.coerceAtLeast(0)
            output.from = output.to
        }
        if (selection != requested) {
            requested = selection
            sceneAge = 0.0
            // The GL presenter owns interpolation. Forward the latest intent
            // immediately, even when a prior target is still being prepared.
            if (selection != PrismWorld.JOURNEY) transition = transitionSeconds
        }
        if (dt == 0.0) {
            if (requested != PrismWorld.JOURNEY) output.to = requested.shaderIndex
            output.from = output.to
            output.blend = 1f
            transition = transitionSeconds
            return
        }
        sceneAge += dt
        if (transition < transitionSeconds) {
            transition = (transition + dt).coerceAtMost(transitionSeconds)
        } else {
            val next = if (requested != PrismWorld.JOURNEY) requested.shaderIndex
                else if (sceneAge >= 26.0 || (sceneAge >= 18.0 && beatConfidence > .35f && onset))
                    (output.to + 1) % 5 else output.to
            if (next != output.to) {
                output.from = output.to
                output.to = next
                transition = if (dt > 0.0) 0.0 else transitionSeconds
                sceneAge = 0.0
            }
        }
        val progress = (transition / transitionSeconds).toFloat()
        output.blend = progress * progress * (3f - 2f * progress)
    }

    companion object {
        const val coordinatePeriod = 3072.0
        const val transitionSeconds = 3.8
        fun artistSeed(artist: String, album: String): Float {
            val hash = (artist.hashCode() * 31 + album.hashCode()) and Int.MAX_VALUE
            return if (artist.isBlank() && album.isBlank()) .31f else (hash % 1048573) / 1048573f
        }
    }
}

/** A render-side transition follows the requested world only once both
 * specializations are available. While compilation runs, the existing world
 * keeps moving with the actual camera and audio. The model owns the requests. */
internal class DimensionPresentation {
    var from = -1
        private set
    var to = -1
        private set
    var blend = 1f
        private set
    private var progress = 1f
    private var lastSceneTime = 0f
    val initialized get() = to >= 0
    val settled get() = from == to

    fun initialize(world: Int, sceneTime: Float) {
        from = world
        to = world
        blend = 1f
        progress = 1f
        lastSceneTime = sceneTime
    }

    fun advance(wanted: Int, sceneTime: Float, snap: Boolean, targetReady: Boolean, transitionReady: Boolean, manual: Boolean = false) {
        val difference = sceneTime - lastSceneTime
        val delta = (if (difference < -1000f) difference + DimensionMotion.coordinatePeriod.toFloat()
            else difference).coerceIn(0f, .6f)
        lastSceneTime = sceneTime
        if (snap) {
            if (targetReady) initialize(wanted, sceneTime)
            return
        }
        if (!settled) {
            // A new choice first returns to the closest endpoint of the
            // linked pair, reusing that program with continuous blend.
            val interrupted = manual && wanted != to
            val reverse = interrupted && (wanted == from || progress < .5f)
            val seconds = when {
                interrupted -> .32f
                manual -> .84f
                else -> DimensionMotion.transitionSeconds.toFloat()
            }
            progress = (progress + (if (reverse) -delta else delta) / seconds).coerceIn(0f, 1f)
            blend = progress * progress * (3f - 2f * progress)
            if (reverse && progress == 0f) initialize(from, sceneTime)
            else if (progress == 1f) initialize(to, sceneTime)
            return
        }
        if (wanted != to && transitionReady) {
            from = to
            to = wanted
            progress = 0f
            blend = 0f
        }
    }
}

private fun WebsiteXboxSignal.stereoAvailable() = wantsStereo && stereo.available
