import type {
  CaseLibraryId,
  CaseLibraryItem,
  LoadCaseResult,
  OpenEditroomBridge
} from '../../../preload/index.d'

export type { CaseLibraryId, CaseLibraryItem, LoadCaseResult }

export type CaseLibraryCategory = CaseLibraryItem['category']

export function getCaseLibraryBridge(): Pick<OpenEditroomBridge, 'listCaseLibrary' | 'loadCaseTemplate'> | null {
  if (typeof window === 'undefined' || !window.openEditroom) return null
  return window.openEditroom
}

export function pickLocalizedCaseText(map: Record<string, string> | undefined, lang: string, fallback = ''): string {
  if (!map) return fallback
  return map[lang] || map['en'] || map['zh-CN'] || Object.values(map)[0] || fallback
}
