// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export function assertUpdateDownloadAllowed(url: string, expectedSha512: string | undefined): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('Update download URL is invalid')
  }
  if (parsed.protocol !== 'https:') throw new Error('Update downloads require HTTPS')
  const digest = String(expectedSha512 || '').trim()
  if (!/^[A-Za-z0-9+/]{86}==$/.test(digest)) {
    throw new Error('A valid SHA-512 digest is required before downloading an update')
  }
}
