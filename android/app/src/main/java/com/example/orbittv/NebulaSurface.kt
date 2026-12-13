package com.example.orbittv

import android.content.Context
import android.content.res.AssetManager
import android.opengl.GLES20.*
import android.opengl.GLSurfaceView
import android.os.SystemClock
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Reuses one textured quad and a resolution-limited color target. Animation comes from OrbitMotionView. */
internal class NebulaSurface(context: Context, compact: Boolean, private val onFailure: (NebulaSurface) -> Unit) :
    GLSurfaceView(context) {
    private val pending = NebulaFrame()
    private val current = NebulaFrame()
    private var pendingQuality = VisualQuality.AUTO
    private val adaptive = VisualizerFrameQuality(if (compact) 1 else 2)
    @Volatile var renderedFrames = 0
        private set
    @Volatile var frameObserver: ((Long) -> Unit)? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8, 8, 8, 0, 0, 0)
        // An Activity background/resume keeps the shaders compiled. Removing the view releases its EGL context.
        preserveEGLContextOnPause = true
        setRenderer(object : Renderer {
            private var displayWidth = 0
            private var displayHeight = 0
            private var previous = 0L
            private var graphics: NebulaRenderer? = null

            override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
                previous = 0L
                graphics = null
                try { graphics = NebulaRenderer(context.assets) }
                catch (error: Exception) { fail(error) }
            }

            override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
                displayWidth = width
                displayHeight = height
                previous = 0L
            }

            override fun onDrawFrame(gl: GL10?) {
                val renderer = graphics ?: return
                if (displayWidth == 0 || displayHeight == 0) return
                val quality = synchronized(pending) { current.copyFrom(pending); pendingQuality }
                val now = SystemClock.elapsedRealtimeNanos()
                val elapsed = if (previous != 0L && now - previous < 250_000_000L) (now - previous) * 1e-9f else 0f
                previous = now
                val step = adaptive.update(MusicVisual.NEBULA, quality, if (current.moving) elapsed else 0f)
                val area = displayWidth.toFloat() * displayHeight
                val limit = pixelBudgets[step]
                val scale = minOf(scales[step], sqrt(limit / area))
                val width = (displayWidth * scale).roundToInt().coerceAtLeast(1)
                val height = (displayHeight * scale).roundToInt().coerceAtLeast(1)
                try {
                    renderer.draw(current, width, height, displayWidth, displayHeight, detailBudgets[step])
                    renderedFrames++
                    frameObserver?.invoke(SystemClock.elapsedRealtimeNanos())
                } catch (error: Exception) { fail(error) }
            }

            private fun fail(error: Exception) {
                graphics?.dispose()
                graphics = null
                Log.w("OrbitNebula", "Nebula graphics are unavailable", error)
                post { onFailure(this@NebulaSurface) }
            }
        })
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    fun render(frame: NebulaFrame, quality: VisualQuality) {
        synchronized(pending) {
            pending.copyFrom(frame)
            pendingQuality = quality
        }
        requestRender()
    }

    private companion object {
        val pixelBudgets = floatArrayOf(220_000f, 460_000f, 950_000f, 1_750_000f)
        val scales = floatArrayOf(.54f, .77f, .94f, 1f)
        val detailBudgets = floatArrayOf(.29f, .64f, .86f, 1f)
    }
}

private class NebulaRenderer(assets: AssetManager) {
    private val scene = program(assets.open("visuals/nebula.frag").bufferedReader().use { it.readText() })
    private val copy = program(copySource)
    private val scenePosition = glGetAttribLocation(scene, "position")
    private val copyPosition = glGetAttribLocation(copy, "position")
    private val uniforms = arrayOf("resolution", "accent", "lowBands", "upperBands", "rhythm", "atmospheric",
        "pitches", "pitchStrength", "camera", "material", "preset", "time", "seed", "detail")
        .map { glGetUniformLocation(scene, it) }.toIntArray()
    private val buffer = IntArray(1)
    private val texture = IntArray(1)
    private val fbo = IntArray(1)
    private var targetWidth = 0
    private var targetHeight = 0

    init {
        val vertices = floatArrayOf(-1f,-1f, 1f,-1f, -1f,1f, 1f,1f)
        val data = ByteBuffer.allocateDirect(vertices.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        data.put(vertices).position(0)
        glGenBuffers(1, buffer, 0)
        glBindBuffer(GL_ARRAY_BUFFER, buffer[0])
        glBufferData(GL_ARRAY_BUFFER, vertices.size * 4, data, GL_STATIC_DRAW)
        glGenTextures(1, texture, 0)
        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, texture[0])
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
        glGenFramebuffers(1, fbo, 0)
        glDisable(GL_BLEND)
        glDisable(GL_DEPTH_TEST)
        glUseProgram(copy)
        glUniform1i(glGetUniformLocation(copy, "image"), 0)
    }

