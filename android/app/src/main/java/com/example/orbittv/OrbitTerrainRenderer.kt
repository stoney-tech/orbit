package com.example.orbittv

import android.opengl.GLES20.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/** The existing Xbox feedback texture is composited with one perspective mesh on its GL thread. */
internal class OrbitTerrainRenderer {
    private val plasmaProgram = program(quadVertex, plasmaFragment)
    private val quadBuffer = IntArray(1)
    private val buffers = IntArray(4)
    private val derivatives: Boolean
    private val meshProgram: Int
    private val plasmaPosition = glGetAttribLocation(plasmaProgram, "position")
    private val plasmaTexture = glGetUniformLocation(plasmaProgram, "plasma")
    private val plasmaPalette = glGetUniformLocation(plasmaProgram, "paletteKind")
    private val plasmaHue = glGetUniformLocation(plasmaProgram, "hue")
    private val plasmaMotion = glGetUniformLocation(plasmaProgram, "motion")
    private val plasmaEnergy = glGetUniformLocation(plasmaProgram, "audio")
    private val plasmaBrightness = glGetUniformLocation(plasmaProgram, "brightness")
    private val terrainPosition: Int
    private val terrainGrid: Int
    private val terrainResponse: Int
    private val terrainHue: Int
    private val terrainPalette: Int
    private val terrainBrightness: Int
    private val terrainCamera: Int
    private val terrainWire: Int
    private var mesh: ReactiveTerrainMesh? = null
    private var vertices: FloatBuffer? = null
    private var triangleCount = 0
    private var lineCount = 0
    private var meshTier = -1

    init {
        val supportsDerivatives = glGetString(GL_EXTENSIONS)?.split(' ')?.contains("GL_OES_standard_derivatives") == true
        val preferred = if (supportsDerivatives) runCatching { program(terrainVertex, wireFragment) }.getOrNull() else null
        derivatives = preferred != null
        meshProgram = preferred ?: program(terrainVertex, basicFragment)
        terrainPosition = glGetAttribLocation(meshProgram, "projected")
        terrainGrid = glGetAttribLocation(meshProgram, "grid")
        terrainResponse = glGetAttribLocation(meshProgram, "response")
        terrainHue = glGetUniformLocation(meshProgram, "hue")
        terrainPalette = glGetUniformLocation(meshProgram, "paletteKind")
        terrainBrightness = glGetUniformLocation(meshProgram, "brightness")
        terrainCamera = glGetUniformLocation(meshProgram, "camera")
        terrainWire = glGetUniformLocation(meshProgram, "wire")
        glGenBuffers(1, quadBuffer, 0)
        // The plasma only occupies uv.y >= .47. Evaluate horizontal ribbon profiles at
        // fixed strip vertices, then interpolate across each narrow strip on the GPU.
        val quad = floats(plasmaVertices * 2)
        for (segment in 0..plasmaSegments) {
            val x = segment.toFloat() / plasmaSegments * 2f - 1f
            quad.put(x).put(-.06f)
            quad.put(x).put(1f)
        }
        quad.position(0)
        glBindBuffer(GL_ARRAY_BUFFER, quadBuffer[0])
        glBufferData(GL_ARRAY_BUFFER, plasmaVertices * 2 * Float.SIZE_BYTES, quad, GL_STATIC_DRAW)
        glGenBuffers(buffers.size, buffers, 0)
        android.util.Log.i("OrbitTerrain", "GLES wireframe: " + if (derivatives) "derivative coverage" else "indexed line fallback")
    }

    fun draw(texture: Int, width: Int, height: Int, frame: WebsiteXboxFrame, tier: Int) {
        if (tier != meshTier) rebuild(tier)
        val terrain = mesh ?: return
        val data = vertices ?: return
        terrain.update(frame.terrain)
        data.clear()
        data.put(terrain.response).position(0)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
        glBufferSubData(GL_ARRAY_BUFFER, 0, terrain.response.size * Float.SIZE_BYTES, data)

        // Render the deep ambient base and upper plasma as a single soft-masked textured quad.
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glViewport(0, 0, width, height)
        glDepthMask(true)
        glClearColor(.003f, .004f, .010f, 1f)
        glClear(GL_COLOR_BUFFER_BIT or GL_DEPTH_BUFFER_BIT)
        glDisable(GL_DEPTH_TEST)
        glDisable(GL_BLEND)
        glUseProgram(plasmaProgram)
        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, texture)
        glUniform1i(plasmaTexture, 0)
        glUniform1f(plasmaPalette, frame.terrainPalette.ordinal.toFloat())
        glUniform1f(plasmaHue, frame.hue)
        glUniform1f(plasmaMotion, frame.time % 3072f)
        glUniform3f(plasmaEnergy, frame.bass, frame.level, frame.terrain.feature(0f, 5))
        glUniform1f(plasmaBrightness, frame.brightness)
        glBindBuffer(GL_ARRAY_BUFFER, quadBuffer[0])
        glEnableVertexAttribArray(plasmaPosition)
        glVertexAttribPointer(plasmaPosition, 2, GL_FLOAT, false, 0, 0)
        glDrawArrays(GL_TRIANGLE_STRIP, 0, plasmaVertices)
        glDisableVertexAttribArray(plasmaPosition)

