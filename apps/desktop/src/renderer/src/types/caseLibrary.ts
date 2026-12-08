import type {
  CaseLibraryId,
  CaseLibraryItem,
  LoadCaseResult,
  DirectCutBridge
} from '../../../preload/index.d'

export type { CaseLibraryId, CaseLibraryItem, LoadCaseResult }

export type CaseLibraryCategory = CaseLibraryItem['category']

export function getCaseLibraryBridge(): Pick<DirectCutBridge, 'listCaseLibrary' | 'loadCaseTemplate'> | null {
  if (typeof window === 'undefined') return null
  return window.directCut ?? window.openEditroom ?? null
}

export function pickLocalizedCaseText(map: Record<string, string> | undefined, lang: string, fallback = ''): string {
  if (!map) return fallback
  return map[lang] || map['en'] || map['zh-CN'] || Object.values(map)[0] || fallback
}
