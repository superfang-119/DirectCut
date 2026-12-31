// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { randomUUID } from 'crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'fs'
import { basename, dirname, join } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { assertTelaShowcaseUrl, type TelaShowcaseVariant } from '../shared/telaShowcaseCatalog'

const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024
const MAX_REDIRECTS = 5

function assertDownloadHost(url: URL): void {
  const host = url.hostname.toLowerCase()
  const allowed = host === 'huggingface.co' || host.endsWith('.hf.co')
  if (url.protocol !== 'https:' || !allowed) throw new Error('Unsupported Tela showcase download host')
}

async function fetchWithSafeRedirects(input: string, fetchImpl: typeof fetch, maxBytes: number): Promise<Response> {
  let current = new URL(input)
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    assertDownloadHost(current)
    const response = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(30000) })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new Error(`Tela showcase redirect missing location (${response.status})`)
      current = new URL(location, current)
      continue
    }
    if (!response.ok) throw new Error(`Tela showcase download failed (HTTP ${response.status})`)
    const declaredBytes = Number(response.headers.get('content-length') || 0)
    if (declaredBytes > maxBytes) throw new Error(`Tela showcase file exceeds the configured byte limit (${maxBytes} bytes)`)
    return response
  }
  throw new Error('Too many Tela showcase redirects')
}

export interface TelaShowcaseDownloadOptions {
  maxBytes?: number
  fetchImpl?: typeof fetch
}

export async function downloadTelaShowcaseVariant(
  cacheRoot: string,
  variant: TelaShowcaseVariant,
  options: TelaShowcaseDownloadOptions = {}
): Promise<string> {
  assertTelaShowcaseUrl(variant.url)
  const fileName = basename(new URL(variant.url).pathname)
  if (!/\.(mp4|mov|mkv|webm|avi|m4v|png|jpe?g|wav|m4a)$/i.test(fileName)) {
    throw new Error(`Unsupported Tela showcase media extension: ${fileName}`)
  }
  const maxBytes = Math.max(1, Math.min(MAX_DOWNLOAD_BYTES, Math.floor(options.maxBytes ?? MAX_DOWNLOAD_BYTES)))
  const variantDir = variant.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'variant'
  const targetPath = join(cacheRoot, variantDir, fileName)
  mkdirSync(dirname(targetPath), { recursive: true })
  if (existsSync(targetPath)) {
    const cachedBytes = statSync(targetPath).size
    if (cachedBytes > 0 && cachedBytes <= maxBytes) return targetPath
  }
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.download`
  let bytes = 0
  try {
    const response = await fetchWithSafeRedirects(variant.url, options.fetchImpl ?? fetch, maxBytes)
    if (!response.body) throw new Error('Tela showcase response body is empty')
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.byteLength
        if (bytes > maxBytes) {
          callback(new Error(`Tela showcase download exceeds the configured byte limit (${maxBytes} bytes)`))
          return
        }
        callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as import('stream/web').ReadableStream),
      limiter,
      createWriteStream(tempPath, { flags: 'w' })
    )
    if (bytes <= 0) throw new Error('Tela showcase download is empty')
    renameSync(tempPath, targetPath)
    return targetPath
  } catch (error) {
    try {
      if (existsSync(tempPath)) unlinkSync(tempPath)
    } catch {
      // Preserve the original download error.
    }
    throw error
  }
}
