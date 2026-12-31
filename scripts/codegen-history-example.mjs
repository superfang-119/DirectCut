#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'apps', 'desktop', 'src', 'shared', 'historyFilmExample.json')
const relativeOutputs = [
  join('native', 'build', 'studio', 'generated', 'history_film_example.hpp'),
  join('native', 'build-studio', 'studio', 'generated', 'history_film_example.hpp'),
  join('native', 'build-addon', 'studio', 'generated', 'history_film_example.hpp'),
  join('native', 'build-studio-addon', 'studio', 'generated', 'history_film_example.hpp')
]

function validateExample(example) {
  if (!example || typeof example !== 'object' || Array.isArray(example)) throw new Error('History example must be an object')
  for (const key of ['kind', 'title', 'aspectRatio', 'musicCulture', 'aiDisclosure']) {
    if (typeof example[key] !== 'string' || !example[key].trim()) throw new Error(`History example requires ${key}`)
  }
  if (!Number.isFinite(example.targetDurationSec)) throw new Error('History example requires numeric targetDurationSec')
  if (!Array.isArray(example.sources) || !Array.isArray(example.claims)) throw new Error('History example requires sources and claims arrays')
  if (!Array.isArray(example.scenes) || example.scenes.length !== 6) throw new Error('History example requires six scenes')
  const ids = new Set()
  for (const scene of example.scenes) {
    if (!scene || typeof scene.id !== 'string' || !scene.id || ids.has(scene.id)) throw new Error('History example scene IDs must be unique')
    ids.add(scene.id)
    for (const key of ['kind', 'role', 'title', 'text', 'visualPrompt', 'mood']) {
      if (typeof scene[key] !== 'string') throw new Error(`History scene ${scene.id} requires ${key}`)
    }
  }
}

export function renderHistoryExampleHeader(example) {
  validateExample(example)
  const payload = `${JSON.stringify(example, null, 2)}\n`
  if (payload.includes(')DC_HISTORY"')) throw new Error('History example contains the C++ raw-string delimiter')
  return `// Generated from apps/desktop/src/shared/historyFilmExample.json. Do not edit.\n#pragma once\n\nnamespace directstudio::generated {\ninline constexpr char history_film_example_json[] = R"DC_HISTORY(${payload})DC_HISTORY";\n}\n`
}

const args = process.argv.slice(2)
const check = args.includes('--check')
const outputIndex = args.indexOf('--output')
if (outputIndex >= 0 && !args[outputIndex + 1]) throw new Error('--output requires a path')
const explicitOutput = outputIndex >= 0 ? resolve(args[outputIndex + 1]) : null
const example = JSON.parse(readFileSync(source, 'utf8'))
const expected = renderHistoryExampleHeader(example)
const outputs = explicitOutput
  ? [explicitOutput]
  : check
    ? relativeOutputs.map((path) => join(root, path)).filter((path) => existsSync(path))
    : [join(root, relativeOutputs[0])]

if (check && explicitOutput && !existsSync(explicitOutput)) throw new Error(`Missing generated header: ${explicitOutput}`)
for (const output of outputs) {
  if (check) {
    const actual = readFileSync(output, 'utf8').replace(/\r\n/g, '\n')
    if (actual !== expected) throw new Error(`Out-of-date generated header: ${output}`)
  } else {
    mkdirSync(dirname(output), { recursive: true })
    if (!existsSync(output) || readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== expected) writeFileSync(output, expected, 'utf8')
  }
}

console.log(`HISTORY EXAMPLE ${check ? 'SYNC' : 'GENERATED'}: scenes=${example.scenes.length} artifacts=${outputs.length}`)
