#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
/**
 * DirectCut cross-platform release orchestrator & preflight validator.
 *
 * Usage:
 *   node scripts/release.mjs --dry-run
 *   node scripts/release.mjs --emit-metadata --dist-dir dist
 *   node scripts/release.mjs --unsigned [--allow-dirty] [--platform win|mac|linux|all]
 *
 * Pure Node 22 ESM, zero third-party dependencies.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const DEFAULT_ROOT = resolve(__dirname, '..')

const RELEASE_ARTIFACT_EXTS = new Set(['.exe', '.msi', '.dmg', '.pkg', '.zip', '.appimage', '.deb', '.rpm', '.tar.gz'])

export function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function extractCppMcpVersion(cppSource) {
  const src = String(cppSource || '')
  const literal = src.match(/"version"\s*,\s*"([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)"/)
  if (literal) return literal[1]
  const ssot = src.match(/\bkSsotVersion\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)"/)
  return ssot ? ssot[1] : null
}

function extractCmakeVersion(cmakeSource) {
  const m = String(cmakeSource || '').match(/project\s*\(\s*DirectCutNative\s+VERSION\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/)
  return m ? m[1] : null
}

/**
 * Verifies 100% version parity across:
 *   1. root `package.json`
 *   2. `apps/desktop/package.json`
 *   3. `native/mcp/src/mcp_engine.cpp` (literal or `mcp_ssot::kSsotVersion` -> `mcp_generated_catalog.hpp`)
 *   4. `native/CMakeLists.txt` (when present) & `native/mcp/src/mcp_schemas.cpp` `serverInfo.version` (when present)
 */
export function checkVersionConsistency(rootDir = DEFAULT_ROOT) {
  const rootPkgPath = join(rootDir, 'package.json')
  const desktopPkgPath = join(rootDir, 'apps', 'desktop', 'package.json')
  const mcpCppPath = join(rootDir, 'native', 'mcp', 'src', 'mcp_engine.cpp')
  const mcpCatalogHppPath = join(rootDir, 'native', 'mcp', 'include', 'directcut', 'mcp_generated_catalog.hpp')
  const mcpSchemasCppPath = join(rootDir, 'native', 'mcp', 'src', 'mcp_schemas.cpp')
  const cmakeListsPath = join(rootDir, 'native', 'CMakeLists.txt')

  const rootPkg = existsSync(rootPkgPath) ? JSON.parse(readFileSync(rootPkgPath, 'utf-8')).version ?? null : null
  const desktopPkg = existsSync(desktopPkgPath)
    ? JSON.parse(readFileSync(desktopPkgPath, 'utf-8')).version ?? null
    : null

  let mcpEngineCpp = null
  if (existsSync(mcpCppPath)) {
    const mcpSrc = readFileSync(mcpCppPath, 'utf-8')
    mcpEngineCpp = extractCppMcpVersion(mcpSrc)
    if (!mcpEngineCpp && /\bkSsotVersion\b/.test(mcpSrc) && existsSync(mcpCatalogHppPath)) {
      mcpEngineCpp = extractCppMcpVersion(readFileSync(mcpCatalogHppPath, 'utf-8'))
    }
  }

  let mcpServerInfo = null
  if (existsSync(mcpSchemasCppPath)) {
    const schemasSrc = readFileSync(mcpSchemasCppPath, 'utf-8')
    const serverInfoMatch = schemasSrc.match(/"serverInfo"[\s\S]{0,200}?"version"\s*,\s*([^}\s,]+)/)
    if (serverInfoMatch) {
      const token = serverInfoMatch[1].trim()
      if (token.startsWith('"') && token.endsWith('"')) {
        mcpServerInfo = token.slice(1, -1)
      } else if (token.includes('kSsotVersion') && existsSync(mcpCatalogHppPath)) {
        mcpServerInfo = extractCppMcpVersion(readFileSync(mcpCatalogHppPath, 'utf-8'))
      }
    }
  }

  const cmakeVersion = existsSync(cmakeListsPath) ? extractCmakeVersion(readFileSync(cmakeListsPath, 'utf-8')) : null

  const sources = {
    rootPkg,
    desktopPkg,
    mcpEngineCpp,
    ...(cmakeVersion !== null ? { cmakeVersion } : {}),
    ...(mcpServerInfo !== null ? { mcpServerInfo } : {})
  }
  const values = Object.values(sources).filter((v) => typeof v === 'string' && v.length > 0)
  const unique = Array.from(new Set(values))
  const mismatches = []

  if (!rootPkg) mismatches.push('Missing version in package.json')
  if (!desktopPkg) mismatches.push('Missing version in apps/desktop/package.json')
  if (!mcpEngineCpp) mismatches.push('Missing version literal (or kSsotVersion) in native/mcp/src/mcp_engine.cpp')
  if (existsSync(cmakeListsPath) && !cmakeVersion) {
    mismatches.push('Missing DirectCutNative VERSION in native/CMakeLists.txt')
  }
  if (existsSync(mcpSchemasCppPath) && !mcpServerInfo) {
    mismatches.push('Missing serverInfo.version in native/mcp/src/mcp_schemas.cpp')
  }
  if (unique.length > 1) {
    mismatches.push(
      `Version mismatch: package.json=${rootPkg}, apps/desktop/package.json=${desktopPkg}, mcp_engine.cpp=${mcpEngineCpp}` +
        (cmakeVersion !== null ? `, CMakeLists.txt=${cmakeVersion}` : '') +
        (mcpServerInfo !== null ? `, mcp_schemas.cpp=${mcpServerInfo}` : '')
    )
  }

  return {
    ok: mismatches.length === 0 && unique.length === 1,
    version: desktopPkg || rootPkg || mcpEngineCpp || '0.0.0',
    sources,
    mismatches
  }
}

