#!/usr/bin/env node
/**
 * OpenEditroom Cross-Platform Brand Icon Generator (Zero External Dependencies)
 *
 * Procedurally renders a 1024x1024 anti-aliased OpenEditroom darkroom timeline emblem
 * and writes production-ready icons for all three desktop targets:
 *   - apps/desktop/build/icon.png  (1024x1024 RGBA PNG)
 *   - apps/desktop/build/icon.ico  (16/32/48/64/128/256 multi-size PNG-in-ICO)
 *   - apps/desktop/build/icon.icns (16/32/64/128/256/512/1024 Apple ICNS)
 *
 * Usage:
 *   node scripts/make-icon.mjs          # Generate all 3 icon assets
 *   node scripts/make-icon.mjs --check  # Verify existing icon assets & magic bytes (CI)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BUILD_DIR = resolve(__dirname, '..', 'apps', 'desktop', 'build')
const PNG_PATH = resolve(BUILD_DIR, 'icon.png')
const ICO_PATH = resolve(BUILD_DIR, 'icon.ico')
const ICNS_PATH = resolve(BUILD_DIR, 'icon.icns')

// ---------- CRC32 & Minimal PNG Encoder ----------
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([lenBuf, body, crcBuf])
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1)
    raw[rowOff] = 0 // Filter: None
    rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride)
  }
  const compressed = deflateSync(raw, { level: 9 })
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ])
}

// ---------- SDF Helpers & Procedural Darkroom Brand Mark ----------
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r
  const qy = Math.abs(py - cy) - hh + r
  const outX = Math.max(qx, 0)
  const outY = Math.max(qy, 0)
  return Math.hypot(outX, outY) + Math.min(Math.max(qx, qy), 0) - r
}

function blendOver(dst, r, g, b, a) {
  const sa = clamp01(a)
  if (sa <= 0) return
  const da = dst[3]
  const outA = sa + da * (1 - sa)
  if (outA <= 1e-6) return
  dst[0] = (r * sa + dst[0] * da * (1 - sa)) / outA
  dst[1] = (g * sa + dst[1] * da * (1 - sa)) / outA
  dst[2] = (b * sa + dst[2] * da * (1 - sa)) / outA
  dst[3] = outA
}

function sampleBrandIcon(u, v) {
  // Normalized coordinates u, v in [0, 1]
  const col = [0, 0, 0, 0]
  const px = 1 / 1024

  // Outer squircle / rounded icon tile (standard macOS/Windows visual weight ~84%)
  const dOuter = sdRoundedBox(u, v, 0.5, 0.5, 0.43, 0.43, 0.19)
  const outerMask = 1 - smoothstep(-1.5 * px, 1.5 * px, dOuter)
  if (outerMask <= 0) return col

  // Darkroom obsidian gradient background with warm radial studio glow
  const gradT = clamp01((v - 0.08) / 0.84)
  const glowDist = Math.hypot((u - 0.54) * 1.15, (v - 0.36) * 1.15)
  const glow = Math.max(0, 1 - glowDist / 0.62) ** 2.2
  const bgR = 14 + (1 - gradT) * 14 + glow * 42
  const bgG = 14 + (1 - gradT) * 12 + glow * 14
  const bgB = 16 + (1 - gradT) * 14 + glow * 10
  blendOver(col, bgR, bgG, bgB, outerMask)

  // Subtle rim bezel stroke
  const dRim = Math.abs(dOuter + 0.008) - 0.004
  const rimAlpha = (1 - smoothstep(-1.2 * px, 1.2 * px, dRim)) * outerMask * (0.24 + (1 - gradT) * 0.22)
  blendOver(col, 245, 245, 242, rimAlpha)

  // Inner darkroom viewer frame (top half)
  const dViewer = sdRoundedBox(u, v, 0.5, 0.34, 0.285, 0.14, 0.036)
  const viewerMask = (1 - smoothstep(-1.5 * px, 1.5 * px, dViewer)) * outerMask
  if (viewerMask > 0) {
    const vGrad = clamp01((u - 0.215) / 0.57)
    const vr = 26 + vGrad * 20
    const vg = 34 + vGrad * 14
    const vb = 50 + (1 - vGrad) * 18
    blendOver(col, vr, vg, vb, viewerMask * 0.92)
    // Subtle lens ring inside viewer
    const ringD = Math.abs(Math.hypot(u - 0.5, v - 0.34) - 0.072) - 0.009
    const ringA = (1 - smoothstep(-1.5 * px, 1.5 * px, ringD)) * viewerMask * 0.85
    blendOver(col, 242, 242, 240, ringA)
    // Play triangle inside lens ring
    const tx = u - 0.486
    const ty = v - 0.34
    if (tx >= -0.002 && tx <= 0.044) {
      const halfSpan = Math.max(0, (0.044 - tx) * 0.62)
      const triD = Math.abs(ty) - halfSpan
      const triA = (1 - smoothstep(-1.4 * px, 1.4 * px, triD)) * viewerMask * 0.95
      blendOver(col, 255, 74, 28, triA)
    }
  }
  const dViewerBorder = Math.abs(dViewer) - 0.0035
  blendOver(col, 255, 255, 255, (1 - smoothstep(-1.2 * px, 1.2 * px, dViewerBorder)) * outerMask * 0.18)

  // Timeline tracks (bottom half: V1 video clip + V1 second clip + A1 audio clip)
  const clips = [
    // Left video clip (steel blue)
    { cx: 0.355, cy: 0.59, hw: 0.14, hh: 0.044, r: 0.018, rgb: [54, 108, 166] },
    // Right video clip (warm amber-slate)
    { cx: 0.655, cy: 0.59, hw: 0.13, hh: 0.044, r: 0.018, rgb: [182, 102, 54] },
    // Audio clip (emerald)
    { cx: 0.50, cy: 0.715, hw: 0.285, hh: 0.04, r: 0.018, rgb: [44, 134, 96] }
  ]
  for (const c of clips) {
    const d = sdRoundedBox(u, v, c.cx, c.cy, c.hw, c.hh, c.r)
    const m = (1 - smoothstep(-1.4 * px, 1.4 * px, d)) * outerMask
    if (m > 0) {
      const sheen = 1 + (0.044 - (v - c.cy)) * 2.2
      blendOver(col, Math.min(255, c.rgb[0] * sheen), Math.min(255, c.rgb[1] * sheen), Math.min(255, c.rgb[2] * sheen), m)
      const b = Math.abs(d) - 0.0028
      blendOver(col, 255, 255, 255, (1 - smoothstep(-1.2 * px, 1.2 * px, b)) * m * 0.28)
    }
  }

  // Stylized waveform bars inside the emerald audio clip
  if (u > 0.24 && u < 0.76 && v > 0.68 && v < 0.75) {
    const waveIdx = Math.floor((u - 0.24) / 0.016)
    const barCenter = 0.24 + (waveIdx + 0.5) * 0.016
    if (Math.abs(u - barCenter) < 0.0045) {
      const amp = 0.008 + Math.abs(Math.sin(waveIdx * 1.37) * Math.cos(waveIdx * 0.53)) * 0.022
      const wd = Math.abs(v - 0.715) - amp
      const wa = (1 - smoothstep(-1.2 * px, 1.2 * px, wd)) * outerMask * 0.72
      blendOver(col, 226, 255, 240, wa)
    }
  }

  // Signature Editroom Signal-Orange Playhead needle + diamond head
  const phX = 0.51
  const dHead = Math.abs(u - phX) + Math.abs(v - 0.515) - 0.028
  const headMask = (1 - smoothstep(-1.4 * px, 1.4 * px, dHead)) * outerMask
  const dNeedle = sdRoundedBox(u, v, phX, 0.652, 0.009, 0.132, 0.006)
  const needleMask = (1 - smoothstep(-1.4 * px, 1.4 * px, dNeedle)) * outerMask
  const phMask = Math.max(headMask, needleMask)
  if (phMask > 0) {
    // Soft shadow behind playhead
    const dShadow = sdRoundedBox(u - 0.006, v - 0.004, phX, 0.652, 0.015, 0.135, 0.008)
    blendOver(col, 0, 0, 0, (1 - smoothstep(-3 * px, 4 * px, dShadow)) * outerMask * 0.35)
    blendOver(col, 255, 74, 28, phMask)
  }

  return col
}

function renderMasterRgba(size) {
  const buf = Buffer.alloc(size * size * 4)
  // 2x2 supersampled anti-aliasing
  const offsets = [0.25, 0.75]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const s = sampleBrandIcon((x + offsets[sx]) / size, (y + offsets[sy]) / size)
          r += s[0] * s[3]
          g += s[1] * s[3]
          b += s[2] * s[3]
          a += s[3]
        }
      }
      const off = (y * size + x) * 4
      const avgA = a * 0.25
      if (avgA > 1e-6) {
        buf[off] = Math.round(Math.min(255, r / a))
        buf[off + 1] = Math.round(Math.min(255, g / a))
        buf[off + 2] = Math.round(Math.min(255, b / a))
        buf[off + 3] = Math.round(Math.min(255, avgA * 255))
      }
    }
  }
  return buf
}

function downsampleRgba(src, srcSize, dstSize) {
  if (srcSize === dstSize) return src
  const out = Buffer.alloc(dstSize * dstSize * 4)
  const scale = srcSize / dstSize
  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = Math.floor(dy * scale)
    const sy1 = Math.max(sy0 + 1, Math.min(srcSize, Math.round((dy + 1) * scale)))
    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = Math.floor(dx * scale)
      const sx1 = Math.max(sx0 + 1, Math.min(srcSize, Math.round((dx + 1) * scale)))
      let pr = 0
      let pg = 0
      let pb = 0
      let pa = 0
      let count = 0
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = (sy * srcSize + sx) * 4
          const a = src[idx + 3] / 255
          pr += src[idx] * a
          pg += src[idx + 1] * a
          pb += src[idx + 2] * a
          pa += a
          count += 1
        }
      }
      const o = (dy * dstSize + dx) * 4
      const avgA = pa / Math.max(1, count)
      if (avgA > 1e-6) {
        out[o] = Math.round(Math.min(255, pr / pa))
        out[o + 1] = Math.round(Math.min(255, pg / pa))
        out[o + 2] = Math.round(Math.min(255, pb / pa))
        out[o + 3] = Math.round(Math.min(255, avgA * 255))
      }
    }
  }
  return out
}

// ---------- Multi-Size ICO Container (PNG-in-ICO, Windows Vista-11 + NSIS) ----------
function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: ICO
  header.writeUInt16LE(entries.length, 4)

  const dirBuf = Buffer.alloc(entries.length * 16)
  let offset = 6 + dirBuf.length
  entries.forEach((entry, i) => {
    const base = i * 16
    dirBuf[base] = entry.size >= 256 ? 0 : entry.size
    dirBuf[base + 1] = entry.size >= 256 ? 0 : entry.size
    dirBuf[base + 2] = 0
    dirBuf[base + 3] = 0
    dirBuf.writeUInt16LE(1, base + 4) // color planes
    dirBuf.writeUInt16LE(32, base + 6) // bits per pixel
    dirBuf.writeUInt32LE(entry.png.length, base + 8)
    dirBuf.writeUInt32LE(offset, base + 12)
    offset += entry.png.length
  })

  return Buffer.concat([header, dirBuf, ...entries.map((e) => e.png)])
}

// ---------- Multi-Size Apple ICNS Container ----------
function encodeIcns(entries) {
  const chunks = entries.map((entry) => {
    const h = Buffer.alloc(8)
    h.write(entry.type, 0, 4, 'ascii')
    h.writeUInt32BE(8 + entry.png.length, 4)
    return Buffer.concat([h, entry.png])
  })
  const totalLen = 8 + chunks.reduce((sum, b) => sum + b.length, 0)
  const fileHeader = Buffer.alloc(8)
  fileHeader.write('icns', 0, 4, 'ascii')
  fileHeader.writeUInt32BE(totalLen, 4)
  return Buffer.concat([fileHeader, ...chunks])
}

function checkIcons() {
  const required = [
    { path: PNG_PATH, label: 'icon.png', check: (b) => b.length > 1000 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && b.readUInt32BE(16) === 1024 && b.readUInt32BE(20) === 1024 },
    { path: ICO_PATH, label: 'icon.ico', check: (b) => b.length > 1000 && b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1 && b.readUInt16LE(4) >= 6 },
    { path: ICNS_PATH, label: 'icon.icns', check: (b) => b.length > 1000 && b.subarray(0, 4).toString('ascii') === 'icns' && b.readUInt32BE(4) === b.length }
  ]
  let failed = false
  for (const item of required) {
    if (!existsSync(item.path)) {
      console.error(`[make-icon] MISSING: ${item.path}`)
      failed = true
      continue
    }
    const buf = readFileSync(item.path)
    if (!item.check(buf)) {
      console.error(`[make-icon] INVALID HEADER/SIZE: ${item.label} (${buf.length} B)`)
      failed = true
      continue
    }
    console.log(`[make-icon] OK ${item.label} (${buf.length} bytes)`)
  }
  if (failed) process.exit(1)
}

function main() {
  if (process.argv.includes('--check')) {
    checkIcons()
    return
  }

  mkdirSync(BUILD_DIR, { recursive: true })
  const master1024 = renderMasterRgba(1024)
  const pngBySize = new Map()
  const sizes = [16, 32, 48, 64, 128, 256, 512, 1024]
  for (const sz of sizes) {
    const rgba = downsampleRgba(master1024, 1024, sz)
    pngBySize.set(sz, encodePngRgba(sz, sz, rgba))
  }

  const png1024 = pngBySize.get(1024)
  writeFileSync(PNG_PATH, png1024)

  const icoBuf = encodeIco([16, 32, 48, 64, 128, 256].map((size) => ({ size, png: pngBySize.get(size) })))
  writeFileSync(ICO_PATH, icoBuf)

  const icnsBuf = encodeIcns([
    { type: 'icp4', png: pngBySize.get(16) },
    { type: 'icp5', png: pngBySize.get(32) },
    { type: 'icp6', png: pngBySize.get(64) },
    { type: 'ic07', png: pngBySize.get(128) },
    { type: 'ic08', png: pngBySize.get(256) },
    { type: 'ic09', png: pngBySize.get(512) },
    { type: 'ic10', png: pngBySize.get(1024) }
  ])
  writeFileSync(ICNS_PATH, icnsBuf)

  console.log(`[make-icon] Generated:`)
  console.log(`  - ${PNG_PATH} (${png1024.length} bytes, 1024x1024)`)
  console.log(`  - ${ICO_PATH} (${icoBuf.length} bytes, 6 sizes: 16..256)`)
  console.log(`  - ${ICNS_PATH} (${icnsBuf.length} bytes, 7 sizes: 16..1024)`)
}

main()
