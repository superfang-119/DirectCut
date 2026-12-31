// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export function shouldClearDirtyAfterSave(versionAtStart: number, currentVersion: number): boolean {
  return versionAtStart === currentVersion
}

export function shouldAcceptSaveRevision(incoming: number | undefined, latest: number | undefined): boolean {
  return incoming === undefined || latest === undefined || incoming >= latest
}
