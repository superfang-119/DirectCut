// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface CapcutCryptoConfig {
  engineDir: string
  adapterPath: string
}

export interface CapcutCryptoConfigPatch {
  engineDir?: unknown
  adapterPath?: unknown
}

function cleanPathString(value: string): string {
  const trimmed = value.trim()
  if (trimmed.includes('\0') || trimmed.length > 4096) {
    throw new Error('Path contains invalid characters or is too long')
  }
  return trimmed
}

function normalizeOptionalPathField(value: unknown, fieldName: string): string {
  if (value === undefined) return ''
  if (typeof value !== 'string') throw new Error(`${fieldName} must be a string`)
  return cleanPathString(value)
}

export function normalizeCapcutCryptoConfig(raw: unknown): CapcutCryptoConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { engineDir: '', adapterPath: '' }
  const rec = raw as Record<string, unknown>
  const normField = (v: unknown): string => {
    if (typeof v !== 'string') return ''
    try { return cleanPathString(v) } catch { return '' }
  }
  return {
    engineDir: normField(rec.engineDir),
    adapterPath: normField(rec.adapterPath)
  }
}

export class CapcutCryptoConfigStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  getPath(): string {
    return this.filePath
  }

  load(): CapcutCryptoConfig {
    if (!existsSync(this.filePath)) return { engineDir: '', adapterPath: '' }
    try {
      const raw = readFileSync(this.filePath, 'utf-8')
      return normalizeCapcutCryptoConfig(JSON.parse(raw) as unknown)
    } catch {
      return { engineDir: '', adapterPath: '' }
    }
  }

  save(patch: CapcutCryptoConfigPatch): CapcutCryptoConfig {
    if (patch !== undefined && patch !== null && (typeof patch !== 'object' || Array.isArray(patch))) {
      throw new Error('Capcut crypto config patch must be an object')
    }
    const p = (patch || {}) as CapcutCryptoConfigPatch
    const current = this.load()
    const next: CapcutCryptoConfig = {
      engineDir: p.engineDir === undefined ? current.engineDir : normalizeOptionalPathField(p.engineDir, 'engineDir'),
      adapterPath: p.adapterPath === undefined ? current.adapterPath : normalizeOptionalPathField(p.adapterPath, 'adapterPath')
    }
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    try {
      writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8')
      renameSync(tmpPath, this.filePath)
    } finally {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // best-effort temp cleanup; original config already committed or untouched
      }
    }
    return next
  }
}

export function injectCapcutCryptoExportConfig(
  toolName: string,
  args: Record<string, unknown>,
  config: CapcutCryptoConfig,
  defaultAdapterPath = ''
): Record<string, unknown> {
  if (toolName !== 'export') return args
  const src = args && typeof args === 'object' ? args : {}
  const format = typeof src.format === 'string' ? src.format.trim().toLowerCase() : ''
  if (format !== 'capcut_draft') return src
  const out: Record<string, unknown> = { ...src }

  const hasEngineDir = Object.prototype.hasOwnProperty.call(src, 'engine_dir')
  if (!hasEngineDir && config.engineDir) out.engine_dir = config.engineDir

  const hasAdapterPath = Object.prototype.hasOwnProperty.call(src, 'adapter_path')
  if (!hasAdapterPath) {
    if (config.adapterPath) out.adapter_path = config.adapterPath
    else if (defaultAdapterPath) out.adapter_path = defaultAdapterPath
  }
  return out
}