    fun draw(frame: NebulaFrame, width: Int, height: Int, displayWidth: Int, displayHeight: Int, detail: Float) {
        val downscale = width != displayWidth || height != displayHeight
        if (downscale) {
            prepareTarget(width, height)
            glBindFramebuffer(GL_FRAMEBUFFER, fbo[0])
        } else glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glViewport(0, 0, width, height)
        glUseProgram(scene)
        glUniform2f(uniforms[0], width.toFloat(), height.toFloat())
        glUniform3fv(uniforms[1], 1, frame.accent, 0)
        glUniform4fv(uniforms[2], 1, frame.lowBands, 0)
        glUniform4fv(uniforms[3], 1, frame.upperBands, 0)
        glUniform4fv(uniforms[4], 1, frame.rhythm, 0)
        glUniform4fv(uniforms[5], 1, frame.atmospheric, 0)
        glUniform3fv(uniforms[6], 1, frame.pitches, 0)
        glUniform3fv(uniforms[7], 1, frame.pitchStrength, 0)
        glUniform4fv(uniforms[8], 1, frame.camera, 0)
        glUniform4fv(uniforms[9], 1, frame.material, 0)
        glUniform4fv(uniforms[10], 1, frame.preset, 0)
        glUniform1f(uniforms[11], frame.time)
        glUniform1f(uniforms[12], frame.seed)
        glUniform1f(uniforms[13], frame.complexity * detail)
        quad(scenePosition)
        if (downscale) {
            glBindFramebuffer(GL_FRAMEBUFFER, 0)
            glViewport(0, 0, displayWidth, displayHeight)
            glUseProgram(copy)
            glBindTexture(GL_TEXTURE_2D, texture[0])
            quad(copyPosition)
        }
    }

    private fun prepareTarget(width: Int, height: Int) {
        if (width == targetWidth && height == targetHeight) return
        glBindTexture(GL_TEXTURE_2D, texture[0])
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, null)
        glBindFramebuffer(GL_FRAMEBUFFER, fbo[0])
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture[0], 0)
        check(glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE) { "Nebula color target failed" }
        targetWidth = width
        targetHeight = height
    }

    private fun quad(position: Int) {
        glEnableVertexAttribArray(position)
        glVertexAttribPointer(position, 2, GL_FLOAT, false, 0, 0)
        glDrawArrays(GL_TRIANGLE_STRIP, 0, 4)
        glDisableVertexAttribArray(position)
    }

    fun dispose() {
        glDeleteProgram(scene)
        glDeleteProgram(copy)
        glDeleteBuffers(1, buffer, 0)
        glDeleteTextures(1, texture, 0)
        glDeleteFramebuffers(1, fbo, 0)
    }

    private fun program(fragment: String): Int {
        val vertex = shader(GL_VERTEX_SHADER, vertexSource)
        val pixel = try { shader(GL_FRAGMENT_SHADER, fragment) }
            catch (failure: Exception) { glDeleteShader(vertex); throw failure }
        val program = glCreateProgram()
        glAttachShader(program, vertex)
        glAttachShader(program, pixel)
        glLinkProgram(program)
        glDeleteShader(vertex)
        glDeleteShader(pixel)
        val status = IntArray(1)
        glGetProgramiv(program, GL_LINK_STATUS, status, 0)
        if (status[0] == GL_TRUE) return program
        val reason = glGetProgramInfoLog(program)
        glDeleteProgram(program)
        error(reason)
    }

    private fun shader(type: Int, source: String): Int {
        val id = glCreateShader(type)
        glShaderSource(id, source)
        glCompileShader(id)
        val status = IntArray(1)
        glGetShaderiv(id, GL_COMPILE_STATUS, status, 0)
        if (status[0] == GL_TRUE) return id
        val reason = glGetShaderInfoLog(id)
        glDeleteShader(id)
        error(reason)
    }

    private companion object {
        const val vertexSource = "attribute vec2 position; varying vec2 uv; void main() { uv=position*.5+.5; gl_Position=vec4(position,0,1); }"
        const val copySource = "precision mediump float; varying vec2 uv; uniform sampler2D image; void main(){gl_FragColor=texture2D(image,uv);}"
    }
}
