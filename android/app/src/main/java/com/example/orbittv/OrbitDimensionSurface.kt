package com.example.orbittv

import android.content.Context
import android.graphics.Color
import android.opengl.EGL14
import android.opengl.GLES20.*
import android.opengl.GLSurfaceView
import android.os.SystemClock
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10

/** Native scene surface. One render thread consumes latest timestamps and owns all GLES resources. */
internal class OrbitDimensionSurface(
    context: Context, val scene: MusicVisual, private val compact: Boolean,
    private val ambient: Boolean, private val onFailure: (OrbitDimensionSurface) -> Unit
) : GLSurfaceView(context) {
    private val probe = DimensionLabProbe.read(context, ambient)
    private val pending = DimensionFrame()
    private val current = DimensionFrame()
    private var preference = VisualQuality.AUTO
    private val adaptive = ReactiveTerrainQuality(if (ambient || compact) 0 else 2)
    @Volatile private var tier = if (ambient || compact) 0 else 1
    private var buffer: TerrainSurfaceBudget.BufferSize? = null
    @Volatile private var release: (() -> Unit)? = null
    @Volatile private var cancelPreparation: (() -> Unit)? = null
    private val resize = Runnable { resizeBuffer(width, height) }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        isFocusable = false
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8, 8, 8, 8, 0, 0)
        setPreserveEGLContextOnPause(false)
        setRenderer(object : Renderer {
            private var width = 0
            private var height = 0
            private var previous = 0L
            private var oversized = 0
            private var shader: DimensionShader? = null
            private var phosphor: OrbitPhosphorRenderer? = null
            private var failed = false

            private fun dispose() {
                shader?.dispose(); phosphor?.dispose()
                shader = null; phosphor = null; release = null; cancelPreparation = null
            }

            private fun fail(error: Exception) {
                if (failed) return
                failed = true
                dispose()
                Log.w("OrbitDimension", "${scene.label} graphics unavailable", error)
                post { onFailure(this@OrbitDimensionSurface) }
            }

            override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
                previous = 0L; failed = false; shader?.abandon(); shader = null; phosphor = null; cancelPreparation = null
                try {
                    val samples = IntArray(1)
                    glGetIntegerv(GL_SAMPLE_BUFFERS, samples, 0)
                    check(samples[0] == 0) { "Dimension requires a non-multisampled backing surface" }
                    if (scene == MusicVisual.PHOSPHOR) phosphor = OrbitPhosphorRenderer()
                    else shader = DimensionShader(context, scene, probe) { requestRender() }
                    probe.backend(glGetString(GL_EXTENSIONS))
                    val ownedShader = shader
                    val ownedPhosphor = phosphor
                    cancelPreparation = { ownedShader?.cancelWarmup() }
                    release = { if (shader === ownedShader && phosphor === ownedPhosphor) dispose() }
                    Log.i("OrbitDimension", "${scene.label} GLES backend: " + glGetString(GL_RENDERER))
                } catch (error: Exception) { fail(error) }
            }

            override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
                this.width = width; this.height = height; previous = 0L; oversized = 0
                Log.i("OrbitDimension", "${scene.label} actual buffer ${width}x$height")
            }

            override fun onDrawFrame(gl: GL10?) {
                if (failed || width <= 0 || height <= 0) return
                if (width.toLong() * height > TerrainSurfaceBudget.maxPixels) {
                    if (++oversized == 8) fail(IllegalStateException("Dimension buffer exceeded its resource budget"))
                    return
                }
                val quality = synchronized(pending) { current.copyFrom(pending); preference }
                probe.prepare(current)
                probe.begin()
                val now = SystemClock.elapsedRealtimeNanos()
                val delta = if (previous > 0L) ((now - previous) / 1e9f).coerceAtMost(.6f) else current.elapsed
                previous = now
                val next = adaptive.update(quality, delta, current.targetSeconds, current.throttled || current.frozen)
                if (tier != next) {
                    tier = next
                    Log.i("OrbitDimension", "Auto tier=$next reason=${adaptive.lastChangeReason} scene=${scene.label}")
                    post(resize)
                }
                try {
                    val trace = phosphor
                    if (trace != null) {
                        val color = when (current.palette) {
                            DimensionPalette.ORIGINAL -> 0xff49ffc3.toInt()
                            DimensionPalette.THEME -> current.accent
                            DimensionPalette.SPECTRUM -> 0xff55e7ff.toInt()
                            DimensionPalette.WARM -> 0xffffce6f.toInt()
                        }
                        trace.draw(current.stereo, width, height, current.phosphorMode,
                            current.intensity * current.exposure, color, delta, tier, current.frozen)
                    } else if (probe.solid) {
                        glBindFramebuffer(GL_FRAMEBUFFER, 0)
                        glViewport(0, 0, width, height)
                        glClearColor(.04f, .08f, .12f, 1f)
                        glClear(GL_COLOR_BUFFER_BIT)
                    } else shader?.draw(current, width, height, tier)
                    probe.end(current, width, height, tier)
                } catch (error: Exception) { fail(error) }
            }
        })
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    fun prime(motion: DimensionMotion, options: MusicVisualOptions, seed: Float) {
        synchronized(pending) {
            motion.prime(pending, scene, options, seed)
            preference = options.quality
            if (preference != VisualQuality.AUTO) tier = (preference.ordinal - 1).coerceIn(0, 2)
        }
    }

    fun render(frame: DimensionFrame, quality: VisualQuality) {
        val chosen = if (ambient && quality == VisualQuality.AUTO) VisualQuality.LOW else quality
        synchronized(pending) { pending.copyFrom(frame); preference = chosen }
        if (chosen != VisualQuality.AUTO) {
            val next = (chosen.ordinal - 1).coerceIn(0, 2)
            if (tier != next) { tier = next; resizeBuffer(width, height) }
        }
        requestRender()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        resizeBuffer(w, h)
        super.onSizeChanged(w, h, oldw, oldh)
    }

    private fun resizeBuffer(w: Int, h: Int) {
        if (w <= 0 || h <= 0) return
        val size = probe.bufferSize(TerrainSurfaceBudget.windowSize(w, h, tier))
        if (size == buffer) return
        buffer = size
        holder.setFixedSize(size.width, size.height)
        Log.i("OrbitDimension", "${scene.label} requested buffer ${size.width}x${size.height} for ${w}x${h} tier=$tier")
    }

    private fun disposeBeforeContextLoss() {
        // Stop accepting shader jobs even if the native window is already invalid.
        cancelPreparation?.invoke()
        val dispose = release ?: return
        if (!holder.surface.isValid) return
        val done = CountDownLatch(1)
        queueEvent {
            try { if (EGL14.eglGetCurrentContext() != EGL14.EGL_NO_CONTEXT) dispose() }
            finally { done.countDown() }
        }
        try { done.await(16L, TimeUnit.MILLISECONDS) }
        catch (_: InterruptedException) { Thread.currentThread().interrupt() }
    }

    override fun onPause() {
        disposeBeforeContextLoss()
        super.onPause()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(resize)
        disposeBeforeContextLoss()
        super.onDetachedFromWindow()
    }
}

