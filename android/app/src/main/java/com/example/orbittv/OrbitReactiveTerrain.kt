package com.example.orbittv

import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.sin

/** The scene choice is independent of the saved legacy theme backdrop. */
internal enum class ReactiveBackground(val id: String, val label: String,
    val dimension: MusicVisual? = null, val world: PrismWorld = PrismWorld.JOURNEY) {
    EXISTING("existing", "Theme backdrop"), PLASMA("plasma", "Plasma"), TERRAIN("terrain", "Neon Rift · terrain only"),
    FALLING_LINES("falling-lines", "Falling Lines"), LIQUID_GLASS("liquid-glass", "Liquid Glass"),
    PLASMA_TERRAIN("plasma-terrain", "Neon Rift"),
    OBSIDIAN("dimension-obsidian", "Obsidian", MusicVisual.OBSIDIAN),
    PRISM("dimension-prism", "Prism · Continuous Journey", MusicVisual.PRISM),
    PRISM_TUNNEL("dimension-tunnel", "Prism · Infinite Tunnel", MusicVisual.PRISM, PrismWorld.TUNNEL),
    PRISM_CATHEDRAL("dimension-cathedral", "Prism · Crystal Cathedral", MusicVisual.PRISM, PrismWorld.CATHEDRAL),
    PRISM_MANDALA("dimension-mandala", "Prism · Mandala Vortex", MusicVisual.PRISM, PrismWorld.MANDALA),
    PRISM_PORTALS("dimension-portals", "Prism · Endless Portals", MusicVisual.PRISM, PrismWorld.PORTALS),
    PRISM_LIQUID("dimension-liquid", "Prism · Liquid Infinity", MusicVisual.PRISM, PrismWorld.LIQUID),
    PHOSPHOR("dimension-phosphor", "Phosphor", MusicVisual.PHOSPHOR);

    companion object {
        fun saved(value: String?) = entries.firstOrNull { it.id == value || it.name.equals(value, true) }
            ?: if (value == "neon-rift") PLASMA_TERRAIN else EXISTING
    }
}

/** Newest signal at age zero. History follows the advancing terrain towards the viewer. */
internal class ReactiveTerrainFrame {
    private val count = OrbitReactiveCore.reactiveHistoryRows
    private val stride = 6 + OrbitReactiveCore.reactiveSpectrumSize
    private val values = FloatArray(count * stride)
    val latest = FloatArray(stride)
    var head = 0
        private set
    var fraction = 0f
    // Preserve the camera when clearing stale media history on pause or seek.
    var travel = 0f
    var decay = 1f
    var sensitivity = 1f
    var brightness = 1f

    fun clear() {
        values.fill(0f)
        latest.fill(0f)
        head = 0
        fraction = 0f
        decay = 1f
    }

    fun push(source: FloatArray, destination: FloatArray, mix: Float) {
        head = (head + count - 1) % count
        val offset = head * stride
        for (index in latest.indices) values[offset + index] = source[index] + (destination[index] - source[index]) * mix
    }

    fun updateNewest() = latest.copyInto(values, head * stride)

    fun feature(age: Float, index: Int): Float {
        val position = (age - fraction).coerceIn(0f, (count - 1).toFloat())
        val first = position.toInt()
        val second = minOf(count - 1, first + 1)
        val a = values[((head + first) % count) * stride + index]
        val b = values[((head + second) % count) * stride + index]
        // Only the newest partial media row interpolates to the current frame.
        val sample = if (age < fraction && fraction > .0001f) latest[index] + (a - latest[index]) * (age / fraction)
            else a + (b - a) * (position - first)
        return (sample * decay * sensitivity).coerceIn(0f, 1f)
    }

    /** All vertices on a projected row share its media age. Resolve the ring and interpolation once. */
    fun features(age: Float, target: FloatArray) {
        val position = (age - fraction).coerceIn(0f, (count - 1).toFloat())
        val first = position.toInt()
        val firstOffset = ((head + first) % count) * stride
        if (age < fraction && fraction > .0001f) {
            val mix = age / fraction
            for (index in latest.indices) {
                val a = latest[index]
                val sample = a + (values[firstOffset + index] - a) * mix
                target[index] = (sample * decay * sensitivity).coerceIn(0f, 1f)
            }
        } else {
            val nextOffset = ((head + minOf(count - 1, first + 1)) % count) * stride
            val mix = position - first
            for (index in latest.indices) {
                val a = values[firstOffset + index]
                val sample = a + (values[nextOffset + index] - a) * mix
                target[index] = (sample * decay * sensitivity).coerceIn(0f, 1f)
            }
        }
    }

    fun copyFrom(other: ReactiveTerrainFrame) {
        other.values.copyInto(values)
        other.latest.copyInto(latest)
        head = other.head
        fraction = other.fraction
        travel = other.travel
        decay = other.decay
        sensitivity = other.sensitivity
        brightness = other.brightness
    }
}

