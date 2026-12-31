// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { historyFilmFindingsText as formatFindings, type HistoryFinding } from '../../../shared/historyFilmModel.ts'
import { tStudio, type StudioTranslationKey, type UILanguage } from '../i18nStudio.ts'

export function historyFilmFindingsText(findings: HistoryFinding[], lang?: UILanguage): string {
  return formatFindings(findings, lang, (key) => tStudio(lang, key as StudioTranslationKey))
}
