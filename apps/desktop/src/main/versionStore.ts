import { resolveSharedAiCacheRoot } from './modelManager'
import {
  FileVersionStore,
  computeProjectVersionKey,
  type DeleteVersionResult,
  type RestoreVersionResult,
  type SaveVersionResult,
  type VersionSnapshotKind,
  type VersionSnapshotMeta
} from '../shared/versionStoreHelpers'

export type {
  DeleteVersionResult,
  RestoreVersionResult,
  SaveVersionResult,
  VersionSnapshotKind,
  VersionSnapshotMeta
}
export { computeProjectVersionKey }

let singletonStore: FileVersionStore | null = null
let cachedRoot = ''

/**
 * Returns the shared DirectCut version store backed by `<ai_cache_root>/Versions/<projectKey>/`,
 * byte-compatible with native C++ MCP tool `#77 manage_versions`.
 */
export function getDesktopVersionStore(): FileVersionStore {
  const root = resolveSharedAiCacheRoot()
  if (!singletonStore || cachedRoot !== root) {
    cachedRoot = root
    singletonStore = new FileVersionStore(root)
  }
  return singletonStore
}
