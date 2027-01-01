#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * Static file-size & monolithic-ratchet gate (`AGENTS.md` §1).
 *
 * Enforces hard line limits for newly created source files and a strict
 * "shrink-only" ratchet baseline for pre-existing oversized files:
 *   - `apps/desktop/src/**\/*.{ts,tsx,css}` : <= 800 lines
 *   - `native/**\/*.{cpp,hpp,h,c,wgsl}`     : <= 1,000 lines
 *   - `scripts/**\/*.{mjs,js}` & `*.test.*` : <= 800 lines
 *
 * Usage:
 *   node scripts/check-file-size.mjs                 # check against limits + ratchet baseline
 *   node scripts/check-file-size.mjs --verbose       # include per-category summary
 *   node scripts/check-file-size.mjs --shrink-baseline  # tighten baseline for reduced/removed files
 *   node scripts/check-file-size.mjs --write-baseline   # (re)initialize baseline JSON
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const baselinePath = path.join(__dirname, 'file-size-ratchet.json')

const args = new Set(process.argv.slice(2))
const verbose = args.has('--verbose')
const writeBaseline = args.has('--write-baseline')
const shrinkBaseline = args.has('--shrink-baseline')

const EXEMPT_FILES = new Set([
  'apps/desktop/src/shared/mcpGeneratedCatalog.ts',
  'apps/desktop/src/shared/telaShowcaseCatalog.ts',
  'native/mcp/include/directcut/mcp_generated_catalog.hpp',
  'native/mcp/src/mcp_schemas.cpp',
  'native/studio/include/directstudio/history_film_example.hpp'
])

const IGNORED_PREFIXES = [
  'prototypes/',
  'third_party/',
  'dist/',
  'out/',
  'samples/',
  'docs/',
  'outputs/',
  'test-artifacts/',
  '.superpowers/',
  'node_modules/',
  'native/build'
]

function classifyFile(relPath) {
  const norm = relPath.replace(/\\/g, '/')
  if (EXEMPT_FILES.has(norm)) return null
  if (IGNORED_PREFIXES.some((prefix) => norm.startsWith(prefix))) return null
  const ext = path.extname(norm).toLowerCase()

  if (norm.startsWith('scripts/') && (ext === '.mjs' || ext === '.js')) {
    return { kind: 'scripts', limit: 800 }
  }
  if (norm.startsWith('apps/desktop/src/')) {
    if (norm.includes('__tests__/') || /\.test\.(ts|tsx|mjs|js)$/.test(norm)) {
      if (ext === '.ts' || ext === '.tsx' || ext === '.mjs' || ext === '.js') {
        return { kind: 'tests', limit: 800 }
      }
    }
    if (ext === '.ts' || ext === '.tsx' || ext === '.css') {
      return { kind: ext === '.css' ? 'css' : 'frontend', limit: 800 }
    }
  }
  if (norm.startsWith('native/')) {
    if (ext === '.cpp' || ext === '.hpp' || ext === '.h' || ext === '.c' || ext === '.wgsl') {
      return { kind: 'native', limit: 1000 }
    }
  }
  return null
}

function listCandidateFiles() {
  const raw = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\\/g, '/'))
    .filter(Boolean)
}

function countLines(absPath) {
  const text = fs.readFileSync(absPath, 'utf8')
  if (text.length === 0) return 0
  return text.split(/\r?\n/).length
}

function loadBaseline() {
  if (!fs.existsSync(baselinePath)) return null
  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  return parsed && typeof parsed.files === 'object' && parsed.files !== null ? parsed.files : {}
}

function saveBaseline(filesMap) {
  const sorted = {}
  for (const key of Object.keys(filesMap).sort()) {
    sorted[key] = filesMap[key]
  }
  const payload = {
    schemaVersion: 1,
    policy: {
      frontend_ts_tsx_css: 800,
      native_cpp_hpp_wgsl: 1000,
      scripts_and_tests: 800
    },
    note: 'Ratchet baseline for pre-existing oversized files. Existing entries may only shrink; newly added files must obey hard limits.',
    files: sorted
  }
  fs.writeFileSync(baselinePath, JSON.stringify(payload, null, 2) + '\n', 'utf8')
}

