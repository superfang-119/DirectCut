#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')

function locateCli() {
  const exeName = process.platform === 'win32' ? 'directcut-cli.exe' : 'directcut-cli'
  const cands = [
    path.join(REPO_ROOT, 'native', 'build', 'cli', 'Release', exeName),
    path.join(REPO_ROOT, 'native', 'build', 'cli', exeName),
    path.join(REPO_ROOT, 'dist', 'win-unpacked', 'resources', 'native', exeName)
  ]
  for (const c of cands) {
    if (existsSync(c)) return c
  }
  throw new Error(`${exeName} not found; run pnpm build:native first`)
}

async function checkHttp(url) {
  const parsed = new URL(url)
  if (!parsed.searchParams.has('groups')) {
    parsed.searchParams.set('groups', 'all')
  }
  const targetUrl = parsed.toString()

  const post = async (body, overrideUrl = targetUrl) => {
    const r = await fetch(overrideUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    if (!r.ok) throw new Error(`HTTP ${r.status} on ${overrideUrl}`)
    return r.json()
  }

  const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
  const toolsAll = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { groups: 'all' } })
  const toolsEditPack = await post({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/list',
    params: { groups: 'edit,media,export,system' }
  })
  const resources = await post({ jsonrpc: '2.0', id: 4, method: 'resources/list' })
  const readEditor = await post({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'directcut://skills/editor' } })
  const readGroups = await post({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'directcut://tools/groups' } })
  const readDir = await post({ jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'directcut://skills/director' } })
  const readLegacyDir = await post({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'directstudio://skills/director' } })
  const readState = await post({ jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'directcut://project/current/state' } })
  const readCanvas = await post({ jsonrpc: '2.0', id: 10, method: 'resources/read', params: { uri: 'directstudio://project/current/canvas' } })

  verifyPayloads({
    init,
    toolsAll,
    toolsEditPack,
    resources,
    readEditor,
    readGroups,
    readDir,
    readLegacyDir,
    readState,
    readCanvas
  })
}

async function checkStdio(cliExe) {
  // Use an unused ephemeral port so stdio bridge answers handshake/tools/resources locally without interfering with any running desktop app
  const child = spawn(cliExe, ['--mcp', '--port', '47999', '--groups=all'], {
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const replies = new Map()
  let buf = ''

  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf-8')
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const ln of lines) {
      const t = ln.trim()
      if (!t) continue
      try {
        const j = JSON.parse(t)
        if (j && j.id !== undefined) replies.set(j.id, j)
      } catch {
        // ignore non-JSON line
      }
    }
  })

  const waitReply = (id, timeoutMs = 8000) =>
    new Promise((resolve, reject) => {
      const start = Date.now()
      const timer = setInterval(() => {
        if (replies.has(id)) {
          clearInterval(timer)
          resolve(replies.get(id))
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer)
          reject(new Error(`Timeout waiting for stdio MCP reply id=${id}`))
        }
      }, 20)
    })

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n')

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
    const init = await waitReply(1)
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    const toolsAll = await waitReply(2)

    send({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { groups: 'edit,media,export,system' } })
    const toolsEditPack = await waitReply(3)

    send({ jsonrpc: '2.0', id: 4, method: 'resources/list' })
    const resources = await waitReply(4)

    send({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'directcut://skills/editor' } })
    const readEditor = await waitReply(5)

    send({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'directcut://tools/groups' } })
    const readGroups = await waitReply(6)

    send({ jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'directcut://skills/director' } })
    const readDir = await waitReply(7)

    send({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'directstudio://skills/director' } })
    const readLegacyDir = await waitReply(8)

    send({ jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'directcut://project/current/state' } })
    const readState = await waitReply(9)

    send({ jsonrpc: '2.0', id: 10, method: 'resources/read', params: { uri: 'directstudio://project/current/canvas' } })
    const readCanvas = await waitReply(10)

    verifyPayloads({
      init,
      toolsAll,
      toolsEditPack,
      resources,
      readEditor,
      readGroups,
      readDir,
      readLegacyDir,
      readState,
      readCanvas
    })
  } finally {
    child.stdin.end()
    child.kill()
  }
}

function verifyPayloads({
  init,
  toolsAll,
  toolsEditPack,
  resources,
  readEditor,
  readGroups,
  readDir,
  readLegacyDir,
  readState,
  readCanvas
}) {
  if (init?.result?.serverInfo?.name !== 'DirectCut') {
    throw new Error(`Unexpected serverInfo: ${JSON.stringify(init)}`)
  }
  if (init?.result?.serverInfo?.version !== '3.1.0') {
    throw new Error(`Expected DirectCut version 3.1.0, got ${init?.result?.serverInfo?.version}`)
  }
  if (!init?.result?.capabilities?.resources) {
    throw new Error('Server initialize missing capabilities.resources')
  }
  if (init?.result?.capabilities?.tools?.listChanged !== true) {
    throw new Error('Server initialize missing capabilities.tools.listChanged=true')
  }
  const tCount = toolsAll?.result?.tools?.length || 0
  if (tCount !== 154) {
    throw new Error(`Expected 154 MCP tools with groups=all, got ${tCount}`)
  }
  const editPackCount = toolsEditPack?.result?.tools?.length || 0
  if (editPackCount !== 107) {
    throw new Error(`Expected 107 MCP tools for edit,media,export,system, got ${editPackCount}`)
  }
  const rList = resources?.result?.resources || []
  if (rList.length !== 9) {
    throw new Error(`Expected 9 MCP resources, got ${rList.length}`)
  }
  const editorText = readEditor?.result?.contents?.[0]?.text || ''
  if (!editorText.includes('studio_shots_to_timeline')) {
    throw new Error('Unexpected content for directcut://skills/editor')
  }
  const groupsJson = JSON.parse(readGroups?.result?.contents?.[0]?.text || '{}')
  if (groupsJson.total_tools !== 154 || groupsJson.total_aliases !== 14) {
    throw new Error(`Unexpected directcut://tools/groups payload: ${JSON.stringify(groupsJson)}`)
  }
  const dirText = readDir?.result?.contents?.[0]?.text || ''
  const legacyDirText = readLegacyDir?.result?.contents?.[0]?.text || ''
  if (!dirText.includes('CFG=1.0') || !legacyDirText.includes('CFG=1.0')) {
    throw new Error('Unexpected content for directcut/directstudio skills/director')
  }
  const stateJson = JSON.parse(readState?.result?.contents?.[0]?.text || '{}')
  if (!stateJson || typeof stateJson !== 'object') {
    throw new Error('Unexpected JSON for directcut://project/current/state')
  }
  const canvasJson = JSON.parse(readCanvas?.result?.contents?.[0]?.text || '{}')
  if (!canvasJson?.canvas || typeof canvasJson.canvas.revision !== 'number') {
    throw new Error('Unexpected JSON for directstudio://project/current/canvas')
  }
  console.log(`DIRECTCUT MCP CHECK PASS (${tCount} tools, 5 groups, ${rList.length} resources, 14 aliases)`)
}

const args = process.argv.slice(2)
const httpIdx = args.indexOf('--http')
const httpUrl = httpIdx >= 0 ? (args[httpIdx + 1] || 'http://127.0.0.1:47920/mcp?groups=all') : ''

if (httpUrl) {
  await checkHttp(httpUrl)
} else {
  await checkStdio(locateCli())
}