const FORBIDDEN_BUNDLED_EXTS = new Set(['.safetensors', '.onnx', '.bin', '.gguf', '.ckpt', '.pt', '.pth'])
const FORBIDDEN_BUNDLED_NAME_PATTERNS = [/^tela(?:\.exe)?$/i, /^tela_w4a4/i, /^videoeditor\.dll$/i]
const FORBIDDEN_YAML_PATTERNS = [
  /\btela\.exe\b/i,
  /\btela_w4a4\b/i,
  /\bvideoeditor\.dll\b/i,
  /\.safetensors\b/i,
  /\.onnx\b/i,
  /\.bin\b/i,
  /\.gguf\b/i
]

function isForbiddenBundledFilename(filename) {
  const name = String(filename || '')
  const low = name.toLowerCase()
  const ext = extname(low)
  if (FORBIDDEN_BUNDLED_EXTS.has(ext)) return true
  return FORBIDDEN_BUNDLED_NAME_PATTERNS.some((re) => re.test(name))
}

function scanDirForForbiddenFiles(dirPath, rootDir, violations) {
  if (!existsSync(dirPath)) return 0
  let scanned = 0
  const stack = [dirPath]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      const full = join(cur, ent.name)
      if (ent.isDirectory()) {
        stack.push(full)
      } else if (ent.isFile()) {
        scanned++
        if (isForbiddenBundledFilename(ent.name)) {
          violations.push(full.startsWith(rootDir) ? full.slice(rootDir.length + 1).replace(/\\/g, '/') : full)
        }
      }
    }
  }
  return scanned
}

/**
 * Verifies DirectCut v2.0.0 packaging manifest (`apps/desktop/electron-builder.yml`) & resource trees:
 *   1. Includes directcut_core.node, directcut-cli.exe, dynamic LGPL FFmpeg 9.1 DLLs,
 *      resources/fx-packages/, and resources/engines/tela-catalog.json.
 *   2. Strictly forbids bundling Tela binaries (tela.exe / tela_w4a4) or model weights
 *      (.safetensors / .onnx / .bin / .gguf / .pt / .pth / .ckpt) in YAML or staged resources.
 */
