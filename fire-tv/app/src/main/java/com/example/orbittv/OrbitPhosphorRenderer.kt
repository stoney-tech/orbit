package com.example.orbittv

import android.opengl.GLES20.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sqrt

internal enum class PhosphorMode(val label: String) {
    WAVEFORM("Waveform (left/mono)"),
    XY("X-Y stereo")
}

/** Actual PCM coordinates, with a common visual gain and an aspect-correct stereo projection. */
internal class PhosphorGeometry {
    val points = FloatArray(WebsiteXboxMath.xboxFftSize * 2)
    var count = 0
        private set

    fun project(frame: PhosphorFrame, width: Int, height: Int, mode: PhosphorMode, suggestedGain: Float) {
        count = 0
        if (!frame.available || width <= 0 || height <= 0) return
        val gain = min(suggestedGain.coerceIn(0f, 3.4f), 1f / maxOf(.001f, frame.peak))
        val extent = min(width, height) * .86f * gain
        for (i in frame.left.indices) {
            val x: Float
            val y: Float
            if (mode == PhosphorMode.XY) {
                // X=left, Y=right on the SAME PCM frame, not two delayed or synthesized signals.
                x = frame.left[i] * extent / width
                y = frame.right[i] * extent / height
            } else {
                x = -.92f + 1.84f * i / frame.left.lastIndex
                y = frame.left[i] * gain * .78f
            }
            if (count > 0 && x == points[(count - 1) * 2] && y == points[(count - 1) * 2 + 1]) continue
            points[count * 2] = x
            points[count * 2 + 1] = y
            count++
        }
        if (mode == PhosphorMode.XY && count == 1 && frame.peak == 0f) count = 0
    }

    /** Build a continuous ribbon with bounded joins. Pixel-space normals keep its width isotropic. */
    fun ribbon(width: Int, height: Int, target: FloatBuffer): Int {
        target.clear()
        if (count == 1) {
            target.put(points[0]).put(points[1]).put(0f).put(0f).put(0f)
            target.flip()
            return 1
        }
        var priorX = 0f
        var priorY = 0f
        for (i in 0 until count) {
            val x = points[i * 2]
            val y = points[i * 2 + 1]
            var nextX = priorX
            var nextY = priorY
            if (i < count - 1) {
                val dx = (points[i * 2 + 2] - x) * width
                val dy = (points[i * 2 + 3] - y) * height
                val length = hypot(dx, dy).coerceAtLeast(.000001f)
                nextX = -dy / length
                nextY = dx / length
                if (i == 0) { priorX = nextX; priorY = nextY }
            }
            var nx = priorX + nextX
            var ny = priorY + nextY
            val length = hypot(nx, ny)
            if (length < .01f) {
                nx = nextX
                ny = nextY
            } else {
                nx /= length
                ny /= length
                val miter = 1f / (nx * nextX + ny * nextY).coerceAtLeast(.62f)
                nx *= miter
                ny *= miter
            }
            target.put(x).put(y).put(-nx).put(-ny).put(-1f)
            target.put(x).put(y).put(nx).put(ny).put(1f)
            priorX = nextX
            priorY = nextY
        }
        target.flip()
        return count * 2
    }

    companion object {
        const val vertexFloats = 5
        fun gain(peak: Float): Float {
            val space = 1f - peak.coerceIn(0f, 1f)
            return 1f + space * space * 2.4f
        }

        fun budgetPixels(tier: Int): Int = when (tier) {
            0 -> 160_000
            1 -> 320_000
            else -> 640_000
        }

        const val trailLifetime = .34f
        fun trailRetention(elapsed: Float) = exp(-elapsed.coerceIn(0f, .5f) / .075f)
    }
}

/** GPU beam and short phosphor persistence. The history stores coverage, while the live core
 * keeps the full scene resolution. All positions come from decoded PCM. */