        // Perspective-correct grid coordinates on a solid depth-tested surface keep rear lines hidden by a crest.
        glEnable(GL_DEPTH_TEST)
        glDepthFunc(GL_LEQUAL)
        glUseProgram(meshProgram)
        glUniform1f(terrainHue, frame.hue)
        glUniform1f(terrainPalette, frame.terrainPalette.ordinal.toFloat())
        glUniform1f(terrainBrightness, frame.terrain.brightness)
        glUniform2f(terrainCamera, terrain.offset, terrain.sway)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[0])
        glEnableVertexAttribArray(terrainPosition)
        glVertexAttribPointer(terrainPosition, 2, GL_FLOAT, false, 16, 0)
        if (terrainGrid >= 0) {
            glEnableVertexAttribArray(terrainGrid)
            glVertexAttribPointer(terrainGrid, 2, GL_FLOAT, false, 16, 8)
        }
        glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
        if (terrainResponse >= 0) {
            glEnableVertexAttribArray(terrainResponse)
            glVertexAttribPointer(terrainResponse, 2, GL_FLOAT, false, 8, 0)
        }
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, buffers[2])
        if (!derivatives) glUniform1f(terrainWire, 0f)
        glDrawElements(GL_TRIANGLES, triangleCount, GL_UNSIGNED_SHORT, 0)
        if (!derivatives) {
            glDepthMask(false)
            glUniform1f(terrainWire, 1f)
            glLineWidth(1f)
            glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, buffers[3])
            glDrawElements(GL_LINES, lineCount, GL_UNSIGNED_SHORT, 0)
            glDepthMask(true)
        }
        glDisableVertexAttribArray(terrainPosition)
        if (terrainGrid >= 0) glDisableVertexAttribArray(terrainGrid)
        if (terrainResponse >= 0) glDisableVertexAttribArray(terrainResponse)
        glDisable(GL_DEPTH_TEST)
    }

    private fun rebuild(tier: Int) {
        val columns = when (tier) {
            0 -> OrbitReactiveCore.reactiveLowColumns
            1 -> OrbitReactiveCore.reactiveBalancedColumns
            else -> OrbitReactiveCore.reactiveHighColumns
        }
        val rows = when (tier) {
            0 -> OrbitReactiveCore.reactiveLowRows
            1 -> OrbitReactiveCore.reactiveBalancedRows
            else -> OrbitReactiveCore.reactiveHighRows
        }
        val terrain = ReactiveTerrainMesh(columns, rows)
        mesh = terrain
        vertices = floats(terrain.response.size)
        val staticVertices = floats(columns * rows * 4)
        for (row in 0 until rows) for (column in 0 until columns) {
            staticVertices.put(terrain.world[column]).put(row.toFloat() / (rows - 1))
                .put(column.toFloat()).put(row * if (rows <= 56) 2f else 1f)
        }
        staticVertices.position(0)
        glBindBuffer(GL_ARRAY_BUFFER, buffers[0])
        glBufferData(GL_ARRAY_BUFFER, staticVertices.capacity() * Float.SIZE_BYTES, staticVertices, GL_STATIC_DRAW)
        val triangles = ByteBuffer.allocateDirect((rows - 1) * (columns - 1) * 12).order(ByteOrder.nativeOrder()).asShortBuffer()
        val lines = if (!derivatives) ByteBuffer.allocateDirect((rows * (columns - 1) + (rows - 1) * columns) * 4)
            .order(ByteOrder.nativeOrder()).asShortBuffer() else null
        for (row in 0 until rows) for (column in 0 until columns) {
            val index = row * columns + column
            if (row < rows - 1 && column < columns - 1) {
                triangles.put(index.toShort()).put((index + 1).toShort()).put((index + columns).toShort())
                    .put((index + 1).toShort()).put((index + columns + 1).toShort()).put((index + columns).toShort())
            }
            if (column < columns - 1) lines?.put(index.toShort())?.put((index + 1).toShort())
            if (row < rows - 1) lines?.put(index.toShort())?.put((index + columns).toShort())
        }
        triangleCount = triangles.position()
        triangles.position(0)
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, buffers[2])
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, triangleCount * Short.SIZE_BYTES, triangles, GL_STATIC_DRAW)
        if (lines != null) {
            lineCount = lines.position()
            lines.position(0)
            glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, buffers[3])
            glBufferData(GL_ELEMENT_ARRAY_BUFFER, lineCount * Short.SIZE_BYTES, lines, GL_STATIC_DRAW)
        }
        glBindBuffer(GL_ARRAY_BUFFER, buffers[1])
        glBufferData(GL_ARRAY_BUFFER, terrain.response.size * Float.SIZE_BYTES, null, GL_DYNAMIC_DRAW)
        meshTier = tier
    }

    fun dispose() {
        glDeleteProgram(meshProgram)
        glDeleteProgram(plasmaProgram)
        glDeleteBuffers(quadBuffer.size, quadBuffer, 0)
        glDeleteBuffers(buffers.size, buffers, 0)
    }

    private fun floats(size: Int) = ByteBuffer.allocateDirect(size * Float.SIZE_BYTES).order(ByteOrder.nativeOrder()).asFloatBuffer()

    private fun program(vertex: String, fragment: String): Int {
        val vertexShader = compile(GL_VERTEX_SHADER, vertex)
        val fragmentShader = try { compile(GL_FRAGMENT_SHADER, fragment) }
            catch (failure: Exception) { glDeleteShader(vertexShader); throw failure }
        val program = glCreateProgram()
        glAttachShader(program, vertexShader)
        glAttachShader(program, fragmentShader)
        glLinkProgram(program)
        glDeleteShader(vertexShader)
        glDeleteShader(fragmentShader)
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
        private const val plasmaSegments = 64
        private const val plasmaVertices = (plasmaSegments + 1) * 2
        private const val quadVertex = """
            attribute vec2 position;
            varying mediump vec2 uv;
            varying mediump vec3 centers,widths,ribbon0,ribbon1,ribbon2,retainedTint;
            uniform float paletteKind,hue,motion;
            uniform mediump vec3 audio;
            vec3 hsv(float h){return mix(vec3(1.),clamp(abs(fract(vec3(h)+vec3(0.,.666667,.333333))*6.-3.)-1.,0.,1.),.90);}
            vec3 spectral(float x){
                if(paletteKind>.5&&paletteKind<1.5)return hsv(hue+x*.24);
                if(paletteKind>2.5)return mix(vec3(.27,.42,1.),vec3(1.,.30,.10),x);
                return mix(vec3(.035,.73,1.),vec3(.98,.045,.69),x);
            }
            vec3 profile(float x,float l){
                float phase=motion*(.22+l*.038)+l*2.07;
                float central=.73+.090*sin(x*7.2-phase)+.031*sin(x*14.+phase*.75+l)+audio.x*.048*cos(x*4.8+l);
                float width=max(.006,.015+.020*audio.y+.006*sin(x*9.+phase));
                return vec3(central,width,.5+.5*sin(x*5.3+phase+l));
            }
            void main(){
                uv=position*.5+.5;
                vec3 a=profile(uv.x,0.),b=profile(uv.x,1.),c=profile(uv.x,2.);
                centers=vec3(a.x,b.x,c.x);
                widths=vec3(a.y,b.y,c.y);
                ribbon0=spectral(a.z); ribbon1=spectral(b.z); ribbon2=spectral(c.z);
                retainedTint=spectral(smoothstep(.12,.86,uv.x));
                gl_Position=vec4(position,0.,1.);
            }
        """
        private const val plasmaFragment = """
            precision mediump float;
            varying mediump vec2 uv;
            varying mediump vec3 centers,widths,ribbon0,ribbon1,ribbon2,retainedTint;
            uniform sampler2D plasma;
            uniform float brightness;
            uniform mediump vec3 audio;
            float ribbon(float center,float width){
                float d=uv.y-center;
                float body=1.-smoothstep(0.,1.8,abs(d)/max(width,.006));
                body*=body;
                float core=clamp(1.-abs(d+width*.26)*42.,0.,1.);
                core=core*core*core;
                float seam=max(0.,1.-abs(d-width*.62)*139.);
                return body*(.065+.16*audio.y)+core*(.38+.39*audio.x+.17*audio.z)+seam*seam*(.075+.15*audio.z);
            }
            void main() {
                vec3 base=vec3(.003,.004,.010);
                vec2 sampleUV=vec2(uv.x,(uv.y-.445)/.555);
                float veil=smoothstep(.47,.64,uv.y)*(1.-smoothstep(.925,1.04,uv.y));
                vec3 c=texture2D(plasma,clamp(sampleUV,0.,1.)).rgb;
                float energy=max(dot(c,vec3(.27,.54,.19))-.010,0.);
                vec3 retained=retainedTint*(energy*.82+sqrt(energy)*.18)*2.12*veil;
                vec3 ribbons=ribbon0*ribbon(centers.x,widths.x)+ribbon1*ribbon(centers.y,widths.y)+ribbon2*ribbon(centers.z,widths.z);
                vec3 light=(retained+ribbons*veil)*brightness;
                gl_FragColor=vec4(base+light/(1.+light*.45),1.);
            }
        """
        private const val terrainVertex = """
            attribute vec2 projected;
            uniform vec2 camera;
            attribute vec2 grid;
            attribute vec2 response;
            varying mediump vec2 lattice;
            varying mediump float fade,energy;
            varying mediump vec3 terrainColor;
            uniform float hue,paletteKind;
            vec3 hsv(float h,float s,float v){
                return v*mix(vec3(1.),clamp(abs(fract(vec3(h)+vec3(0.,.666667,.333333))*6.-3.)-1.,0.,1.),s);
            }
            void main(){
                lattice=grid;
                float depth=projected.y>=1.?1.:max(0.,projected.y-camera.x);
                float w=.44+depth*(1.8+5.76*depth);
                float x=.5+(projected.x-camera.y)/w;
                energy=response.y;
                fade=pow(max(0.,1.-depth),1.35)*(1.-smoothstep(.88,1.,depth));
                float side=smoothstep(.12,.88,x);
                terrainColor=mix(mix(vec3(.015,.78,1.),vec3(.36,.14,1.),min(1.,side*2.)),vec3(1.,.06,.76),max(0.,side*2.-1.));
                if(paletteKind>.5&&paletteKind<1.5)terrainColor=hsv(hue+side*.24,.90,1.);
                if(paletteKind>2.5)terrainColor=mix(vec3(.15,.45,1.),vec3(1.,.38,.12),side);
                gl_Position=vec4((x*2.-1.)*w,(1.-response.x*2.)*w,depth*.98*w,w);
            }
        """
        private const val palette = """
            varying mediump vec2 lattice;
            varying mediump float fade,energy;
            varying mediump vec3 terrainColor;
            uniform float brightness;
            vec3 shade(float coverage,float intersection){
                vec3 base=vec3(.003,.004,.009)+terrainColor*(.005+.029*energy)*fade;
                float glow=coverage*(.07+1.28*fade)*(.85+.56*energy)*brightness;
                vec3 core=terrainColor*(glow+intersection*fade*(.15+.49*energy)*brightness);
                core+=vec3(.76,.87,1.)*intersection*fade*energy*.25*brightness;
                return base+core/(1.+core*.44);
            }
        """
        private const val wireFragment = """#extension GL_OES_standard_derivatives : enable
            precision mediump float;
            $palette
            void main(){
                vec2 pixel=max(fwidth(lattice),vec2(.001));
                vec2 distance=abs(fract(lattice+.5)-.5)/pixel;
                vec2 line=(1.-smoothstep(vec2(.17),vec2(.92),distance))+.10*(1.-smoothstep(vec2(.35),vec2(1.6),distance));
                line*=1.-smoothstep(vec2(.52),vec2(1.4),pixel);
                gl_FragColor=vec4(shade(max(line.x,line.y),min(line.x,line.y)),1.);
            }
        """
        private const val basicFragment = """
            precision mediump float;
            $palette
            uniform float wire;
            void main(){gl_FragColor=vec4(shade(wire,0.),1.);}
        """
    }
}
