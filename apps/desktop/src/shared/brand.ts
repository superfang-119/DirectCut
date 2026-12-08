/**
 * DirectCut shared brand constants & backward-compatible env / localStorage helpers.
 * Zero Electron / DOM runtime requirements so Node unit tests can import directly.
 */

export const BRAND_NAME = 'DirectCut'
export const BRAND_SLUG = 'directcut'
export const BRAND_APP_ID = 'app.directcut.desktop'
export const BRAND_REPO_OWNER = 'superfang-119'
export const BRAND_REPO_NAME = 'OpenEditroom'
export const BRAND_REPO_SLUG = `${BRAND_REPO_OWNER}/${BRAND_REPO_NAME}`
export const BRAND_MCP_BUILTIN_NAME = 'directcut-builtin'

export const PROJECT_FILE_EXTENSIONS = ['room', 'dcut', 'cutplay'] as const

/**
 * Reads `DIRECTCUT_<suffix>` first, falling back to legacy `OPENEDITROOM_<suffix>`
 * when unset or empty for smooth migration.
 */
export function getBrandEnv(
  suffix: string,
  env: Readonly<Record<string, string | undefined>> = typeof process !== 'undefined' ? process.env : {}
): string | undefined {
  const clean = suffix.replace(/^(?:DIRECTCUT_|OPENEDITROOM_)/, '')
  const primary = env[`DIRECTCUT_${clean}`]
  if (typeof primary === 'string' && primary.trim().length > 0) return primary.trim()
  const legacy = env[`OPENEDITROOM_${clean}`]
  if (typeof legacy === 'string' && legacy.trim().length > 0) return legacy.trim()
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
 * Reads `directcut.<key>` from storage, falling back to legacy `openeditroom.<key>`
 * and opportunistically migrating the value forward on hit.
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
    const fallbackKey = legacyKey ?? directCutKey.replace(/^directcut\./, 'openeditroom.')
    if (fallbackKey !== directCutKey) {
      const legacyVal = store.getItem(fallbackKey)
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
    const fallbackKey = legacyKey ?? directCutKey.replace(/^directcut\./, 'openeditroom.')
    if (fallbackKey !== directCutKey) {
      store.removeItem(fallbackKey)
    }
  } catch {
    // ignore storage errors
  }
}

export function isSupportedProjectFilePath(filePath: string): boolean {
  return /\.(?:room|dcut|cutplay)$/i.test(String(filePath || '').trim())
}
