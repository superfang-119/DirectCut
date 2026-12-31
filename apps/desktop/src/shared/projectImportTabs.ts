export interface ImportTabLike {
  id: string
  filePath: string
  sourceFilePath?: string
}

function normalizePathKey(p: string): string {
  if (!p) return ''
  const isWinStyle = p.includes('\\') || /^[a-zA-Z]:[\\/]/.test(p)
  return isWinStyle ? p.replace(/\//g, '\\').toLowerCase() : p
}

export function extractCachedImportReport(project: unknown): Record<string, unknown> | undefined {
  if (!project || typeof project !== 'object') return undefined
  const report = (project as { capcutImportReport?: unknown }).capcutImportReport
  return report && typeof report === 'object' ? (report as Record<string, unknown>) : undefined
}

export function findExistingImportTab(
  tabs: ImportTabLike[],
  filePath: string,
  sourceFilePath?: string
): ImportTabLike | undefined {
  const normSrc = normalizePathKey(sourceFilePath || '')
  const normFile = normalizePathKey(filePath || '')
  if (normSrc) {
    const bySrc = tabs.find((t) =>
      (t.sourceFilePath && normalizePathKey(t.sourceFilePath) === normSrc) ||
      (t.filePath && normalizePathKey(t.filePath) === normSrc)
    )
    if (bySrc) return bySrc
  }
  if (normFile) {
    return tabs.find((t) =>
      (t.filePath && normalizePathKey(t.filePath) === normFile) ||
      (t.sourceFilePath && normalizePathKey(t.sourceFilePath) === normFile)
    )
  }
  return undefined
}
