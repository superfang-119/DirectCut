/**
 * Zero-putImageData WebGL2 direct texture upload preview presenter.
 *
 * Uploads tightly-packed RGBA8 frame buffers straight into a persistent GPU texture via
 * `texSubImage2D(GL_RGBA, ...)` and draws a full-screen triangle using `gl_VertexID` (zero VBOs).
 * Gracefully handles `webglcontextlost`/`webglcontextrestored` and falls back seamlessly to
 * 2D Canvas `putImageData` when WebGL2 is unavailable (e.g. headless software environments).
 */

export type PreviewRenderBackend = 'webgl2' | '2d'

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = vec2(pos.x, 1.0 - pos.y);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`

const FRAG_SRC = `#version 300 es
precision mediump float;
uniform sampler2D uFrame;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = texture(uFrame, vUv);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type)
  if (!sh) return null
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC)
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  const prog = gl.createProgram()
  if (!prog) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

export class WebGL2PreviewPresenter {
  private canvas: HTMLCanvasElement | null = null
  private gl: WebGL2RenderingContext | null = null
  private ctx2d: CanvasRenderingContext2D | null = null
  private program: WebGLProgram | null = null
  private texture: WebGLTexture | null = null
  private vao: WebGLVertexArrayObject | null = null
  private texW = 0
  private texH = 0
  private contextLost = false
  private backend: PreviewRenderBackend = '2d'
  private onContextLostBound: ((e: Event) => void) | null = null
  private onContextRestoredBound: ((e: Event) => void) | null = null

  getBackend(): PreviewRenderBackend {
    return this.backend
  }

  private setupGlResources(gl: WebGL2RenderingContext): boolean {
    const program = createProgram(gl)
    if (!program) return false
    const texture = gl.createTexture()
    if (!texture) {
      gl.deleteProgram(program)
      return false
    }
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)

    gl.useProgram(program)
    const loc = gl.getUniformLocation(program, 'uFrame')
    if (loc !== null) gl.uniform1i(loc, 0)

    this.program = program
    this.texture = texture
    this.vao = vao
    this.texW = 0
    this.texH = 0
    return true
  }

  private bindCanvas(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas) return
    this.dispose()
    this.canvas = canvas
    this.contextLost = false

    let gl: WebGL2RenderingContext | null = null
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      })
    } catch {
      gl = null
    }

    if (gl) {
      if (this.setupGlResources(gl)) {
        this.gl = gl
        this.backend = 'webgl2'
        this.onContextLostBound = (ev: Event) => {
          ev.preventDefault()
          this.contextLost = true
          this.program = null
          this.texture = null
          this.vao = null
          this.texW = 0
          this.texH = 0
        }
        this.onContextRestoredBound = () => {
          if (!this.gl) return
          if (this.setupGlResources(this.gl)) {
            this.contextLost = false
          }
        }
        canvas.addEventListener('webglcontextlost', this.onContextLostBound, false)
        canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound, false)
        return
      }
      // WebGL2 context was created on this canvas, so 2D fallback cannot share it; leave clean disabled state.
      this.gl = null
      this.ctx2d = null
      this.backend = '2d'
      return
    }

    // WebGL2 unavailable — seamlessly fall back to 2D Canvas
    this.gl = null
    this.ctx2d = canvas.getContext('2d')
    this.backend = '2d'
  }

  present(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): PreviewRenderBackend {
    if (width <= 0 || height <= 0 || rgba.byteLength < width * height * 4) {
      return this.backend
    }
    this.bindCanvas(canvas)

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }

    if (this.gl && this.backend === 'webgl2') {
      if (this.contextLost || this.gl.isContextLost() || !this.program || !this.texture) {
        return this.backend
      }
      const gl = this.gl
      const byteSize = width * height * 4
      const view =
        rgba.byteLength === byteSize
          ? rgba
          : new Uint8Array(rgba.buffer as ArrayBuffer, rgba.byteOffset, byteSize)

      gl.viewport(0, 0, width, height)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.texture)
      if (this.texW !== width || this.texH !== height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, view)
        this.texW = width
        this.texH = height
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, view)
      }
      gl.useProgram(this.program)
      if (this.vao) gl.bindVertexArray(this.vao)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return 'webgl2'
    }

    if (this.ctx2d) {
      const byteSize = width * height * 4
      const clamped = new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, byteSize)
      this.ctx2d.putImageData(new ImageData(clamped, width, height), 0, 0)
    }
    return '2d'
  }

  dispose(): void {
    if (this.canvas && this.onContextLostBound) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound)
    }
    if (this.canvas && this.onContextRestoredBound) {
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound)
    }
    if (this.gl && !this.contextLost && !this.gl.isContextLost()) {
      if (this.texture) this.gl.deleteTexture(this.texture)
      if (this.program) this.gl.deleteProgram(this.program)
      if (this.vao) this.gl.deleteVertexArray(this.vao)
    }
    this.canvas = null
    this.gl = null
    this.ctx2d = null
    this.program = null
    this.texture = null
    this.vao = null
    this.texW = 0
    this.texH = 0
    this.contextLost = false
    this.onContextLostBound = null
    this.onContextRestoredBound = null
  }
}
