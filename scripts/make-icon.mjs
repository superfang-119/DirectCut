#!/usr/bin/env node
/**
 * DirectCut Cross-Platform Brand Icon Generator (Zero External Dependencies)
 *
 * Procedurally renders a 1024x1024 anti-aliased DirectCut brand mark:
 * an obsidian darkroom tile framing a brushed-silver geometric "D" monogram
 * precision-sliced by DirectCut's signature signal-orange blade inside a
 * director's viewfinder, and writes production-ready icons for all 3 targets:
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

/**
 * Exact C1-continuous signed distance to a geometric "D" solid:
 * crisp vertical flat spine at `leftX` (with rounded top-left & bottom-left corners `leftR`)
 * seamlessly tangent to a semicircle centered at `(arcCx, cy)` of radius `R`.
 */
function sdSolidD(px, py, leftX, arcCx, cy, R, leftR) {
  const dxR = Math.max(px - arcCx, 0)
  const dRightCap = Math.hypot(dxR, py - cy) - R
  const qx = leftX + leftR - px
  const qy = Math.abs(py - cy) - (R - leftR)
  const dLeftWall = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - leftR
  return Math.max(dRightCap, dLeftWall)
}

function sdRingD(px, py, leftX, arcCx, cy, outerR, strokeW, outerLeftR, innerLeftR) {
  const dOuter = sdSolidD(px, py, leftX, arcCx, cy, outerR, outerLeftR)
  const dInner = sdSolidD(px, py, leftX + strokeW, arcCx, cy, outerR - strokeW, innerLeftR)
  return Math.max(dOuter, -dInner)
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax
  const pay = py - ay
  const bax = bx - ax
  const bay = by - ay
  const denom = bax * bax + bay * bay
  const h = denom > 1e-12 ? clamp01((pax * bax + pay * bay) / denom) : 0
  return Math.hypot(pax - bax * h, pay - bay * h)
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

  // 1. Outer squircle tile (standard macOS / Windows 11 visual footprint ~86%)
  const dOuter = sdRoundedBox(u, v, 0.5, 0.5, 0.432, 0.432, 0.195)
  const outerMask = 1 - smoothstep(-1.5 * px, 1.5 * px, dOuter)
  if (outerMask <= 0) return col

  // Deep obsidian darkroom gradient with directional studio sheen & warm orange edge glow
  const diagT = clamp01(u * 0.35 + v * 0.65)
  const topSheen = Math.max(0, 1 - Math.hypot((u - 0.34) * 1.1, (v - 0.22) * 1.35) / 0.72) ** 2.4
  const orangeGlow = Math.max(0, 1 - Math.hypot((u - 0.64) * 1.15, (v - 0.58) * 1.15) / 0.58) ** 2.2
  const bgR = 11 + (1 - diagT) * 13 + topSheen * 18 + orangeGlow * 48
  const bgG = 12 + (1 - diagT) * 13 + topSheen * 20 + orangeGlow * 14
  const bgB = 15 + (1 - diagT) * 16 + topSheen * 26 + orangeGlow * 7
  blendOver(col, bgR, bgG, bgB, outerMask)

  // Precision machined top-lit bezel stroke
  const dRim = Math.abs(dOuter + 0.008) - 0.0038
  const rimLight = 0.14 + (1 - v) * 0.28 + orangeGlow * 0.16
  const rimAlpha = (1 - smoothstep(-1.2 * px, 1.2 * px, dRim)) * outerMask * rimLight
  blendOver(col, 244, 246, 250, rimAlpha)

  // 2. Subtle director's viewfinder corner brackets (framing the monogram)
  const vfMin = 0.188
  const vfMax = 0.812
  const vfArm = 0.064
  const vfThick = 0.0075
  const brackets = [
    [vfMin, vfMin, vfMin + vfArm, vfMin],
    [vfMin, vfMin, vfMin, vfMin + vfArm],
    [vfMax, vfMin, vfMax - vfArm, vfMin],
    [vfMax, vfMin, vfMax, vfMin + vfArm],
    [vfMin, vfMax, vfMin + vfArm, vfMax],
    [vfMin, vfMax, vfMin, vfMax - vfArm],
    [vfMax, vfMax, vfMax - vfArm, vfMax],
    [vfMax, vfMax, vfMax, vfMax - vfArm]
  ]
  let dBrackets = 10
  for (const [ax, ay, bx, by] of brackets) {
    const d = sdSegment(u, v, ax, ay, bx, by) - vfThick
    if (d < dBrackets) dBrackets = d
  }
  const bracketMask = (1 - smoothstep(-1.4 * px, 1.4 * px, dBrackets)) * outerMask
  if (bracketMask > 0) {
    blendOver(col, 224, 232, 244, bracketMask * 0.24)
  }

  // 3. Precision diagonal cut plane (DirectCut signature slash from lower-left to upper-right)
  // Angle = -40 deg => tangent T = (0.766, -0.643), outward-down-right normal N = (0.643, 0.766)
  const cutCx = 0.562
  const cutCy = 0.532
  const tx = 0.76604444
  const ty = -0.64278761
  const nx = 0.64278761
  const ny = 0.76604444
  const alongCut = (u - cutCx) * tx + (v - cutCy) * ty
  const acrossCut = (u - cutCx) * nx + (v - cutCy) * ny

  // Geometric "D" parameters (visually centered inside the viewfinder)
  const dLeftX = 0.286
  const dArcCx = 0.492
  const dCy = 0.5
  const dOuterR = 0.236
  const dStroke = 0.086
  const cutGapHalf = 0.028

  // Upper-left half of the "D" (solid upright spine + upper arch)
  const dUpperHalf = Math.max(
    sdRingD(u, v, dLeftX, dArcCx, dCy, dOuterR, dStroke, 0.036, 0.014),
    acrossCut + cutGapHalf
  )

  // Lower-right sliced fragment of the "D" (crisp 0.013 offset along the cut normal for dynamic cut tension)
  const shiftX = nx * 0.013 + tx * 0.004
  const shiftY = ny * 0.013 + ty * 0.004
  const dLowerHalf = Math.max(
    sdRingD(u - shiftX, v - shiftY, dLeftX, dArcCx, dCy, dOuterR, dStroke, 0.036, 0.014),
    -(acrossCut - cutGapHalf)
  )

  const dMonogram = Math.min(dUpperHalf, dLowerHalf)

  // Soft ambient drop shadow beneath the sculpted "D"
  const dUpperShadow = Math.max(
    sdRingD(u - 0.008, v - 0.014, dLeftX, dArcCx, dCy, dOuterR, dStroke, 0.036, 0.014),
    ((u - 0.008 - cutCx) * nx + (v - 0.014 - cutCy) * ny) + cutGapHalf
  )
  const dLowerShadow = Math.max(
    sdRingD(u - shiftX - 0.008, v - shiftY - 0.014, dLeftX, dArcCx, dCy, dOuterR, dStroke, 0.036, 0.014),
    -(((u - 0.008 - cutCx) * nx + (v - 0.014 - cutCy) * ny) - cutGapHalf)
  )
  const dMonoShadow = Math.min(dUpperShadow, dLowerShadow)
  const shadowMask = (1 - smoothstep(-0.008, 0.032, dMonoShadow)) * outerMask
  blendOver(col, 0, 0, 0, shadowMask * 0.48)

  // Render sculpted brushed-silver geometric "D"
  const monoMask = (1 - smoothstep(-1.5 * px, 1.5 * px, dMonogram)) * outerMask
  if (monoMask > 0) {
    const shade = clamp01((v - 0.24) * 1.45 + (u - 0.26) * 0.45)
    // Lower-right sliced segment picks up a crisp warm tint from the orange cut blade
    const isLowerSeg = dLowerHalf < dUpperHalf
    const warmBounce = isLowerSeg ? 0.16 : Math.max(0, 1 - Math.abs(acrossCut) / 0.12) * 0.09
    const mr = 250 - shade * 38 + warmBounce * 14
    const mg = 251 - shade * 42 - warmBounce * 6
    const mb = 253 - shade * 40 - warmBounce * 18
    blendOver(col, mr, mg, mb, monoMask)

    // Crisp specular edge highlight along upper-left rim of the monogram
    const edgeBand = (1 - smoothstep(0, 0.014, -dMonogram)) * monoMask
    const specDir = clamp01(1 - (u * 0.4 + v * 0.6))
    blendOver(col, 255, 255, 255, edgeBand * (0.28 + specDir * 0.35))
  }

  // 4. Signature DirectCut Signal-Orange Precision Blade slicing cleanly through the gap
  const bladeHalfLen = 0.295
  const bladeHalfW = 0.019
  // Taper the two tips cleanly along the cut line for a surgical-blade silhouette
  const dBlade = sdRoundedBox(alongCut, acrossCut, 0.012, 0, bladeHalfLen, bladeHalfW, 0.014)
  const bladeShadowD = sdRoundedBox(alongCut - 0.006, acrossCut - 0.012, 0.012, 0, bladeHalfLen + 0.004, bladeHalfW + 0.004, 0.016)
  blendOver(col, 0, 0, 0, (1 - smoothstep(-0.005, 0.024, bladeShadowD)) * outerMask * 0.42)

  // Warm optical bloom tightly hugging the blade
  const bloomA = (1 - smoothstep(0, 0.068, Math.max(0, dBlade))) * outerMask * 0.24
  blendOver(col, 255, 84, 32, bloomA)

  const bladeMask = (1 - smoothstep(-1.4 * px, 1.4 * px, dBlade)) * outerMask
  if (bladeMask > 0) {
    const bt = clamp01((alongCut + bladeHalfLen) / (2 * bladeHalfLen))
    // Energetic cinema signal-orange gradient (#FF3B1F -> #FF6E2E)
    const br = 255
    const bg = 62 + bt * 58
    const bb = 26 + bt * 24
    blendOver(col, br, bg, bb, bladeMask)

    // Razor core highlight line running down the upper side of the blade
    const coreD = sdRoundedBox(alongCut, acrossCut + 0.0055, 0.012, 0, bladeHalfLen - 0.028, 0.0042, 0.004)
    const coreA = (1 - smoothstep(-1.2 * px, 1.2 * px, coreD)) * bladeMask * 0.42
    blendOver(col, 255, 232, 205, coreA)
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
