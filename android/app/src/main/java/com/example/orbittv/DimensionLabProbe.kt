package com.example.orbittv

import android.content.Context
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import java.io.File

/**
 * Private H100 diagnostic switches. Only an explicitly prepared debug lab profile
 * can opt in. No network, extra PCM, GPU waits, or visible UI changes in normal use.
 */
internal class DimensionLabProbe private constructor(private val mode: Mode) {
    enum class Mode(val fileValue: String) {
        OFF("off"), PROFILE("profile"), SOLID("solid"), HALF("half"),
        SINGLE_TUNNEL("single"), TRANSITION("transition"), NO_GLOW("no-glow"),
        REDUCED_GEOMETRY("reduced-geometry")
    }

    val enabled get() = mode != Mode.OFF
    val solid get() = mode == Mode.SOLID
    val normalShader get() = mode == Mode.OFF || mode == Mode.PROFILE
    private var previousStarted = 0L
    private var windowStarted = 0L
    private var start = 0L
    private var cpuStarted = 0L
    private var submitted = 0
    private var intervals = 0
    private val cpu = LongArray(240)
    private val wall = LongArray(240)
    private val cadence = LongArray(240)

    fun bufferSize(original: TerrainSurfaceBudget.BufferSize): TerrainSurfaceBudget.BufferSize =
        if (mode == Mode.HALF) TerrainSurfaceBudget.BufferSize(
            (original.width / 2).coerceAtLeast(1), (original.height / 2).coerceAtLeast(1)) else original

    /** One factor changes for each diagnostic case on the shared scene shader. */
    fun transformShader(source: String): String = when (mode) {
        Mode.SINGLE_TUNNEL -> source
            .replace("uniform float uFrom;", "const float uFrom = 0.0;")
            .replace("uniform float uTo;", "const float uTo = 0.0;")
            .replace("uniform float uBlend;", "const float uBlend = 1.0;")
        Mode.NO_GLOW -> source.replace("halo *= halo * (3. - 2. * halo);", "halo = 0.0;")
        Mode.REDUCED_GEOMETRY -> source.replace(
            "float layers = uQuality < .5 ? 4. : (uQuality < 1.5 ? 6. : 8.);",
            "float layers = uQuality < .5 ? 2. : (uQuality < 1.5 ? 3. : 4.);")
        else -> source
    }

    fun prepare(frame: DimensionFrame) {
        if (mode == Mode.TRANSITION && frame.mode == MusicVisual.PRISM) {
            // Keep the real advancing camera/audio. Hold only the portal split
            // so the transition's rendering cost can be sampled reproducibly.
            frame.from = 0
            frame.to = 1
            frame.blend = .5f
        }
    }

    fun backend(extensions: String?) {
        if (enabled) Log.i(TAG, "case=${mode.fileValue} timerQueryAdvertised=" +
            (extensions?.contains("GL_EXT_disjoint_timer_query") == true) +
            " metrics=CPU-thread,submit-wall,GL-callback-cadence; GPU timer not directly sampled")
    }

    fun begin() {
        if (!enabled) return
        start = SystemClock.elapsedRealtimeNanos()
        cpuStarted = Debug.threadCpuTimeNanos()
        if (windowStarted == 0L) windowStarted = start
        if (previousStarted > 0L && intervals < cadence.size) {
            cadence[intervals++] = start - previousStarted
        }
        previousStarted = start
    }

    fun end(frame: DimensionFrame, width: Int, height: Int, tier: Int) {
        if (!enabled || submitted >= wall.size) return
        val now = SystemClock.elapsedRealtimeNanos()
        wall[submitted] = now - start
        cpu[submitted] = (Debug.threadCpuTimeNanos() - cpuStarted).coerceAtLeast(0L)
        submitted++
        if (now - windowStarted < 3_000_000_000L && submitted < wall.size) return
        fun stats(values: LongArray, count: Int): String {
            if (count == 0) return "unavailable"
            val ordered = values.copyOf(count).apply { sort() }
            fun ms(fraction: Double) = ordered[
                (kotlin.math.ceil(count * fraction).toInt() - 1).coerceIn(0, count - 1)
            ] / 1_000_000.0
            return "${ms(.50)}/${ms(.95)}/${ms(.99)}/${ms(1.0)}"
        }
        val age = if (frame.audioCaptureNanos > 0L)
            ((System.nanoTime() - frame.audioCaptureNanos).coerceAtLeast(0L) / 1_000_000.0).toString()
            else "unavailable"
        Log.i(TAG, "case=${mode.fileValue} scene=${frame.mode.name} from=${frame.from} to=${frame.to} " +
            "blend=${frame.blend} phase=${frame.time} travel=${frame.travel} seed=${frame.seed} " +
            "buffer=${width}x${height} tier=$tier samples=$submitted " +
            "audioPositionUs=${frame.audioPositionUs} sampleToSubmitEndMs=$age " +
            "submitWallMs(p50/p95/p99/max)=${stats(wall, submitted)} " +
            "cpuThreadMs=${stats(cpu, submitted)} callbackIntervalMs=${stats(cadence, intervals)}")
        submitted = 0
        intervals = 0
        windowStarted = now
    }

    companion object {
        private const val TAG = "OrbitH100Probe"
        fun read(context: Context, ambient: Boolean): DimensionLabProbe {
            if (!BuildConfig.DEBUG || !context.packageName.endsWith(".h100dimension") || ambient) {
                return DimensionLabProbe(Mode.OFF)
            }
            val choice = runCatching { File(context.filesDir, "dimension-probe.txt").readText().trim() }
                .getOrDefault("")
            return DimensionLabProbe(Mode.entries.firstOrNull { it.fileValue == choice } ?: Mode.OFF)
        }
    }
}