export function checkPackagingManifest(rootDir = DEFAULT_ROOT) {
  const ymlPath = join(rootDir, 'apps', 'desktop', 'electron-builder.yml')
  const errors = []

  if (!existsSync(ymlPath)) {
    return {
      ok: false,
      errors: ['Missing apps/desktop/electron-builder.yml'],
      scannedFiles: 0,
      forbiddenMatches: []
    }
  }

  const rawYml = readFileSync(ymlPath, 'utf-8')
  const activeYml = rawYml
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n')

  const requiredPatterns = [
    { label: 'directcut_core.node', re: /\bdirectcut_core\.node\b/ },
    { label: 'directcut-cli.exe', re: /\bdirectcut-cli\.exe\b/ },
    { label: 'FFmpeg LGPL avcodec-*.dll', re: /avcodec-\*\.dll/ },
    { label: 'FFmpeg LGPL avformat-*.dll', re: /avformat-\*\.dll/ },
    { label: 'FFmpeg LGPL avfilter-*.dll', re: /avfilter-\*\.dll/ },
    { label: 'FFmpeg LGPL avutil-*.dll', re: /avutil-\*\.dll/ },
    { label: 'FFmpeg LGPL swresample-*.dll', re: /swresample-\*\.dll/ },
    { label: 'FFmpeg LGPL swscale-*.dll', re: /swscale-\*\.dll/ },
    { label: 'resources/fx-packages extraResource', re: /from:\s*\.\.\/\.\.\/resources\/fx-packages\b/ },
    { label: 'resources/engines extraResource', re: /from:\s*\.\.\/\.\.\/resources\/engines\b/ },
    { label: 'tela-catalog.json filter', re: /["']?tela-catalog\.json["']?/ }
  ]

  for (const req of requiredPatterns) {
    if (!req.re.test(activeYml)) {
      errors.push(`electron-builder.yml missing required entry: ${req.label}`)
    }
  }

  const forbiddenMatches = []
  for (const re of FORBIDDEN_YAML_PATTERNS) {
    const m = activeYml.match(re)
    if (m) {
      forbiddenMatches.push(`electron-builder.yml:${m[0]}`)
    }
  }

  // Verify required on-disk resources exist and are well-formed
  const catalogPath = join(rootDir, 'resources', 'engines', 'tela-catalog.json')
  if (!existsSync(catalogPath)) {
    errors.push('Missing resources/engines/tela-catalog.json')
  } else {
    try {
      const parsed = JSON.parse(readFileSync(catalogPath, 'utf-8'))
      if (!parsed || typeof parsed !== 'object') {
        errors.push('Invalid JSON object in resources/engines/tela-catalog.json')
      }
    } catch (err) {
      errors.push(`Unparseable resources/engines/tela-catalog.json: ${err?.message || err}`)
    }
  }

  const fxPkgDir = join(rootDir, 'resources', 'fx-packages')
  if (!existsSync(fxPkgDir)) {
    errors.push('Missing resources/fx-packages directory')
  }

  // Scan all staged extraResources & desktop build output trees for forbidden Tela binaries / weights
  const scanRoots = [
    join(rootDir, 'resources', 'engines'),
    join(rootDir, 'resources', 'fx-packages'),
    join(rootDir, 'native', 'gpu', 'shaders'),
    join(rootDir, 'samples', 'media'),
    join(rootDir, 'samples', 'audio-library'),
    join(rootDir, 'samples', 'cases'),
    join(rootDir, 'apps', 'desktop', 'out'),
    join(rootDir, 'dist', 'win-unpacked', 'resources')
  ]
  let scannedFiles = 0
  for (const dir of scanRoots) {
    scannedFiles += scanDirForForbiddenFiles(dir, rootDir, forbiddenMatches)
  }

  if (forbiddenMatches.length > 0) {
    errors.push(
      `Forbidden Tela binary or model weight detected in packaging inputs (${forbiddenMatches.length}): ${forbiddenMatches
        .slice(0, 8)
        .join(', ')}`
    )
  }

  return {
    ok: errors.length === 0,
    errors,
    scannedFiles,
    forbiddenMatches
  }
}

/**
 * Inspects signing & notarization environment variables without ever leaking secret values.
 */
export function inspectSigningEnv(env = process.env, targetPlatform = 'all') {
  const has = (k) => Boolean(env && typeof env[k] === 'string' && env[k].trim().length > 0)

  const windows = {
    platform: 'win',
    ready: (has('WIN_CSC_LINK') || has('CSC_LINK')) && (has('WIN_CSC_KEY_PASSWORD') || has('CSC_KEY_PASSWORD')),
    present: [
      has('WIN_CSC_LINK') ? 'WIN_CSC_LINK' : has('CSC_LINK') ? 'CSC_LINK' : null,
      has('WIN_CSC_KEY_PASSWORD') ? 'WIN_CSC_KEY_PASSWORD' : has('CSC_KEY_PASSWORD') ? 'CSC_KEY_PASSWORD' : null
    ].filter(Boolean),
    missing: [
      !(has('WIN_CSC_LINK') || has('CSC_LINK')) ? 'WIN_CSC_LINK (or CSC_LINK)' : null,
      !(has('WIN_CSC_KEY_PASSWORD') || has('CSC_KEY_PASSWORD'))
        ? 'WIN_CSC_KEY_PASSWORD (or CSC_KEY_PASSWORD)'
        : null
    ].filter(Boolean)
  }

  const macos = {
    platform: 'mac',
    ready:
      has('CSC_LINK') &&
      has('CSC_KEY_PASSWORD') &&
      has('APPLE_ID') &&
      has('APPLE_APP_SPECIFIC_PASSWORD') &&
      has('APPLE_TEAM_ID'),
    present: [
      has('CSC_LINK') ? 'CSC_LINK' : null,
      has('CSC_KEY_PASSWORD') ? 'CSC_KEY_PASSWORD' : null,
      has('APPLE_ID') ? 'APPLE_ID' : null,
      has('APPLE_APP_SPECIFIC_PASSWORD') ? 'APPLE_APP_SPECIFIC_PASSWORD' : null,
      has('APPLE_TEAM_ID') ? 'APPLE_TEAM_ID' : null
    ].filter(Boolean),
    missing: [
      !has('CSC_LINK') ? 'CSC_LINK' : null,
      !has('CSC_KEY_PASSWORD') ? 'CSC_KEY_PASSWORD' : null,
      !has('APPLE_ID') ? 'APPLE_ID' : null,
      !has('APPLE_APP_SPECIFIC_PASSWORD') ? 'APPLE_APP_SPECIFIC_PASSWORD' : null,
      !has('APPLE_TEAM_ID') ? 'APPLE_TEAM_ID' : null
    ].filter(Boolean)
  }

  const linux = {
    platform: 'linux',
    ready: has('GPG_PRIVATE_KEY') || has('LINUX_GPG_KEY_ID'),
    present: [has('GPG_PRIVATE_KEY') ? 'GPG_PRIVATE_KEY' : null, has('LINUX_GPG_KEY_ID') ? 'LINUX_GPG_KEY_ID' : null].filter(
      Boolean
    ),
    missing: !(has('GPG_PRIVATE_KEY') || has('LINUX_GPG_KEY_ID')) ? ['GPG_PRIVATE_KEY (or LINUX_GPG_KEY_ID)'] : []
  }

  const all = { win: windows, mac: macos, linux }
  const checked =
    targetPlatform === 'all'
      ? [windows, macos, linux]
      : [all[targetPlatform] || windows]

  return {
    allReady: checked.every((c) => c.ready),
    platforms: all,
    checked
  }
}

export function computeBufferDigests(buf) {
  const sha256 = createHash('sha256').update(buf).digest('hex')
  const sha512Base64 = createHash('sha512').update(buf).digest('base64')
  return { sha256, sha512Base64, size: buf.byteLength }
}

export const DEFAULT_RELEASE_REPO_SLUG = 'superfang-119/DirectCut'

/**
 * Maps release target platform to electron-updater's canonical per-platform metadata filename.
 */
export function resolveLatestYmlFilename(platform = 'win') {
  const norm = String(platform || '').trim().toLowerCase()
  if (norm === 'mac' || norm === 'macos' || norm === 'darwin') return 'latest-mac.yml'
  if (norm === 'linux') return 'latest-linux.yml'
  return 'latest.yml'
}

/**
 * Produces GNU sha256sum-compatible `SHA256SUMS.txt` sorted deterministically by ASCII code point.
 */
export function buildSha256Sums(entries) {
  const sorted = [...entries].sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0))
  return sorted.map((e) => `${e.sha256}  ${e.filename}`).join('\n') + (sorted.length > 0 ? '\n' : '')
}

