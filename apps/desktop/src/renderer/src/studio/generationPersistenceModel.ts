// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export function rememberVideoAssetImport(sweptPaths: Set<string>, filePath: string, imported: boolean): boolean {
  if (!imported) return false
  sweptPaths.add(filePath.toLowerCase())
  return true
}

export function shouldRemovePendingVideoJob(status: string, historyStored: boolean): boolean {
  if (status === 'failed' || status === 'cancelled') return true
  if (status === 'completed') return historyStored
  return false
}