internal class OrbitPhosphorRenderer {
    private val quadProgram = program(quadVertex, quadFragment)
    private val beamProgram = try { program(beamVertex, beamFragment) }
        catch (failure: Exception) { glDeleteProgram(quadProgram); throw failure }
    private val quadPosition = glGetAttribLocation(quadProgram, "position")
    private val quadHistory = glGetUniformLocation(quadProgram, "history")
    private val quadDecay = glGetUniformLocation(quadProgram, "decay")
    private val quadPresent = glGetUniformLocation(quadProgram, "present")
    private val quadColor = glGetUniformLocation(quadProgram, "tint")
    private val beamPosition = glGetAttribLocation(beamProgram, "position")
    private val beamNormal = glGetAttribLocation(beamProgram, "normal")
    private val beamSide = glGetAttribLocation(beamProgram, "side")
    private val beamPixel = glGetUniformLocation(beamProgram, "pixel")
    private val beamRadius = glGetUniformLocation(beamProgram, "radius")
    private val beamColor = glGetUniformLocation(beamProgram, "tint")
    private val beamStrength = glGetUniformLocation(beamProgram, "strength")
    private val beamDisplay = glGetUniformLocation(beamProgram, "displaySpace")
    private val beamPoint = glGetUniformLocation(beamProgram, "pointMode")
    private val textures = IntArray(2)
    private val targets = IntArray(2)
    private val buffers = IntArray(2)
    private val geometry = PhosphorGeometry()
    private val vertices = floats(WebsiteXboxMath.xboxFftSize * 2 * PhosphorGeometry.vertexFloats)
    private val maxTextureSize: Int
    private var trailWidth = 0
    private var trailHeight = 0
    private var outputWidth = 0
    private var outputHeight = 0
    private var outputTier = -1
    private var history = 0
    private var trailLife = 0f
    private var vertexCount = 0
    private var mode: PhosphorMode? = null
    private var epoch = -1L
    private var positionUs = Long.MIN_VALUE
    private var gain = 1f
    private var renderedRms = 0f
    private var renderedPeak = 0f
    private var lastColor = 0
    private var hasColor = false
    private var red = 0f
    private var green = 0f
    private var blue = 0f

