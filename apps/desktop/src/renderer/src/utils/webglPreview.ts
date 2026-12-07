/**
 * Zero-putImageData WebGL2 Dual-PBO (`gl.PIXEL_UNPACK_BUFFER`) async DMA preview presenter.
 *
 * Alternates between two persistent GPU Pixel Unpack Buffers with buffer orphaning (`STREAM_DRAW`)
 * to eliminate main-thread `texSubImage2D` pipeline stalls. Gracefully falls back to direct
 * WebGL2 `texSubImage2D` when PBOs are unsupported, handles `webglcontextlost`/`webglcontextrestored`,
 * and falls back seamlessly to 2D Canvas `putImageData` in headless/software environments.
 */

export type PreviewRenderBackend = 'webgl2-pbo' | 'webgl2' | '2d'

export interface PboPingPongDecision {
  mode: 'webgl2-pbo' | 'webgl2'
  slot: 0 | 1
  nextSlot: 0 | 1
  needsRealloc: boolean
}

/**
 * Pure deterministic PBO ping-pong scheduler & fallback decision helper (unit-tested in Node).
 */
export function computePboPingPongPlan(
  currentSlot: 0 | 1,
  pboEnabled: boolean,
  byteLength: number,
  currentCapacity: number,
  dimsChanged: boolean
): PboPingPongDecision {
  if (!pboEnabled || byteLength <= 0) {
    return {
      mode: 'webgl2',
      slot: 0,
      nextSlot: 0,
      needsRealloc: false
    }
  }
  const slot: 0 | 1 = currentSlot === 1 ? 1 : 0
  const nextSlot: 0 | 1 = slot === 0 ? 1 : 0
  return {
    mode: 'webgl2-pbo',
    slot,
    nextSlot,
    needsRealloc: dimsChanged || currentCapacity !== byteLength
  }
}

export function resolveFallbackPreviewBackend(
  hasWebGl2: boolean,
  hasDualPbo: boolean
): PreviewRenderBackend {
  if (!hasWebGl2) return '2d'
  return hasDualPbo ? 'webgl2-pbo' : 'webgl2'
}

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
  private pbos: [WebGLBuffer | null, WebGLBuffer | null] = [null, null]
  private pboSlot: 0 | 1 = 0
  private pboCapacity = 0
  private pboEnabled = false
  private texW = 0
  private texH = 0
  private contextLost = false
  private backend: PreviewRenderBackend = '2d'
  private onContextLostBound: ((e: Event) => void) | null = null
  private onContextRestoredBound: ((e: Event) => void) | null = null

  getBackend(): PreviewRenderBackend {
    return this.backend
  }

  private destroyPbos(gl: WebGL2RenderingContext | null): void {
    if (gl && !this.contextLost && !gl.isContextLost()) {
      for (const b of this.pbos) {
        if (b) gl.deleteBuffer(b)
      }
    }
    this.pbos = [null, null]
    this.pboCapacity = 0
    this.pboSlot = 0
    this.pboEnabled = false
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

    // Allocate dual Pixel Unpack Buffers for async DMA ping-pong upload
    const pbo0 = typeof gl.PIXEL_UNPACK_BUFFER === 'number' ? gl.createBuffer() : null
    const pbo1 = pbo0 ? gl.createBuffer() : null
    if (pbo0 && pbo1) {
      this.pbos = [pbo0, pbo1]
      this.pboEnabled = true
    } else {
      if (pbo0) gl.deleteBuffer(pbo0)
      if (pbo1) gl.deleteBuffer(pbo1)
      this.pbos = [null, null]
      this.pboEnabled = false
    }
    this.pboSlot = 0
    this.pboCapacity = 0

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
        this.backend = resolveFallbackPreviewBackend(true, this.pboEnabled)
        this.onContextLostBound = (ev: Event) => {
          ev.preventDefault()
          this.contextLost = true
          this.program = null
          this.texture = null
          this.vao = null
          this.pbos = [null, null]
          this.pboCapacity = 0
          this.pboSlot = 0
          this.pboEnabled = false
          this.texW = 0
          this.texH = 0
        }
        this.onContextRestoredBound = () => {
          if (!this.gl) return
          if (this.setupGlResources(this.gl)) {
            this.contextLost = false
            this.backend = resolveFallbackPreviewBackend(true, this.pboEnabled)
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

    if (this.gl && (this.backend === 'webgl2-pbo' || this.backend === 'webgl2')) {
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

      const dimsChanged = this.texW !== width || this.texH !== height
      const plan = computePboPingPongPlan(this.pboSlot, this.pboEnabled, byteSize, this.pboCapacity, dimsChanged)

      let uploadedViaPbo = false
      if (plan.mode === 'webgl2-pbo' && this.pbos[0] && this.pbos[1]) {
        try {
          if (plan.needsRealloc) {
            for (const b of this.pbos) {
              gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, b)
              gl.bufferData(gl.PIXEL_UNPACK_BUFFER, byteSize, gl.STREAM_DRAW)
            }
            gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
            this.texW = width
            this.texH = height
            this.pboCapacity = byteSize
          }
          const activePbo = this.pbos[plan.slot]!
          gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, activePbo)
          if (!plan.needsRealloc) {
            // Buffer orphaning on steady-state frames prevents driver stall without doubling allocation on resize frames
            gl.bufferData(gl.PIXEL_UNPACK_BUFFER, byteSize, gl.STREAM_DRAW)
          }
          gl.bufferSubData(gl.PIXEL_UNPACK_BUFFER, 0, view)
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0)
          gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
          this.pboSlot = plan.nextSlot
          this.backend = 'webgl2-pbo'
          uploadedViaPbo = true
        } catch {
          gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
          this.destroyPbos(gl)
          this.backend = 'webgl2'
        }
      }

      if (!uploadedViaPbo) {
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
        if (this.texW !== width || this.texH !== height) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, view)
          this.texW = width
          this.texH = height
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, view)
        }
        this.backend = 'webgl2'
      }

      gl.useProgram(this.program)
      if (this.vao) gl.bindVertexArray(this.vao)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return this.backend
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
    this.destroyPbos(this.gl)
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
