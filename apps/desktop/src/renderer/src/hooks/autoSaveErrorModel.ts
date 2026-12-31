// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export interface AutoSaveErrorState {
  filePath: string
  message: string
  notifiedAt: number
}

function errorIdentity(message: string): string {
  return message.replace(/\.(dcut|room|cutplay)\.\d+\.\d+\.(?:[a-f0-9-]+\.)?tmp/gi, '.$1.<temporary>')
}

export function shouldNotifyAutoSaveError(
  previous: AutoSaveErrorState | null,
  next: AutoSaveErrorState,
  now: number
): boolean {
  if (!Number.isFinite(now)) return true
  if (!previous || previous.filePath !== next.filePath || errorIdentity(previous.message) !== errorIdentity(next.message)) return true
  return now - previous.notifiedAt >= 15_000
}

export async function settleAutoSaveOperation(
  operation: Promise<{ ok: boolean; savedAt?: number; error?: string } | undefined>,
  onSuccess: (savedAt: number | undefined) => void,
  onFailure: (error: unknown) => void
): Promise<void> {
  let result: { ok: boolean; savedAt?: number; error?: string } | undefined
  try {
    result = await operation
  } catch (error) {
    onFailure(error)
    return
  }
  if (!result?.ok) {
    onFailure(result?.error || 'Auto-save failed')
    return
  }
  onSuccess(result.savedAt)
}