    init {
        val limit = IntArray(1)
        glGetIntegerv(GL_MAX_TEXTURE_SIZE, limit, 0)
        maxTextureSize = limit[0].coerceAtLeast(1)
        glGenBuffers(buffers.size, buffers, 0)
        val quad = floats(12).put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, -1f, 1f, 1f, -1f, 1f, 1f))
        quad.position(0)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[0])
        glBufferData(GL_ARRAY_BUFFER, 12 * Float.SIZE_BYTES, quad, GL_STATIC_DRAW)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
        glBufferData(GL_ARRAY_BUFFER, vertices.capacity() * Float.SIZE_BYTES, null, GL_DYNAMIC_DRAW)
        glGenTextures(textures.size, textures, 0)
        glGenFramebuffers(targets.size, targets, 0)
        glActiveTexture(GL_TEXTURE0)
        for (texture in textures) {
            glBindTexture(GL_TEXTURE_2D, texture)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
        }
    }

    fun draw(frame: PhosphorFrame, width: Int, height: Int, mode: PhosphorMode, intensity: Float,
             color: Int, elapsed: Float, tier: Int, frozen: Boolean) {
        if (width <= 0 || height <= 0) return
        glDisable(GL_DEPTH_TEST)
        glDisable(GL_STENCIL_TEST)
        glDisable(GL_CULL_FACE)
        glDisable(GL_SCISSOR_TEST)
        glColorMask(true, true, true, true)
        val resized = ensureSize(width, height, tier)
        val mediaJump = !frozen && frame.available && positionUs != Long.MIN_VALUE &&
            (frame.positionUs < positionUs || frame.positionUs - positionUs > 350_000L)
        val discontinuity = resized || this.mode != mode || (frame.epoch >= 0 && epoch != frame.epoch) ||
            mediaJump || elapsed > .5f
        if (discontinuity) {
            resetTrail()
            positionUs = Long.MIN_VALUE
            vertexCount = 0
            gain = PhosphorGeometry.gain(frame.peak)
        }
        this.mode = mode
        if (frame.epoch >= 0) epoch = frame.epoch
        val dt = elapsed.coerceIn(0f, .5f)
        palette(color)
        val level = intensity.coerceIn(0f, 2f)
        val fresh = frame.available && level > 0f && frame.positionUs != positionUs &&
            (!frozen || positionUs == Long.MIN_VALUE)
        if (fresh) {
            val targetGain = PhosphorGeometry.gain(frame.peak)
            gain += (targetGain - gain) * (1f - exp(-dt / .16f))
            // Conventional waveform geometry still has a real zero-valued centerline, but
            // settled digital silence emits no photons or fresh history in either display mode.
            vertexCount = 0
            if (frame.peak > 0f) {
                geometry.project(frame, width, height, mode, gain)
                vertexCount = geometry.ribbon(width, height, vertices)
            }
            if (vertexCount > 0) {
                glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
                glBufferSubData(GL_ARRAY_BUFFER, 0, vertices.remaining() * Float.SIZE_BYTES, vertices)
            }
            renderedRms = frame.rms
            renderedPeak = frame.peak
            positionUs = frame.positionUs
        } else if (!frame.available || level == 0f || frame.peak == 0f) {
            vertexCount = 0
            if (!frame.available || level == 0f || frozen) positionUs = Long.MIN_VALUE
        }

        // Fade scalar coverage in a bounded lower-resolution target. The current core is drawn
        // separately, so changing the halo budget cannot reduce the live trace's sharpness.
        val emitted = fresh && vertexCount > 0
        if (level == 0f || (frozen && (!frame.available || frame.peak == 0f))) {
            if (trailLife > 0f) resetTrail()
        } else {
            if (!frozen) trailLife = (trailLife - dt).coerceAtLeast(0f)
            val retained = trailLife > 0f
            if (emitted || (!frozen && retained)) {
                val next = 1 - history
                glBindFramebuffer(GL_FRAMEBUFFER, targets[next])
                glViewport(0, 0, trailWidth, trailHeight)
                if (retained) quad(textures[history], if (frozen) 1f else PhosphorGeometry.trailRetention(dt), false)
                else clear(false)
                if (emitted) {
                    val scale = min(trailWidth.toFloat() / width, trailHeight.toFloat() / height)
                    val radius = ((3.25f + tier.coerceIn(0, 2) * .4f) * scale).coerceAtLeast(1.1f)
                    beam(trailWidth, trailHeight, radius, strength(level) * .265f, false)
                    trailLife = PhosphorGeometry.trailLifetime
                }
                history = next
            }
        }

        // The live beam is drawn directly at the scene resolution, independent of the feedback
        // texture's budget. Only the fading halo/history is filtered when upsampled.
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glViewport(0, 0, width, height)
        if (trailLife > 0f) quad(textures[history], 1f, true) else clear(true)
        if (frame.available && vertexCount > 0 && level > 0f) {
            beam(width, height, 2.35f, strength(level), true)
        }
        glDisable(GL_BLEND)
    }

    private fun strength(level: Float): Float {
        val energy = if (renderedPeak < .0001f) .18f else .42f + sqrt(renderedRms.coerceIn(0f, 1f)) * .86f
        return (energy * level).coerceIn(0f, .98f)
    }

    private fun palette(color: Int) {
        if (hasColor && color == lastColor) return
        lastColor = color
        hasColor = true
        val chosen = if ((color and 0x00ffffff) == 0) 0x0049ffc3 else color
        red = ((chosen ushr 16) and 255) / 255f
        green = ((chosen ushr 8) and 255) / 255f
        blue = (chosen and 255) / 255f
    }

    private fun ensureSize(width: Int, height: Int, tier: Int): Boolean {
        if (width == outputWidth && height == outputHeight && tier == outputTier) return false
        outputWidth = width
        outputHeight = height
        outputTier = tier
        val scale = minOf(1.0, sqrt(PhosphorGeometry.budgetPixels(tier).toDouble() / (width.toDouble() * height)),
            maxTextureSize.toDouble() / width, maxTextureSize.toDouble() / height)
        val w = (width * scale).toInt().coerceAtLeast(1)
        val h = (height * scale).toInt().coerceAtLeast(1)
        if (trailWidth != w || trailHeight != h) {
            glActiveTexture(GL_TEXTURE0)
            for (i in textures.indices) {
                glBindTexture(GL_TEXTURE_2D, textures[i])
                glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, null)
                glBindFramebuffer(GL_FRAMEBUFFER, targets[i])
                glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, textures[i], 0)
                check(glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE) { "Phosphor feedback target unavailable" }
            }
            trailWidth = w
            trailHeight = h
            android.util.Log.i("OrbitPhosphor", "GLES beam ${width}x$height, feedback ${w}x$h, tier $tier")
        }
        return true
    }

    private fun resetTrail() {
        // Once empty, neither target is sampled. Clear only the next target if a real
        // new PCM beam arrives, rather than spending two offscreen clears during silence.
        history = 0
        trailLife = 0f
    }

    private fun clear(present: Boolean) {
        glDisable(GL_BLEND)
        glClearColor(0f, 0f, 0f, if (present) 1f else 0f)
        glClear(GL_COLOR_BUFFER_BIT)
    }

    private fun quad(texture: Int, decay: Float, present: Boolean) {
        glDisable(GL_BLEND)
        glUseProgram(quadProgram)
        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, texture)
        glUniform1i(quadHistory, 0)
        glUniform1f(quadDecay, decay)
        glUniform1f(quadPresent, if (present) 1f else 0f)
        glUniform3f(quadColor, red, green, blue)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[0])
        glEnableVertexAttribArray(quadPosition)
        glVertexAttribPointer(quadPosition, 2, GL_FLOAT, false, 0, 0)
        glDrawArrays(GL_TRIANGLES, 0, 6)
        glDisableVertexAttribArray(quadPosition)
    }

    private fun beam(width: Int, height: Int, radius: Float, strength: Float, displaySpace: Boolean) {
        glUseProgram(beamProgram)
        glEnable(GL_BLEND)
        glBlendEquation(GL_FUNC_ADD)
        glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)
        glUniform2f(beamPixel, 2f / width, 2f / height)
        glUniform1f(beamRadius, radius)
        glUniform3f(beamColor, red, green, blue)
        glUniform1f(beamStrength, strength)
        glUniform1f(beamDisplay, if (displaySpace) 1f else 0f)
        glUniform1f(beamPoint, if (vertexCount == 1) 1f else 0f)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
        val stride = PhosphorGeometry.vertexFloats * Float.SIZE_BYTES
        glEnableVertexAttribArray(beamPosition)
        glEnableVertexAttribArray(beamNormal)
        glEnableVertexAttribArray(beamSide)
        glVertexAttribPointer(beamPosition, 2, GL_FLOAT, false, stride, 0)
        glVertexAttribPointer(beamNormal, 2, GL_FLOAT, false, stride, 2 * Float.SIZE_BYTES)
        glVertexAttribPointer(beamSide, 1, GL_FLOAT, false, stride, 4 * Float.SIZE_BYTES)
        glDrawArrays(if (vertexCount == 1) GL_POINTS else GL_TRIANGLE_STRIP, 0, vertexCount)
        glDisableVertexAttribArray(beamPosition)
        glDisableVertexAttribArray(beamNormal)
        glDisableVertexAttribArray(beamSide)
    }

    fun dispose() {
        glDeleteProgram(quadProgram)
        glDeleteProgram(beamProgram)
        glDeleteTextures(textures.size, textures, 0)
        glDeleteFramebuffers(targets.size, targets, 0)
        glDeleteBuffers(buffers.size, buffers, 0)
    }

    private fun floats(size: Int) = ByteBuffer.allocateDirect(size * Float.SIZE_BYTES).order(ByteOrder.nativeOrder()).asFloatBuffer()

    private fun program(vertex: String, fragment: String): Int {
        val v = compile(GL_VERTEX_SHADER, vertex)
        val f = try { compile(GL_FRAGMENT_SHADER, fragment) }
            catch (failure: Exception) { glDeleteShader(v); throw failure }
        val program = glCreateProgram()
        glAttachShader(program, v)
        glAttachShader(program, f)
        glLinkProgram(program)
        glDeleteShader(v)
        glDeleteShader(f)
        val status = IntArray(1)
        glGetProgramiv(program, GL_LINK_STATUS, status, 0)
        if (status[0] != GL_TRUE) {
            val reason = glGetProgramInfoLog(program)
            glDeleteProgram(program)
            error(reason)
        }
        return program
    }

    private fun compile(type: Int, source: String): Int {
        val shader = glCreateShader(type)
        glShaderSource(shader, source)
        glCompileShader(shader)
        val status = IntArray(1)
        glGetShaderiv(shader, GL_COMPILE_STATUS, status, 0)
        if (status[0] != GL_TRUE) {
            val reason = glGetShaderInfoLog(shader)
            glDeleteShader(shader)
            error(reason)
        }
        return shader
    }

    companion object {
        private const val quadVertex = """
            attribute vec2 position;
            varying mediump vec2 uv;
            void main(){ uv=position*.5+.5; gl_Position=vec4(position,0.,1.); }
        """
        private const val quadFragment = """
            precision mediump float;
            varying mediump vec2 uv;
            uniform sampler2D history;
            uniform float decay,present;
            uniform vec3 tint;
            void main(){
                float energy=texture2D(history,uv).a;
                if(present>.5) gl_FragColor=vec4(tint*energy,1.);
                else {
                    // RGBA8 rounding must not leave persistent dim pixels during decay.
                    float floorLoss=.009 * (1.-decay);
                    gl_FragColor=vec4(0.,0.,0.,max(energy*decay-floorLoss,0.));
                }
            }
        """
        private const val beamVertex = """
            attribute vec2 position,normal;
            attribute float side;
            varying mediump float across;
            uniform vec2 pixel;
            uniform mediump float radius;
            void main(){
                across=side;
                gl_PointSize=radius*2.;
                gl_Position=vec4(position+normal*radius*pixel,0.,1.);
            }
        """
        private const val beamFragment = """
            precision mediump float;
            varying mediump float across;
            uniform vec3 tint;
            uniform mediump float radius;
            uniform float strength,displaySpace,pointMode;
            void main(){
                float d=(pointMode>.5 ? length(gl_PointCoord-.5)*2. : abs(across))*radius;
                float core=1.-smoothstep(.30,.92,d);
                float halo=1.-smoothstep(.45,radius,d);
                float beam=min(1.,.96*core+.15*halo*halo)*strength;
                vec3 color=mix(tint,vec3(1.),core*.16);
                if(displaySpace>.5) gl_FragColor=vec4(color*beam,beam);
                else gl_FragColor=vec4(0.,0.,0.,beam);
            }
        """
    }
}
