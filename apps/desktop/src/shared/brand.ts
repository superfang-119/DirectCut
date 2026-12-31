// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut shared brand constants & backward-compatible env / localStorage helpers.
 * Zero Electron / DOM runtime requirements so Node unit tests can import directly.
 */

export const BRAND_NAME = 'DirectCut'
export const BRAND_SLUG = 'directcut'
export const BRAND_APP_ID = 'app.directcut.desktop'
export const BRAND_REPO_OWNER = 'superfang-119'
export const BRAND_REPO_NAME = 'DirectCut'
export const BRAND_REPO_SLUG = `${BRAND_REPO_OWNER}/${BRAND_REPO_NAME}`
export const BRAND_MCP_BUILTIN_NAME = 'directcut-builtin'

export const PROJECT_FILE_EXTENSIONS = ['room', 'dcut', 'cutplay'] as const

/**
 * Reads `DIRECTCUT_<suffix>` from the environment.
 */
export function getBrandEnv(
  suffix: string,
  env: Readonly<Record<string, string | undefined>> = typeof process !== 'undefined' ? process.env : {}
): string | undefined {
  const clean = suffix.replace(/^DIRECTCUT_/, '')
  const primary = env[`DIRECTCUT_${clean}`]
  if (typeof primary === 'string' && primary.trim().length > 0) return primary.trim()
  return undefined
}

export function isBrandEnvTrue(
  suffix: string,
  env: Readonly<Record<string, string | undefined>> = typeof process !== 'undefined' ? process.env : {}
): boolean {
  const v = getBrandEnv(suffix, env)
  return v === '1' || v?.toLowerCase() === 'true'
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

/**
 * Reads `directcut.<key>` from storage (with optional explicit fallback key).
 */
export function readBrandStorage(
  directCutKey: string,
  legacyKey?: string,
  storage?: StorageLike | null
): string | null {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (window.localStorage as StorageLike | undefined)
        : undefined
  if (!store) return null
  try {
    const primary = store.getItem(directCutKey)
    if (primary !== null) return primary
    if (legacyKey && legacyKey !== directCutKey) {
      const legacyVal = store.getItem(legacyKey)
      if (legacyVal !== null) {
        try {
          store.setItem(directCutKey, legacyVal)
        } catch {
          // ignore write-back quota failure
        }
        return legacyVal
      }
    }
  } catch {
    // ignore storage errors
  }
  return null
}

export function writeBrandStorage(directCutKey: string, value: string, storage?: StorageLike | null): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (window.localStorage as StorageLike | undefined)
        : undefined
  if (!store) return
  try {
    store.setItem(directCutKey, value)
  } catch {
    // ignore storage errors
  }
}

export function removeBrandStorage(directCutKey: string, legacyKey?: string, storage?: StorageLike | null): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (window.localStorage as StorageLike | undefined)
        : undefined
  if (!store?.removeItem) return
  try {
    store.removeItem(directCutKey)
    if (legacyKey && legacyKey !== directCutKey) {
      store.removeItem(legacyKey)
    }
  } catch {
    // ignore storage errors
  }
}

export function isCapCutProjectFilePath(filePath: string): boolean {
  const normalized = String(filePath || '').trim().replace(/\\/g, '/').toLowerCase()
  const base = normalized.split('/').pop() || ''
  if (base === 'draft_content.json' || base === 'draft_info.json') return true
  return base.length > 9 && base.endsWith('.json.txt')
}

export function isSupportedProjectFilePath(filePath: string): boolean {
  return /\.(?:room|dcut|cutplay)$/i.test(String(filePath || '').trim()) || isCapCutProjectFilePath(filePath)
}