/**
 * Produces electron-updater compatible `latest.yml`.
 */
export function buildLatestYml({ version, releaseDate, files }) {
  const primary = files[0] || { filename: `DirectCut-${version}-x64.exe`, sha512Base64: '', size: 0 }
  const lines = [`version: ${version}`, 'files:']
  for (const f of files) {
    lines.push(`  - url: ${f.filename}`)
    lines.push(`    sha512: ${f.sha512Base64}`)
    lines.push(`    size: ${f.size}`)
  }
  lines.push(`path: ${primary.filename}`)
  lines.push(`sha512: ${primary.sha512Base64}`)
  lines.push(`releaseDate: '${releaseDate}'`)
  return lines.join('\n') + '\n'
}

/**
 * Produces Sparkle 2.x compatible cross-platform `appcast.xml`.
 */
export function buildAppcastXml({
  version,
  releaseDate,
  repoSlug = DEFAULT_RELEASE_REPO_SLUG,
  items
}) {
  const safeVer = escapeXml(version)
  const pubDate = new Date(releaseDate).toUTCString()
  const baseUrl = `https://github.com/${repoSlug}/releases/download/v${encodeURIComponent(version)}`

  const itemBlocks = items
    .map((item) => {
      const osTag = item.os || 'windows'
      const dlUrl = item.url || `${baseUrl}/${encodeURIComponent(item.filename)}`
      return [
        '    <item>',
        `      <title>DirectCut ${safeVer} (${escapeXml(osTag)})</title>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <sparkle:version>${safeVer}</sparkle:version>`,
        `      <sparkle:shortVersionString>${safeVer}</sparkle:shortVersionString>`,
        `      <sparkle:os>${escapeXml(osTag)}</sparkle:os>`,
        `      <enclosure url="${escapeXml(dlUrl)}" length="${Number(item.size) || 0}" type="application/octet-stream" sparkle:sha256="${escapeXml(item.sha256)}" />`,
        '    </item>'
      ].join('\n')
    })
    .join('\n')

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">',
    '  <channel>',
    '    <title>DirectCut Updates</title>',
    `    <link>https://github.com/${escapeXml(repoSlug)}/releases</link>`,
    '    <description>Official DirectCut desktop releases</description>',
    '    <language>en</language>',
    itemBlocks,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n')
}