function main() {
  const candidates = listCandidateFiles()
  const stats = { scanned: 0, byKind: {} }
  const currentOversized = {}
  const measured = new Map()

  for (const rel of candidates) {
    const rule = classifyFile(rel)
    if (!rule) continue
    const abs = path.join(repoRoot, rel)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue
    const lines = countLines(abs)
    stats.scanned++
    stats.byKind[rule.kind] = (stats.byKind[rule.kind] || 0) + 1
    measured.set(rel, { lines, ...rule })
    if (lines > rule.limit) {
      currentOversized[rel] = lines
    }
  }

  if (writeBaseline) {
    saveBaseline(currentOversized)
    console.log(
      `[check-file-size] Wrote ratchet baseline (${Object.keys(currentOversized).length} oversized files out of ${stats.scanned} scanned) -> ${path.relative(repoRoot, baselinePath)}`
    )
    return
  }

  const baseline = loadBaseline()
  if (!baseline) {
    console.error('[check-file-size] FAIL: missing scripts/file-size-ratchet.json. Run with --write-baseline first.')
    process.exit(1)
  }

  const newViolations = []
  const grewViolations = []
  const shrinkable = []

  for (const [rel, info] of measured.entries()) {
    const baseMax = baseline[rel]
    if (baseMax === undefined) {
      if (info.lines > info.limit) {
        newViolations.push({ rel, lines: info.lines, limit: info.limit, kind: info.kind })
      }
    } else if (info.lines > baseMax) {
      grewViolations.push({ rel, lines: info.lines, baseline: baseMax, delta: info.lines - baseMax })
    } else if (info.lines < baseMax) {
      shrinkable.push({ rel, lines: info.lines, baseline: baseMax, limit: info.limit })
    }
  }

  const removedFromRepo = Object.keys(baseline).filter((rel) => !measured.has(rel))

  if (shrinkBaseline) {
    if (newViolations.length > 0 || grewViolations.length > 0) {
      console.error('[check-file-size] FAIL: cannot shrink baseline while size violations exist.')
    } else {
      const next = { ...baseline }
      for (const rel of removedFromRepo) delete next[rel]
      for (const item of shrinkable) {
        if (item.lines <= item.limit) delete next[item.rel]
        else next[item.rel] = item.lines
      }
      saveBaseline(next)
      console.log(
        `[check-file-size] Tightened ratchet baseline: tightened=${shrinkable.length}, removed=${removedFromRepo.length}, remaining=${Object.keys(next).length}`
      )
      return
    }
  }

  if (verbose) {
    console.log(`[check-file-size] Scanned ${stats.scanned} files: ${JSON.stringify(stats.byKind)}`)
  }

  if (newViolations.length > 0) {
    console.error(`\n[check-file-size] NEW OVERSIZED FILES (${newViolations.length}) — split into smaller modules:`)
    for (const v of newViolations.sort((a, b) => b.lines - a.lines)) {
      console.error(`  - ${v.rel}: ${v.lines} lines (limit ${v.limit}, +${v.lines - v.limit})`)
    }
  }

  if (grewViolations.length > 0) {
    console.error(`\n[check-file-size] RATCHET VIOLATIONS (${grewViolations.length}) — pre-existing giant files must not grow:`)
    for (const v of grewViolations.sort((a, b) => b.delta - a.delta)) {
      console.error(`  - ${v.rel}: ${v.lines} lines (baseline ${v.baseline}, +${v.delta})`)
    }
  }

  if (newViolations.length > 0 || grewViolations.length > 0) {
    process.exit(1)
  }

  const shrinkHint =
    shrinkable.length > 0 || removedFromRepo.length > 0
      ? ` (${shrinkable.length} shrunk, ${removedFromRepo.length} removed — run --shrink-baseline to tighten)`
      : ''
  console.log(
    `[check-file-size] OK — scanned ${stats.scanned} files, 0 new oversized files, 0 ratchet regressions (legacy baseline: ${Object.keys(baseline).length})${shrinkHint}`
  )
}

main()