/** One EGL-owned cache of steady and transition programs. Planned Journey shaders
 * are linked on a single shared context, never on the active presentation thread. */
private class DimensionShader(
    context: Context, private val scene: MusicVisual, private val probe: DimensionLabProbe,
    private val programsReady: () -> Unit
) {
    private val vertexSource = "attribute vec2 position; void main(){gl_Position=vec4(position,0.,1.);}"
    private val source = context.assets.open("visuals/dimension-scenes.glsl").bufferedReader().use { it.readText() }
        .let { if (probe.normalShader) finiteCoverage(it) else probe.transformShader(it) }
        .replace("uniform float uMode;", "const float uMode = ${if (scene == MusicVisual.OBSIDIAN) "0.0" else "1.0"};")
    private val vertexShader = compile(GL_VERTEX_SHADER, vertexSource)
    private val buffer = IntArray(1)
    private val steady = arrayOfNulls<SceneProgram>(5)
    private val steadyFailed = BooleanArray(5)
    private val pairs = LinkedHashMap<Int, SceneProgram>(3, .75f, true)
    private val pairFailed = BooleanArray(25)
    private var generic: SceneProgram? = null
    private var sculpture: SceneProgram? = null
    private var sculptureFailed = false
    private val warmup = if (scene == MusicVisual.PRISM && probe.normalShader) createWarmup() else null
    private val presentation = DimensionPresentation()

    private data class ProgramRequest(val from: Int, val to: Int) {
        val steady get() = from == to
        val key get() = from * 5 + to
        val prefix get() = if (steady) "#define DIMENSION_WORLD $to\n"
            else "#define DIMENSION_FROM $from\n#define DIMENSION_TO $to\n"
        val label get() = if (steady) "world $to" else "portal $from → $to"
    }

    init {
        glGenBuffers(1, buffer, 0)
        val data = ByteBuffer.allocateDirect(24).order(ByteOrder.nativeOrder()).asFloatBuffer()
        data.put(floatArrayOf(-1f, -1f, 3f, -1f, -1f, 3f)).position(0)
        glBindBuffer(GL_ARRAY_BUFFER, buffer[0])
        glBufferData(GL_ARRAY_BUFFER, 24, data, GL_STATIC_DRAW)
        glFlush()
    }

    fun draw(frame: DimensionFrame, width: Int, height: Int, tier: Int) {
        warmup?.takeReady()?.let { result ->
            if (result.contextReady) store(result.request, result.program)
        }
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glViewport(0, 0, width, height)
        glDisable(GL_DEPTH_TEST); glDisable(GL_BLEND); glDisable(GL_SCISSOR_TEST); glDisable(GL_STENCIL_TEST)
        val program = select(frame)
        program.draw(frame, width, height, tier, buffer[0])
        // The first complete frame for a world initiates preparation of its next
        // steady and paired shaders. No unused all-world shader is linked eagerly.
        if (frame.autoJourney && !frame.frozen && presentation.settled && warmup?.available == true) {
            val world = presentation.to
            val next = (world + 1) % 5
            if (steady[next] == null && !steadyFailed[next]) warmup.submit(ProgramRequest(next, next))
            else if (!pairs.containsKey(world * 5 + next) && !pairFailed[world * 5 + next]) {
                warmup.submit(ProgramRequest(world, next))
            }
        }
    }

    private fun select(frame: DimensionFrame): SceneProgram {
        if (!probe.normalShader) return genericProgram()
        if (scene == MusicVisual.OBSIDIAN) {
            if (sculpture == null && !sculptureFailed) {
                sculpture = specialized("#define DIMENSION_OBSIDIAN 1\n", "Obsidian")
                sculptureFailed = sculpture == null
            }
            return sculpture ?: genericProgram()
        }
        val wanted = frame.to.coerceIn(0, 4)
        if (!presentation.initialized) {
            presentation.initialize(wanted, frame.time)
            if (steady[wanted] == null && !steadyFailed[wanted]) compileNow(ProgramRequest(wanted, wanted))
        }
        val shouldSnap = frame.frozen || (frame.throttled && frame.from == frame.to && frame.blend >= .999f)
        // A deferred transition keeps its source scene moving while its target
        // and pair are linked. The latest desired world is applied after the
        // current visual transition, rather than jumping into a partly elapsed blend.
        if (presentation.settled || shouldSnap) {
            if (wanted != presentation.to) {
                ensure(ProgramRequest(wanted, wanted))
                if (!shouldSnap && (steady[wanted] != null || steadyFailed[wanted])) {
                    ensure(ProgramRequest(presentation.to, wanted))
                }
            }
        }
        val sourceWorld = presentation.to
        val targetReady = steady[wanted] != null || steadyFailed[wanted]
        val pairKey = sourceWorld * 5 + wanted
        val transitionReady = targetReady && (pairs.containsKey(pairKey) || pairFailed[pairKey])
        presentation.advance(wanted, frame.time, shouldSnap, targetReady, transitionReady, manual = !frame.autoJourney)
        frame.from = presentation.from
        frame.to = presentation.to
        frame.blend = presentation.blend
        return if (presentation.settled) steady[frame.to] ?: genericProgram()
        else pairs[frame.from * 5 + frame.to] ?: genericProgram()
    }

    private fun ensure(request: ProgramRequest) {
        if (request.steady) {
            if (steady[request.to] != null || steadyFailed[request.to]) return
        } else if (pairs.containsKey(request.key) || pairFailed[request.key]) return
        if (warmup?.available == true) {
            warmup.submit(request)
        } else {
            // A driver may lack a shareable pbuffer. Link only the requested
            // small specialization on that device; never an unused generic program.
            compileNow(request)
        }
    }

    private fun compileNow(request: ProgramRequest) = store(request, specialized(request.prefix, request.label))

    private fun store(request: ProgramRequest, program: SceneProgram?) {
        if (request.steady) {
            steady[request.to] = program
            steadyFailed[request.to] = program == null
            return
        }
        if (program == null) {
            pairFailed[request.key] = true
            return
        }
        if (pairs.size == 2) {
            val oldest = pairs.entries.iterator()
            oldest.next().value.dispose()
            oldest.remove()
        }
        pairs[request.key] = program
    }

    private fun genericProgram(): SceneProgram {
        generic?.let { return it }
        return link("", "generic fallback", vertexShader).also { generic = it }
    }

    private fun specialized(prefix: String, label: String): SceneProgram? =
        try { link(prefix, label, vertexShader) }
        catch (failure: Exception) {
            Log.w("OrbitDimension", "Specialized $label unavailable; using generic scene", failure)
            null
        }

    private fun link(prefix: String, label: String, vertex: Int): SceneProgram {
        val start = SystemClock.elapsedRealtimeNanos()
        val fragment = compile(GL_FRAGMENT_SHADER, prefix + source)
        val program = glCreateProgram()
        glAttachShader(program, vertex); glAttachShader(program, fragment); glLinkProgram(program)
        glDeleteShader(fragment)
        val status = IntArray(1)
        glGetProgramiv(program, GL_LINK_STATUS, status, 0)
        if (status[0] != GL_TRUE) {
            val reason = glGetProgramInfoLog(program)
            glDeleteProgram(program)
            error(reason)
        }
        Log.i("OrbitDimension", "Program $label linked in " +
            ((SystemClock.elapsedRealtimeNanos() - start) / 1_000_000L) + " ms")
        return SceneProgram(program)
    }

    /** The original packaged shader is also used verbatim by Linux. Its two
     * finite-support guards are specialized for native compilation only.
     * In the excluded pixels both the original line coverage and star gate
     * are exactly zero; no scene detail or internal resolution is reduced. */
    private fun finiteCoverage(glsl: String): String {
        val glow = """    float core = lineAA(d, width, pixel);
    float haloScale = max(width * 4.6, pixel * 1.9);
    float halo = 1. - clamp(abs(d) / max(haloScale, .0005), 0., 1.);"""
        val culledGlow = """    float dist = abs(d);
    float haloScale = max(width * 4.6, pixel * 1.9);
    float support = max(haloScale, .0005);
    if (dist >= support) return vec3(0.);
    float core = lineAA(d, width, pixel);
    float halo = 1. - clamp(dist / support, 0., 1.);"""
        val star = "    float n = hash21(i);\n    vec2 shift ="
        val culledStar = "    float n = hash21(i);\n    if (n < threshold) return 0.;\n    vec2 shift ="
        if (glsl.indexOf(glow) < 0 || glsl.indexOf(glow) != glsl.lastIndexOf(glow) ||
            glsl.indexOf(star) < 0 || glsl.indexOf(star) != glsl.lastIndexOf(star)) {
            Log.w("OrbitDimension", "Native finite-coverage expressions changed; using canonical source")
            return glsl
        }
        return glsl.replace(glow, culledGlow).replace(star, culledStar)
    }

    private fun createWarmup(): SharedWarmup? {
        val display = EGL14.eglGetCurrentDisplay()
        val parent = EGL14.eglGetCurrentContext()
        val id = IntArray(1)
        if (display == EGL14.EGL_NO_DISPLAY || parent == EGL14.EGL_NO_CONTEXT ||
            !EGL14.eglQueryContext(display, parent, EGL14.EGL_CONFIG_ID, id, 0)) return null
        val configs = arrayOfNulls<android.opengl.EGLConfig>(1)
        val count = IntArray(1)
        val selected = EGL14.eglChooseConfig(display, intArrayOf(EGL14.EGL_CONFIG_ID, id[0], EGL14.EGL_NONE),
            0, configs, 0, configs.size, count, 0)
        val config = configs[0]
        val surfaceTypes = IntArray(1)
        if (!selected || count[0] < 1 || config == null ||
            !EGL14.eglGetConfigAttrib(display, config, EGL14.EGL_SURFACE_TYPE, surfaceTypes, 0) ||
            surfaceTypes[0] and EGL14.EGL_PBUFFER_BIT == 0) {
            Log.w("OrbitDimension", "Shared shader warmup pbuffer unavailable")
            return null
        }
        return SharedWarmup(display, parent, config)
    }

    private data class WarmResult(val request: ProgramRequest, val program: SceneProgram?, val contextReady: Boolean)

    private inner class SharedWarmup(
        private val display: android.opengl.EGLDisplay, private val parent: android.opengl.EGLContext,
        private val config: android.opengl.EGLConfig
    ) {
        private val executor = java.util.concurrent.Executors.newSingleThreadExecutor { task ->
            Thread(task, "OrbitDimensionWarmup").apply { isDaemon = true; priority = Thread.MIN_PRIORITY }
        }
        private val lock = Any()
        private var closed = false
        private var disabled = false
        private var running = false
        private var ready: WarmResult? = null
        val available get() = synchronized(lock) { !closed && !disabled }

        fun submit(request: ProgramRequest) {
            synchronized(lock) {
                if (closed || disabled || running || ready != null) return
                running = true
                executor.execute { build(request) }
            }
        }

        private fun build(request: ProgramRequest) {
            synchronized(lock) {
                if (closed) {
                    running = false
                    return
                }
            }
            var context = EGL14.EGL_NO_CONTEXT
            var surface = EGL14.EGL_NO_SURFACE
            var current = false
            var program: SceneProgram? = null
            try {
                check(EGL14.eglBindAPI(EGL14.EGL_OPENGL_ES_API))
                context = EGL14.eglCreateContext(display, config, parent,
                    intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
                check(context != EGL14.EGL_NO_CONTEXT) { "Shared GLES context unavailable" }
                surface = EGL14.eglCreatePbufferSurface(display, config,
                    intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
                check(surface != EGL14.EGL_NO_SURFACE) { "Shader warmup pbuffer unavailable" }
                current = EGL14.eglMakeCurrent(display, surface, surface, context)
                check(current) { "Shared GLES context could not be made current" }
                val vertex = compile(GL_VERTEX_SHADER, vertexSource)
                try { program = link(request.prefix, "async ${request.label}", vertex) }
                finally { glDeleteShader(vertex) }
                glFlush()
            } catch (failure: Exception) {
                Log.w("OrbitDimension", "Background shader preparation failed for ${request.label}", failure)
            } finally {
                val notify = synchronized(lock) {
                    running = false
                    if (closed) {
                        if (current) program?.dispose()
                        false
                    } else {
                        if (!current) disabled = true
                        ready = WarmResult(request, program, current)
                        true
                    }
                }
                if (current) EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
                if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
                EGL14.eglReleaseThread()
                if (notify) programsReady()
            }
        }

        fun takeReady(): WarmResult? = synchronized(lock) { ready.also { ready = null } }

        fun cancel() {
            synchronized(lock) {
                closed = true
                executor.shutdown()
            }
        }

        fun close(deleteCompleted: Boolean) {
            cancel()
            val abandoned = synchronized(lock) { ready.also { ready = null } }
            if (deleteCompleted) abandoned?.program?.dispose()
        }
    }

    fun cancelWarmup() { warmup?.cancel() }

    fun abandon() { warmup?.close(deleteCompleted = false) }

    fun dispose() {
        warmup?.close(deleteCompleted = true)
        sculpture?.dispose()
        generic?.dispose()
        steady.forEach { it?.dispose() }
        pairs.values.forEach { it.dispose() }
        pairs.clear()
        glDeleteShader(vertexShader)
        glDeleteBuffers(1, buffer, 0)
    }

    private fun compile(type: Int, source: String): Int {
        val value = glCreateShader(type)
        glShaderSource(value, source); glCompileShader(value)
        val status = IntArray(1)
        glGetShaderiv(value, GL_COMPILE_STATUS, status, 0)
        if (status[0] != GL_TRUE) {
            val reason = glGetShaderInfoLog(value)
            glDeleteShader(value); error(reason)
        }
        return value
    }

    private class SceneProgram(private val program: Int) {
        private val vertex = glGetAttribLocation(program, "position")
        private val resolution = uniform("uResolution")
        private val time = uniform("uTime")
        private val travel = uniform("uTravel")
        private val from = uniform("uFrom")
        private val to = uniform("uTo")
        private val blend = uniform("uBlend")
        private val bass = uniform("uBass")
        private val mid = uniform("uMid")
        private val treble = uniform("uTreble")
        private val rms = uniform("uRms")
        private val onset = uniform("uOnset")
        private val intensity = uniform("uIntensity")
        private val seed = uniform("uSeed")
        private val quality = uniform("uQuality")
        private val palette = uniform("uPalette")
        private val exposure = uniform("uExposure")
        private val accent = uniform("uAccent")

        private fun uniform(name: String) = glGetUniformLocation(program, name)

        fun draw(frame: DimensionFrame, width: Int, height: Int, tier: Int, buffer: Int) {
            glUseProgram(program)
            glUniform2f(resolution, width.toFloat(), height.toFloat())
            glUniform1f(time, frame.time); glUniform1f(travel, frame.travel)
            glUniform1f(from, frame.from.toFloat()); glUniform1f(to, frame.to.toFloat())
            glUniform1f(blend, frame.blend); glUniform1f(bass, frame.bass)
            glUniform1f(mid, frame.mid); glUniform1f(treble, frame.treble); glUniform1f(rms, frame.rms)
            glUniform1f(onset, frame.onset); glUniform1f(intensity, frame.intensity); glUniform1f(seed, frame.seed)
            glUniform1f(quality, tier.toFloat()); glUniform1f(palette, frame.palette.ordinal.toFloat())
            glUniform1f(exposure, frame.exposure)
            glUniform3f(accent, Color.red(frame.accent) / 255f, Color.green(frame.accent) / 255f, Color.blue(frame.accent) / 255f)
            glBindBuffer(GL_ARRAY_BUFFER, buffer)
            glEnableVertexAttribArray(vertex)
            glVertexAttribPointer(vertex, 2, GL_FLOAT, false, 0, 0)
            glDrawArrays(GL_TRIANGLES, 0, 3)
            glDisableVertexAttribArray(vertex)
        }

        fun dispose() { glDeleteProgram(program) }
    }
}