function inferOsForFilename(filename) {
  const low = filename.toLowerCase()
  if (low.endsWith('.dmg') || low.endsWith('.pkg') || low.includes('mac') || low.includes('darwin')) return 'macos'
  if (low.endsWith('.appimage') || low.endsWith('.deb') || low.endsWith('.rpm') || low.includes('linux')) return 'linux'
  return 'windows'
}

export function collectDistArtifacts(distDir) {
  if (!distDir || !existsSync(distDir)) return []
  const out = []
  for (const name of readdirSync(distDir).sort()) {
    const full = join(distDir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (!st.isFile() || st.size <= 0) continue
    const low = name.toLowerCase()
    const ext = extname(low)
    const isTarGz = low.endsWith('.tar.gz')
    if (!RELEASE_ARTIFACT_EXTS.has(ext) && !isTarGz) continue
    const buf = readFileSync(full)
    const digests = computeBufferDigests(buf)
    out.push({
      filename: name,
      os: inferOsForFilename(name),
      ...digests
    })
  }
  return out
}

function parseCliFlags(argv) {
  const flags = {
    dryRun: false,
    unsigned: false,
    allowDirty: false,
    allowVersionSkew: false,
    emitMetadata: false,
    platform: 'all',
    distDir: join(DEFAULT_ROOT, 'dist'),
    repoSlug: process.env.GITHUB_REPOSITORY || DEFAULT_RELEASE_REPO_SLUG
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') flags.dryRun = true
    else if (a === '--unsigned') flags.unsigned = true
    else if (a === '--allow-dirty') flags.allowDirty = true
    else if (a === '--allow-version-skew') flags.allowVersionSkew = true
    else if (a === '--emit-metadata') flags.emitMetadata = true
    else if (a === '--platform' && i + 1 < argv.length) flags.platform = argv[++i]
    else if (a.startsWith('--platform=')) flags.platform = a.slice('--platform='.length)
    else if (a === '--dist-dir' && i + 1 < argv.length) flags.distDir = resolve(argv[++i])
    else if (a.startsWith('--dist-dir=')) flags.distDir = resolve(a.slice('--dist-dir='.length))
    else if (a === '--repo' && i + 1 < argv.length) flags.repoSlug = argv[++i]
  }
  return flags
}

function runMain() {
  const flags = parseCliFlags(process.argv.slice(2))
  const modeLabel = flags.dryRun ? 'DRY-RUN' : flags.emitMetadata ? 'EMIT-METADATA' : 'RELEASE'
  console.log(`[DirectCut release.mjs] Mode: ${modeLabel} | Platform: ${flags.platform}`)

  // 1. Version parity across all authoritative sources (package.json, desktop, C++ MCP SSOT, CMake)
  const verCheck = checkVersionConsistency(DEFAULT_ROOT)
  console.log(
    `[1/5] Version parity: ${verCheck.ok ? 'PASS' : 'FAIL'} ` +
      `(root=${verCheck.sources.rootPkg}, desktop=${verCheck.sources.desktopPkg}, mcp_engine.cpp=${verCheck.sources.mcpEngineCpp}` +
      (verCheck.sources.cmakeVersion ? `, cmake=${verCheck.sources.cmakeVersion}` : '') +
      (verCheck.sources.mcpServerInfo ? `, serverInfo=${verCheck.sources.mcpServerInfo}` : '') +
      ')'
  )
  if (!verCheck.ok) {
    for (const msg of verCheck.mismatches) console.error(`      - ${msg}`)
    if (!flags.allowVersionSkew) {
      process.exitCode = 1
      return
    }
    console.warn('      (warning: version skew bypassed via --allow-version-skew)')
  }

  // 2. Cross-platform icon assets verification via scripts/make-icon.mjs --check
  const iconScript = join(DEFAULT_ROOT, 'scripts', 'make-icon.mjs')
  try {
    execFileSync(process.execPath, [iconScript, '--check'], { cwd: DEFAULT_ROOT, stdio: 'pipe' })
    console.log('[2/5] Brand icons (scripts/make-icon.mjs --check): PASS')
  } catch (err) {
    console.error('[2/5] Brand icons (scripts/make-icon.mjs --check): FAIL')
    if (err && err.stderr) console.error(String(err.stderr).trim())
    process.exitCode = 1
    return
  }

  // 3. Packaging manifest & zero-bundled Tela/weights compliance audit
  const pkgAudit = checkPackagingManifest(DEFAULT_ROOT)
  console.log(
    `[3/5] Packaging manifest & zero-bundled Tela/weights audit: ${pkgAudit.ok ? 'PASS' : 'FAIL'} ` +
      `(scanned=${pkgAudit.scannedFiles} staged files, forbidden=${pkgAudit.forbiddenMatches.length}, ` +
      `includes=core.node+cli+ffmpeg-lgpl+fx-packages+tela-catalog.json)`
  )
  if (!pkgAudit.ok) {
    for (const msg of pkgAudit.errors) console.error(`      - ${msg}`)
    process.exitCode = 1
    return
  }

  // 4. Git working tree & signing/notarization credential preflight
  let gitDirtyCount = 0
  try {
    const out = execFileSync('git', ['status', '--short'], { cwd: DEFAULT_ROOT, encoding: 'utf-8' }).trim()
    gitDirtyCount = out ? out.split(/\r?\n/).filter(Boolean).length : 0
  } catch {
    gitDirtyCount = 0
  }
  console.log(`[4/5] Git worktree: ${gitDirtyCount === 0 ? 'CLEAN' : `${gitDirtyCount} uncommitted path(s)`}`)
  if (gitDirtyCount > 0 && !flags.dryRun && !flags.allowDirty && !flags.emitMetadata) {
    console.error('      Blocking release on dirty worktree (commit changes or pass --allow-dirty).')
    process.exitCode = 1
    return
  }

  const signReport = inspectSigningEnv(process.env, flags.platform)
  for (const p of signReport.checked) {
    const status = p.ready ? 'READY' : 'MISSING_CREDS'
    console.log(
      `      Signing [${p.platform}]: ${status}` +
        (p.present.length > 0 ? ` | present: ${p.present.join(', ')}` : '') +
        (p.missing.length > 0 ? ` | pending: ${p.missing.join(', ')}` : '')
    )
  }
  if (!signReport.allReady && !flags.dryRun && !flags.unsigned && !flags.emitMetadata) {
    console.error(
      '      Blocking unsigned release: required code-signing / notarization env vars missing (pass --unsigned to override).'
    )
    process.exitCode = 1
    return
  }

  // 5. SHA256SUMS.txt + latest.yml + Sparkle appcast.xml generation
  const releaseDate = new Date().toISOString()
  const distArtifacts = collectDistArtifacts(flags.distDir)

  if (flags.dryRun) {
    const sampleItems =
      distArtifacts.length > 0
        ? distArtifacts
        : [
            {
              filename: `DirectCut-${verCheck.version}-win-x64.exe`,
              os: 'windows',
              ...computeBufferDigests(Buffer.from(`dry-run-win-${verCheck.version}`))
            },
            {
              filename: `DirectCut-${verCheck.version}-mac-arm64.dmg`,
              os: 'macos',
              ...computeBufferDigests(Buffer.from(`dry-run-mac-${verCheck.version}`))
            },
            {
              filename: `DirectCut-${verCheck.version}-linux-x64.AppImage`,
              os: 'linux',
              ...computeBufferDigests(Buffer.from(`dry-run-linux-${verCheck.version}`))
            }
          ]
    const sums = buildSha256Sums(sampleItems)
    const yml = buildLatestYml({ version: verCheck.version, releaseDate, files: sampleItems })
    const xml = buildAppcastXml({
      version: verCheck.version,
      releaseDate,
      repoSlug: flags.repoSlug,
      items: sampleItems
    })
    const codegenScript = join(DEFAULT_ROOT, 'scripts', 'codegen-mcp-schema.mjs')
    try {
      const parityOut = execFileSync(process.execPath, [codegenScript, '--check'], {
        cwd: DEFAULT_ROOT,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim()
      console.log(`      MCP SSOT schema parity: PASS (${parityOut})`)
    } catch (err) {
      console.error('      MCP SSOT schema parity (scripts/codegen-mcp-schema.mjs --check): FAIL')
      if (err && err.stderr) console.error(String(err.stderr).trim())
      process.exitCode = 1
      return
    }
    console.log(
      `[5/5] Metadata preview (in-memory, zero repo writes): ` +
        `SHA256SUMS=${sampleItems.length} entries (${sums.length}B), latest.yml=${yml.length}B, appcast.xml=${xml.length}B`
    )
    console.log(`[DirectCut release.mjs] DRY-RUN OK (v${verCheck.version})`)
    return
  }

  if (flags.emitMetadata) {
    if (distArtifacts.length === 0) {
      console.log(`[5/5] No packaged installers found in ${flags.distDir}; skipped metadata emit.`)
      return
    }
    const sumsPath = join(flags.distDir, 'SHA256SUMS.txt')
    const appcastPath = join(flags.distDir, 'appcast.xml')
    writeFileSync(sumsPath, buildSha256Sums(distArtifacts), 'utf-8')
    writeFileSync(
      appcastPath,
      buildAppcastXml({
        version: verCheck.version,
        releaseDate,
        repoSlug: flags.repoSlug,
        items: distArtifacts
      }),
      'utf-8'
    )
    const latestYmlName = resolveLatestYmlFilename(flags.platform)
    const latestYmlPath = join(flags.distDir, latestYmlName)
    if (!existsSync(latestYmlPath)) {
      writeFileSync(latestYmlPath, buildLatestYml({ version: verCheck.version, releaseDate, files: distArtifacts }), 'utf-8')
    }
    console.log(
      `[5/5] Emitted SHA256SUMS.txt (${distArtifacts.length} files), ${latestYmlName} & appcast.xml in ${flags.distDir}`
    )
    return
  }

  console.log(`[5/5] Preflight passed for v${verCheck.version}. Ready for electron-builder packaging.`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  runMain()
}
