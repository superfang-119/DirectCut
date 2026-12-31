// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { app, shell } from 'electron'
import { createHash } from 'crypto'
import { spawn } from 'child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { basename, join } from 'path'

export type UpdaterState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'unsupported'
  | 'error'

export interface UpdaterStatus {
  state: UpdaterState
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  releaseUrl?: string
  downloadUrl?: string
  expectedSha512?: string
  progress?: number
  downloadedBytes?: number
  totalBytes?: number
  downloadedFile?: string
  checkedAt?: number
  error?: string
  autoCheck: boolean
  testOrDevMode: boolean
}

interface UpdaterPrefs {
  autoCheck: boolean
}

import { BRAND_NAME, BRAND_REPO_NAME, BRAND_REPO_OWNER, getBrandEnv, isBrandEnvTrue } from '../shared/brand'
import { MCP_SSOT_VERSION } from '../shared/mcpGeneratedCatalog'
import { assertUpdateDownloadAllowed } from './updatePolicy'

const GITHUB_OWNER = BRAND_REPO_OWNER
const GITHUB_REPO = BRAND_REPO_NAME

function isTestOrOfflineSafeMode(): boolean {
  if (isBrandEnvTrue('FORCE_UPDATER')) return false
  return isBrandEnvTrue('TEST_MODE') || isBrandEnvTrue('NO_QUIT_PROMPT') || !app.isPackaged
}

function parseSemver(v: string): [number, number, number] {
  const cleaned = String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10) || 0)
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseSemver(candidate)
  const b = parseSemver(current)
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true
    if (a[i] < b[i]) return false
  }
  return false
}

function platformManifestName(): string {
  if (process.platform === 'darwin') return 'latest-mac.yml'
  if (process.platform === 'linux') return 'latest-linux.yml'
  return 'latest.yml'
}

/**
 * Parses electron-updater latest*.yml (version, path, sha512) without external YAML deps.
 */
function parseLatestYml(yml: string): { version?: string; path?: string; sha512?: string } {
  const versionMatch = yml.match(/^version:\s*['"]?([^\s'"]+)['"]?/m)
  const pathMatch = yml.match(/^(?:path|\s*-\s*url):\s*['"]?([^\r\n'"]+)['"]?/m)
  const shaMatch = yml.match(/^(?:sha512|\s+sha512):\s*['"]?([A-Za-z0-9+/=]+)['"]?/m)
  return {
    version: versionMatch?.[1]?.trim(),
    path: pathMatch?.[1]?.trim(),
    sha512: shaMatch?.[1]?.trim()
  }
}

/**
 * Parses Sparkle appcast.xml (<enclosure sparkle:shortVersionString="..." url="..."/>) as secondary feed.
 */
function parseAppcastXml(xml: string): { version?: string; downloadUrl?: string; releaseNotes?: string } {
  const verMatch =
    xml.match(/sparkle:shortVersionString=["']([^"']+)["']/) ??
    xml.match(/<sparkle:shortVersionString>([^<]+)<\/sparkle:shortVersionString>/) ??
    xml.match(/sparkle:version=["']([^"']+)["']/)
  const urlMatch = xml.match(/<enclosure[^>]+url=["']([^"']+)["']/)
  const descMatch = xml.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/)
  return {
    version: verMatch?.[1]?.trim(),
    downloadUrl: urlMatch?.[1]?.trim(),
    releaseNotes: descMatch?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)
  }
}

export class DesktopUpdater {
  private status: UpdaterStatus
  private onStatusChanged: (status: UpdaterStatus) => void
  private checkingPromise: Promise<UpdaterStatus> | null = null
  private downloadAbort: AbortController | null = null

  constructor(onStatusChanged: (status: UpdaterStatus) => void) {
    this.onStatusChanged = onStatusChanged
    const prefs = this.loadPrefs()
    const currentVersion = this.resolveCurrentVersion()
    this.status = {
      state: 'idle',
      currentVersion,
      autoCheck: prefs.autoCheck,
      testOrDevMode: isTestOrOfflineSafeMode()
    }
  }

  private resolveCurrentVersion(): string {
    try {
      const v = app.getVersion()
      if (v && /^\d+\.\d+\.\d+/.test(v) && v !== '35.2.0') return v
    } catch {
      // ignore
    }
    return MCP_SSOT_VERSION
  }

  private prefsPath(): string {
    return join(app.getPath('userData'), 'updater-prefs.json')
  }

