package com.example.orbittv

import android.content.res.AssetManager
import android.opengl.GLES20.*
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** GLES binding for the website's WebGL 1 program and its two feedback textures. */
internal class WebsiteXboxRenderer(assets: AssetManager) {
    private val textures = IntArray(3)
    private val targets = IntArray(2)
    private val quad = IntArray(1)
    private val audio = ByteBuffer.allocateDirect(WebsiteXboxMath.xboxWaveSize)
    private val program = glCreateProgram()
    private val uniforms: IntArray
    private val position: Int
    private var bufferedWidth = 0
    private var bufferedHeight = 0
    private var index = 0

    init {
        val vertex = compile(assets, "vert", GL_VERTEX_SHADER)
        val fragment = try { compile(assets, "frag", GL_FRAGMENT_SHADER) }
            catch (error: Exception) { glDeleteShader(vertex); throw error }
        glAttachShader(program, vertex)
        glAttachShader(program, fragment)
        glLinkProgram(program)
        glDeleteShader(vertex)
        glDeleteShader(fragment)
        val status = IntArray(1)
        glGetProgramiv(program, GL_LINK_STATUS, status, 0)
        if (status[0] != GL_TRUE) {
            val reason = glGetProgramInfoLog(program)
            glDeleteProgram(program)
            error(reason)
        }
        val names = arrayOf("time", "bass", "level", "beat", "waveLevel", "hue", "dt", "brightness", "copyOnly", "resolution")
        uniforms = IntArray(names.size) { glGetUniformLocation(program, names[it]) }
        glUseProgram(program)
        glUniform1i(glGetUniformLocation(program, "history"), 0)
        glUniform1i(glGetUniformLocation(program, "audio"), 1)
        glDisable(GL_DEPTH_TEST)
        glClearColor(0f, 0f, 0f, 0f)
        val vertices = floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, -1f, 1f, 1f, -1f, 1f, 1f)
        val data = ByteBuffer.allocateDirect(vertices.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        data.put(vertices).position(0)
        glGenBuffers(1, quad, 0)
        glBindBuffer(GL_ARRAY_BUFFER, quad[0])
        glBufferData(GL_ARRAY_BUFFER, vertices.size * 4, data, GL_STATIC_DRAW)
        position = glGetAttribLocation(program, "position")
        glEnableVertexAttribArray(position)
        glVertexAttribPointer(position, 2, GL_FLOAT, false, 0, 0)
        glGenTextures(textures.size, textures, 0)
        for (texture in textures) {
            glBindTexture(GL_TEXTURE_2D, texture)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
        }
        glTexImage2D(GL_TEXTURE_2D, 0, GL_LUMINANCE, audio.capacity(), 1, 0, GL_LUMINANCE, GL_UNSIGNED_BYTE, null)
        glGenFramebuffers(targets.size, targets, 0)
    }

    private fun compile(assets: AssetManager, extension: String, type: Int): Int {
        val source = assets.open("visuals/xbox.$extension").bufferedReader().use { it.readText() }
        val shader = glCreateShader(type)
        glShaderSource(shader, source)
        glCompileShader(shader)
        val status = IntArray(1)
        glGetShaderiv(shader, GL_COMPILE_STATUS, status, 0)
        if (status[0] == GL_TRUE) return shader
        val reason = glGetShaderInfoLog(shader)
        glDeleteShader(shader)
        error(reason)
    }

    fun draw(frame: WebsiteXboxFrame, width: Int, height: Int, surfaceWidth: Int = width, surfaceHeight: Int = height,
             present: Boolean = true): Int {
        glUseProgram(program)
        glBindBuffer(GL_ARRAY_BUFFER, quad[0])
        glEnableVertexAttribArray(position)
        glVertexAttribPointer(position, 2, GL_FLOAT, false, 0, 0)
        glDisable(GL_DEPTH_TEST)
        glActiveTexture(GL_TEXTURE0)
        if (width != bufferedWidth || height != bufferedHeight) {
            for (target in targets.indices) {
                glBindTexture(GL_TEXTURE_2D, textures[target])
                glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, null)
                glBindFramebuffer(GL_FRAMEBUFFER, targets[target])
                glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, textures[target], 0)
                check(glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE) { "Xbox feedback framebuffer is unavailable" }
                glClear(GL_COLOR_BUFFER_BIT)
            }
            glUniform2f(uniforms[9], width.toFloat(), height.toFloat())
            bufferedWidth = width
            bufferedHeight = height
            index = 0
        }
        glViewport(0, 0, width, height)
        glUniform1f(uniforms[0], frame.time)
        glUniform1f(uniforms[1], frame.bass)
        glUniform1f(uniforms[2], frame.level)
        glUniform1f(uniforms[3], frame.beat)
        glUniform1f(uniforms[4], frame.waveLevel)
        glUniform1f(uniforms[5], frame.hue)
        glUniform1f(uniforms[6], frame.dt)
        glUniform1f(uniforms[7], frame.brightness)
        glActiveTexture(GL_TEXTURE1)
        glBindTexture(GL_TEXTURE_2D, textures[2])
        audio.clear()
        audio.put(frame.wave).position(0)
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, audio.capacity(), 1, GL_LUMINANCE, GL_UNSIGNED_BYTE, audio)

        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, textures[index])
        glUniform1f(uniforms[8], 0f)
        index = 1 - index
        glBindFramebuffer(GL_FRAMEBUFFER, targets[index])
        glDrawArrays(GL_TRIANGLES, 0, 6)
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glBindTexture(GL_TEXTURE_2D, textures[index])
        if (present) {
            glViewport(0, 0, surfaceWidth, surfaceHeight)
            glUniform1f(uniforms[8], 1f)
            glDrawArrays(GL_TRIANGLES, 0, 6)
        }
        glDisableVertexAttribArray(position)
        return textures[index]
    }

    fun dispose() {
        glDeleteProgram(program)
        glDeleteBuffers(1, quad, 0)
        glDeleteTextures(textures.size, textures, 0)
        glDeleteFramebuffers(targets.size, targets, 0)
    }
}