/** Main-thread clock, independent of the GL surface and its lifecycle. */
internal class ReactiveTerrainHistory {
    val frame = ReactiveTerrainFrame()
    private val previous = FloatArray(frame.latest.size)
    private var epoch = -1
    private var positionUs = -1L
    private var time = 0f
    private var distance = 0.0
    private var quiet = 0f

    fun advance(audio: ReactiveAudioFrame, nowNanos: Long, wallDelta: Float, speed: Float,
                sensitivity: Float, brightness: Float, enabled: Boolean, motion: Boolean) {
        frame.sensitivity = sensitivity.coerceIn(0f, 3f)
        frame.brightness = brightness.coerceIn(0f, 1.4f)
        if (!motion) {
            clear()
            return
        }
        if (!enabled || !audio.current(nowNanos) || audio.rms <= .001f) {
            quiet += wallDelta.coerceIn(0f, .2f)
            frame.decay = OrbitReactiveCore.reactiveFollow(frame.decay, 0f, wallDelta, .42f)
            if (quiet >= 3f) clear()
            return
        }
        val delta = audio.positionUs - positionUs
        val discontinuity = epoch != audio.epoch || delta < 0L || delta > 350_000L || quiet >= 3f
        if (discontinuity) {
            clear()
            epoch = audio.epoch
            positionUs = audio.positionUs
            audio.bands.copyInto(frame.latest)
            audio.spectrum.copyInto(frame.latest, audio.bands.size)
            frame.push(frame.latest, frame.latest, 1f)
        }
        quiet = 0f
        frame.decay = OrbitReactiveCore.reactiveFollow(frame.decay, 1f, wallDelta, .16f)
        if (audio.positionUs == positionUs) return
        frame.latest.copyInto(previous)
        audio.bands.copyInto(frame.latest)
        audio.spectrum.copyInto(frame.latest, audio.bands.size)
        val elapsed = ((audio.positionUs - positionUs) / 1e6f).coerceIn(0f, .35f) * speed.coerceIn(0f, 2f)
        positionUs = audio.positionUs
        val interval = OrbitReactiveCore.reactiveRowSeconds
        // One cycle crosses two mesh lengths. Only progressing audio drives
        // travel, so duplicate presentation requests cannot speed up the flight.
        distance = (distance + elapsed / (2.0 * (OrbitReactiveCore.reactiveHistoryRows - 1) * interval)) % 2.0
        frame.travel = distance.toFloat()
        var next = interval - time
        while (next <= elapsed) {
            frame.push(previous, frame.latest, (next / elapsed).coerceIn(0f, 1f))
            next += interval
        }
        time = (time + elapsed) % interval
        frame.fraction = time / interval
        if (speed == 0f) frame.updateNewest()
    }

    fun reset() = clear()

    private fun clear() {
        frame.clear()
        previous.fill(0f)
        epoch = -1
        positionUs = -1L
        time = 0f
        quiet = 0f
    }
}

/** Reusable projected positions and mesh UVs for both the GPU and the Canvas fallback. */
internal class ReactiveTerrainMesh(val columns: Int, val rows: Int) {
    // Canvas consumes the projected positions. GLES keeps the indexed world
    // positions static, with a camera uniform and just y/light streamed per vertex.
    val points = FloatArray(columns * rows * 6)
    val response = FloatArray(columns * rows * 2)
    val world = FloatArray(columns)
    var offset = 0f
        private set
    var sway = 0f
        private set
    private val steps = rows - 1
    private val shape = FloatArray(2 * steps * columns * 4)
    private val bin = IntArray(columns)
    private val binMix = FloatArray(columns)
    private val features = FloatArray(6 + OrbitReactiveCore.reactiveSpectrumSize)
    private val live = FloatArray(features.size)

    init {
        // Concentrate samples in the flight corridor without narrowing the far horizon.
        for (column in 0 until columns) {
            val u = column.toFloat() / (columns - 1) * 2f - 1f
            world[column] = u * (.92f + (OrbitReactiveCore.reactiveWorldHalfWidth - .92f) * u * u)
            val frequency = (.5f + atan(world[column] * 4f) / PI.toFloat()) * (OrbitReactiveCore.reactiveSpectrumSize - 1)
            bin[column] = frequency.toInt()
            binMix[column] = frequency - bin[column]
        }
        // Cache both lengths of periodic world relief. Each moving crest keeps
        // its shape and sample coordinate as the projection accelerates past us.
        for (row in 0 until 2 * steps) {
            val angle = PI.toFloat() * row / steps
            for (column in 0 until columns) {
                val wx = world[column]
                val i = (row * columns + column) * 4
                val broad = .5f + .5f * sin(wx * 5.6f + 2f * angle)
                val shoulder = .5f + .5f * sin(wx * 8.4f - 3f * angle + .8f)
                shape[i] = broad
                shape[i + 1] = shoulder
                shape[i + 2] = .5f + .5f * cos(wx * 13.8f + 5f * angle)
                shape[i + 3] = .67f + 2.14f * broad * shoulder
            }
        }
    }