  private loadPrefs(): UpdaterPrefs {
    try {
      const p = this.prefsPath()
      if (existsSync(p)) {
        const raw = JSON.parse(readFileSync(p, 'utf-8')) as Partial<UpdaterPrefs>
        return { autoCheck: raw.autoCheck !== false }
      }
    } catch {
      // ignore
    }
    return { autoCheck: true }
  }

  private savePrefs(prefs: UpdaterPrefs): void {
    try {
      const p = this.prefsPath()
      const tmp = `${p}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(prefs, null, 2) + '\n', 'utf-8')
      renameSync(tmp, p)
    } catch {
      // ignore
    }
  }

  private emit(patch: Partial<UpdaterStatus>): UpdaterStatus {
    this.status = { ...this.status, ...patch }
    try {
      this.onStatusChanged({ ...this.status })
    } catch {
      // ignore closed window
    }
    return { ...this.status }
  }

  getStatus(): UpdaterStatus {
    return { ...this.status }
  }

  setAutoCheck(enabled: boolean): UpdaterStatus {
    this.savePrefs({ autoCheck: enabled })
    return this.emit({ autoCheck: enabled })
  }

  maybeCheckOnStartup(): void {
    if (!this.status.autoCheck || isTestOrOfflineSafeMode()) return
    setTimeout(() => {
      void this.checkForUpdates(false)
    }, 10_000)
  }

  async checkForUpdates(manual = true): Promise<UpdaterStatus> {
    if (this.checkingPromise) return this.checkingPromise
    const run = async (): Promise<UpdaterStatus> => {
      const safeMode = isTestOrOfflineSafeMode()
      if (safeMode) {
        return this.emit({
          state: 'not-available',
          latestVersion: this.status.currentVersion,
          checkedAt: Date.now(),
          error: undefined,
          testOrDevMode: true,
          releaseUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
        })
      }

      this.emit({ state: 'checking', error: undefined })
      const baseReleaseUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
      const manifestUrl = `${baseReleaseUrl}/latest/download/${platformManifestName()}`
      const appcastUrl = getBrandEnv('APPCAST_URL') || `${baseReleaseUrl}/latest/download/appcast.xml`

      const fetchText = async (url: string, timeoutMs = 8000): Promise<string | null> => {
        const ac = new AbortController()
        const timer = setTimeout(() => ac.abort(), timeoutMs)
        try {
          const resp = await fetch(url, {
            signal: ac.signal,
            headers: { 'User-Agent': `${BRAND_NAME}/${this.status.currentVersion}` }
          })
          if (!resp.ok) return null
          return await resp.text()
        } catch {
          return null
        } finally {
          clearTimeout(timer)
        }
      }

      try {
        let latestVersion: string | undefined
        let downloadUrl: string | undefined
        let expectedSha512: string | undefined
        let releaseNotes: string | undefined

        // 1. Primary: electron-updater latest*.yml
        const yml = await fetchText(manifestUrl)
        if (yml) {
          const parsed = parseLatestYml(yml)
          if (parsed.version) {
            latestVersion = parsed.version
            expectedSha512 = parsed.sha512
            if (parsed.path) {
              downloadUrl = /^https?:\/\//i.test(parsed.path)
                ? parsed.path
                : `${baseReleaseUrl}/latest/download/${encodeURIComponent(parsed.path)}`
            }
          }
        }

        // 2. Secondary: Sparkle appcast.xml feed
        if (!latestVersion) {
          const xml = await fetchText(appcastUrl)
          if (xml) {
            const parsed = parseAppcastXml(xml)
            latestVersion = parsed.version
            downloadUrl = parsed.downloadUrl
            releaseNotes = parsed.releaseNotes
          }
        }

        // 3. Fallback: GitHub Releases latest JSON API
        if (!latestVersion) {
          const apiText = await fetchText(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`)
          if (apiText) {
            const rel = JSON.parse(apiText) as {
              tag_name?: string
              body?: string
              html_url?: string
              assets?: Array<{ name?: string; browser_download_url?: string }>
            }
            latestVersion = rel.tag_name?.replace(/^v/i, '')
            releaseNotes = typeof rel.body === 'string' ? rel.body.slice(0, 600) : undefined
            const extPrefer =
              process.platform === 'win32'
                ? /-setup\.exe$/i
                : process.platform === 'darwin'
                  ? /\.dmg$/i
                  : /\.AppImage$/i
            const asset = rel.assets?.find((a) => a.name && extPrefer.test(a.name))
            downloadUrl = asset?.browser_download_url
          }
        }

        if (!latestVersion) {
          return this.emit({
            state: manual ? 'not-available' : 'idle',
            checkedAt: Date.now(),
            releaseUrl: baseReleaseUrl
          })
        }

        if (isNewerVersion(latestVersion, this.status.currentVersion)) {
          return this.emit({
            state: 'available',
            latestVersion,
            downloadUrl,
            expectedSha512,
            releaseNotes,
            releaseUrl: `${baseReleaseUrl}/tag/v${latestVersion}`,
            checkedAt: Date.now(),
            error: undefined
          })
        }

        return this.emit({
          state: 'not-available',
          latestVersion,
          checkedAt: Date.now(),
          releaseUrl: baseReleaseUrl,
          error: undefined
        })
      } catch (err) {
        return this.emit({
          state: 'error',
          checkedAt: Date.now(),
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    this.checkingPromise = run().finally(() => {
      this.checkingPromise = null
    })
    return this.checkingPromise
  }

  async downloadUpdate(): Promise<UpdaterStatus> {
    if (isTestOrOfflineSafeMode()) {
      return this.emit({ state: 'not-available', error: undefined })
    }
    const url = this.status.downloadUrl
    if (!url) {
      if (this.status.releaseUrl) void shell.openExternal(this.status.releaseUrl)
      return this.getStatus()
    }
    try {
      assertUpdateDownloadAllowed(url, this.status.expectedSha512)
    } catch (error) {
      return this.emit({ state: 'error', error: error instanceof Error ? error.message : String(error) })
    }

    this.downloadAbort?.abort()
    const ac = new AbortController()
    this.downloadAbort = ac
    this.emit({ state: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: 0, error: undefined })

    let tmpPath = ''
    try {
      const resp = await fetch(url, {
        signal: ac.signal,
        headers: { 'User-Agent': `${BRAND_NAME}/${this.status.currentVersion}` }
      })
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`)
      }
      const totalBytes = Number(resp.headers.get('content-length') || 0)
      const dir = join(app.getPath('userData'), 'Updates')
      mkdirSync(dir, { recursive: true })
      const rawName = decodeURIComponent(basename(new URL(url).pathname) || `${BRAND_NAME}-${this.status.latestVersion || 'update'}`)
      const targetPath = join(dir, rawName.replace(/[^a-zA-Z0-9._-]/g, '_'))
      tmpPath = `${targetPath}.part`

      const hash = createHash('sha512')
      const out = createWriteStream(tmpPath)
      const reader = resp.body.getReader()
      let downloadedBytes = 0
      let lastEmit = 0

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          const buf = Buffer.from(value)
          hash.update(buf)
          if (!out.write(buf)) {
            await new Promise<void>((res) => out.once('drain', res))
          }
          downloadedBytes += buf.byteLength
          const now = Date.now()
          if (now - lastEmit >= 120) {
            lastEmit = now
            this.emit({
              state: 'downloading',
              downloadedBytes,
              totalBytes,
              progress: totalBytes > 0 ? Math.min(0.99, downloadedBytes / totalBytes) : 0.5
            })
          }
        }
      } finally {
        await new Promise<void>((res) => out.end(res))
      }

      if (this.status.expectedSha512) {
        const actual = hash.digest('base64')
        if (actual !== this.status.expectedSha512) {
          throw new Error('SHA-512 checksum mismatch')
        }
      }

      renameSync(tmpPath, targetPath)
      return this.emit({
        state: 'downloaded',
        progress: 1,
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        downloadedFile: targetPath,
        error: undefined
      })
    } catch (err) {
      try {
        if (tmpPath && existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // ignore cleanup error
      }
      return this.emit({
        state: 'error',
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      if (this.downloadAbort === ac) this.downloadAbort = null
    }
  }

  installUpdate(): { ok: boolean; error?: string } {
    const file = this.status.downloadedFile
    if (!file || !existsSync(file)) {
      return { ok: false, error: 'No downloaded update package ready' }
    }
    try {
      if (process.platform === 'win32' && /\.exe$/i.test(file)) {
        const child = spawn(file, [], { detached: true, stdio: 'ignore' })
        child.unref()
        app.quit()
        return { ok: true }
      }
      void shell.openPath(file)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
}