    fun update(frame: ReactiveTerrainFrame) {
        val travel = frame.travel * steps
        val first = travel.toInt()
        offset = (travel - first) / steps
        sway = .055f * sin(PI.toFloat() * frame.travel)
        frame.features(0f, live)
        val last = OrbitReactiveCore.reactiveSpectrumSize - 1
        for (row in 0 until rows) {
            val depth = if (row == steps) 1f else maxOf(0f, row.toFloat() / steps - offset)
            // Keep the front strip beyond the bottom even at .54 maximum lift.
            // Depth and w remain in clip range as a row crosses the eye.
            val scale = 1f / (.44f + depth * (1.8f + 5.76f * depth))
            val floor = OrbitReactiveCore.reactiveHorizon + OrbitReactiveCore.reactiveNearHeight * scale
            val far = ((1f - depth) * 4f).coerceIn(0f, 1f)
            val falloff = far * far * (3f - 2f * far)
            val amplitude = (.30f + .70f * minOf(1f, scale)) * falloff
            val base = ((first + row) % (2 * steps)) * columns * 4
            // Immediate response plus the same musical crest rolling in from
            // middle distance. Resolve the history once per projected row.
            frame.features(maxOf(0f, 1f - 2f * depth) * (OrbitReactiveCore.reactiveHistoryRows - 1), features)
            for (k in features.indices) features[k] = .52f * live[k] + .48f * features[k]
            val sub = features[0]
            val bass = features[1]
            val lowMid = features[2]
            val mid = features[3]
            val upper = features[4]
            val high = features[5]
            for (column in 0 until columns) {
                val index = row * columns + column
                val i = index * 6
                val j = base + column * 4
                val left = bin[column]
                val a = features[6 + left]
                val b = features[6 + minOf(last, left + 1)]
                val local = a + (b - a) * binMix[column]
                val displacement = OrbitReactiveCore.reactiveDisplacement(sub, bass, lowMid, mid, upper, high,
                    local, shape[j], shape[j + 1], shape[j + 2])
                val lift = (displacement * shape[j + 3]).coerceAtMost(.54f)
                val y = floor - lift * amplitude
                val light = (lift * 2f + upper * .18f + high * .14f).coerceIn(0f, 1f) * falloff
                points[i] = .5f + (world[column] - sway) * scale
                points[i + 1] = y
                points[i + 2] = depth
                points[i + 3] = column.toFloat()
                points[i + 4] = row.toFloat()
                points[i + 5] = light
                response[index * 2] = y
                response[index * 2 + 1] = light
            }
        }
    }
}

/** New mode only: no changes to the existing slow-frame protection for Xbox/Scope/Lines. */
internal class ReactiveTerrainQuality(private val maximum: Int) {
    private var step = maximum
    private var observed = 0f
    private var frames = 0
    private var lateFrames = 0
    private var overload = 0
    private var headroom = 0f
    private var cooldown = 0f
    private var lastTarget = 0f
    private var lastPreference = VisualQuality.AUTO
    var lastChangeReason = "Initial automatic tier"
        private set

    fun update(preference: VisualQuality, seconds: Float, target: Float, throttled: Boolean): Int {
        if (preference != VisualQuality.AUTO) {
            reset()
            if (preference != lastPreference) lastChangeReason = "Manual ${preference.label}"
            lastPreference = preference
            return (preference.ordinal - 1).coerceIn(0, 2)
        }
        if (lastPreference != VisualQuality.AUTO) {
            lastPreference = VisualQuality.AUTO
            reset()
            lastChangeReason = "Automatic tier restored"
        }
        if (throttled || !seconds.isFinite() || seconds <= 0f || !target.isFinite() || target <= 0f) {
            reset()
            return step
        }
        if (lastTarget != target) {
            reset()
            lastTarget = target
        }
        val elapsed = seconds.coerceAtMost(.5f)
        observed += elapsed
        frames++
        cooldown = (cooldown - elapsed).coerceAtLeast(0f)
        // Permit refresh quantization and a small measurement margin, not a complete lost vsync.
        if (seconds > target + maxOf(.0012f, target * .045f)) lateFrames++
        if (observed >= 2f) {
            val proportion = lateFrames.toFloat() / frames
            val mean = observed / frames
            overload = if (proportion > .12f || mean > target * 1.14f) (overload + 1).coerceAtMost(2) else 0
            headroom = if (proportion <= .025f && mean <= target * 1.035f) (headroom + observed).coerceAtMost(16f) else 0f
            if (overload >= 2 && step > 0 && cooldown == 0f) {
                step--
                lastChangeReason = "Sustained over-budget intervals (${lateFrames}/${frames} late, mean ${mean * 1000f} ms)"
                overload = 0
                headroom = 0f
                cooldown = 4f
            } else if (headroom >= 16f && step < maximum && cooldown == 0f) {
                step++
                lastChangeReason = "Sustained presentation headroom (${headroom.toInt()} s, mean ${mean * 1000f} ms)"
                overload = 0
                headroom = 0f
                cooldown = 4f
            }
            observed = 0f
            frames = 0
            lateFrames = 0
        }
        return step
    }

    private fun reset() {
        observed = 0f
        frames = 0
        lateFrames = 0
        overload = 0
        headroom = 0f
    }
}
