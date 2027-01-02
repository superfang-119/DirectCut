#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { execSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DESKTOP = join(ROOT, 'apps', 'desktop')
const argv = process.argv.slice(2)
const iterationIdx = argv.indexOf('--iterations')
const ITERATIONS = iterationIdx >= 0 ? Math.max(8, Math.min(512, Number(argv[iterationIdx + 1]) || 64)) : 64
const concurrencyIdx = argv.indexOf('--concurrency')
const CONCURRENCY = concurrencyIdx >= 0 ? Math.max(2, Math.min(64, Number(argv[concurrencyIdx + 1]) || 16)) : 16
const executableIdx = argv.indexOf('--executable')
const EXECUTABLE = executableIdx >= 0 ? resolve(argv[executableIdx + 1] || '') : ''

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const sum = values.reduce((acc, value) => acc + value, 0)
  const pick = (fraction) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] || 0
  return {
    count: values.length,
    meanMs: Number((sum / Math.max(1, values.length)).toFixed(3)),
    p50Ms: Number(pick(0.5).toFixed(3)),
    p95Ms: Number(pick(0.95).toFixed(3)),
    maxMs: Number((sorted[sorted.length - 1] || 0).toFixed(3))
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close((error) => error ? reject(error) : resolvePort(port))
    })
  })
}

async function launchDesktop() {
  const electron = EXECUTABLE || join(DESKTOP, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
  if (!existsSync(electron) || (!EXECUTABLE && !existsSync(join(DESKTOP, 'out', 'main', 'index.js')))) {
    throw new Error('Build @directcut/desktop or provide --executable before running the MCP speed benchmark.')
  }
  const stamp = `${Date.now()}_${process.pid}`
  const userDataDir = join(tmpdir(), `directcut_mcp_speed_${stamp}`)
  const cacheDir = join(tmpdir(), `directcut_mcp_speed_cache_${stamp}`)
  mkdirSync(userDataDir, { recursive: true })
  mkdirSync(cacheDir, { recursive: true })
  const port = await freePort()
  const env = {
    ...process.env,
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1',
    DIRECTCUT_MCP_PORT: String(port),
    DIRECTCUT_CACHE_DIR: cacheDir,
    DIRECTCUT_TELA_CONFIG_PATH: 'none',
    DIRECTCUT_YUE2_CONFIG_PATH: 'none',
    DIRECTCUT_VOICE_CONFIG_PATH: 'none',
    DIRECTCUT_RENDER_TIMING_PATH: join(cacheDir, 'render_timing.json'),
    DIRECTCUT_SPENDING_CONFIG_PATH: join(cacheDir, 'spending.json'),
    DIRECTCUT_PROVIDERS_CONFIG_PATH: join(cacheDir, 'providers.json')
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(electron, [...(EXECUTABLE ? [] : ['.']), `--user-data-dir=${userDataDir}`], {
    cwd: DESKTOP,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let logs = ''
  const onData = (chunk) => { logs += chunk.toString('utf8') }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
  child.on('error', (error) => { logs += `\n${error.message}` })
  try {
    const expectedEndpoint = `http://127.0.0.1:${port}/mcp`
    const deadline = Date.now() + 30000
    let endpoint = ''
    while (!endpoint && Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Electron exited before MCP startup: ${child.exitCode ?? child.signalCode}\n${logs}`)
      }
      const match = logs.match(/MCP Server listening at (http:\/\/127\.0\.0\.1:\d+\/mcp)/)
      if (match) {
        endpoint = match[1]
        break
      }
      try {
        await fetch(expectedEndpoint, { method: 'GET', signal: AbortSignal.timeout(500) })
        endpoint = expectedEndpoint
        break
      } catch {
        await sleep(250)
      }
    }
    if (!endpoint) throw new Error(`MCP startup timeout: ${logs}`)
    await sleep(1200)
    return { child, endpoint, userDataDir, cacheDir }
  } catch (error) {
    await stopDesktop(child)
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    rmSync(cacheDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    throw error
  }
}

async function stopDesktop(child) {
  if (!child) return
  try {
    if (process.platform === 'win32' && child.pid) execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch {
    // Process already exited.
  }
  for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; ++attempt) await sleep(100)
}

async function runBenchmark(endpoint) {
  let nextId = 1
  let sessionId = ''
  async function post(method, params = {}, query = '') {
    const started = performance.now()
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    const response = await fetch(`${endpoint}${query}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
    })
    const sid = response.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const payload = await response.json()
    const elapsed = performance.now() - started
    assert.equal(response.status, 200, `${method} returned HTTP ${response.status}`)
    assert.ok(payload.result, `${method} returned no result: ${JSON.stringify(payload)}`)
    assert.notEqual(payload.result.isError, true, `${method} tool error: ${JSON.stringify(payload.result)}`)
    return { elapsed, payload }
  }
  const call = (name, args = {}) => post('tools/call', { name, arguments: args })

  const init = await post('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'DirectCut-MCP-Speed-Bench', version: '3.1.0' }
  })
  assert.equal(init.payload.result?.serverInfo?.name, 'DirectCut')
  assert.equal(init.payload.result?.serverInfo?.version, '3.1.0')
  await call('load_demo_media')
  await call('get_frame', { time: 0 })

  const sequential = {}
  const cases = [
    ['get_workspace_state', {}],
    ['get_project', {}],
    ['get_job_queue', {}],
    ['list_media', {}]
  ]
  for (const [name, args] of cases) {
    const samples = []
    for (let i = 0; i < ITERATIONS; ++i) samples.push((await call(name, args)).elapsed)
    sequential[name] = { ...stats(samples), callsPerSecond: Number((1000 / Math.max(0.001, stats(samples).meanMs)).toFixed(2)) }
  }
  for (const [label, query] of [['tools/list', ''], ['tools/list?compact=1', '?compact=1']]) {
    const samples = []
    for (let i = 0; i < Math.max(8, Math.floor(ITERATIONS / 4)); ++i) samples.push((await post('tools/list', {}, query)).elapsed)
    sequential[label] = { ...stats(samples), callsPerSecond: Number((1000 / Math.max(0.001, stats(samples).meanMs)).toFixed(2)) }
  }

  const concurrent = {}
  for (const name of ['get_workspace_state', 'get_project', 'get_job_queue']) {
    const samples = []
    const started = performance.now()
    for (let batch = 0; batch < Math.max(2, Math.floor(ITERATIONS / CONCURRENCY)); ++batch) {
      samples.push(...await Promise.all(Array.from({ length: CONCURRENCY }, () => call(name).then((result) => result.elapsed))))
    }
    const wallMs = performance.now() - started
    concurrent[name] = {
      ...stats(samples),
      wallMs: Number(wallMs.toFixed(3)),
      callsPerSecond: Number((samples.length * 1000 / Math.max(0.001, wallMs)).toFixed(2))
    }
  }

  async function measureHeadOfLine(readTool) {
    const heavySamples = []
    const readSamples = []
    const ratios = []
    for (let trial = 0; trial < 5; ++trial) {
      const heavyStarted = performance.now()
      const heavy = call('get_frame', { time: 0.2 })
      await new Promise((resolveImmediate) => setImmediate(resolveImmediate))
      const readStarted = performance.now()
      readSamples.push((await call(readTool)).elapsed)
      const readWallMs = performance.now() - readStarted
      await heavy
      const heavyMs = performance.now() - heavyStarted
      heavySamples.push(heavyMs)
      ratios.push(readWallMs / Math.max(0.001, heavyMs))
    }
    const heavyStats = stats(heavySamples)
    const readStats = stats(readSamples)
    return {
      heavyTool: 'get_frame',
      readTool,
      trials: 5,
      heavyMs: heavyStats.p50Ms,
      concurrentReadWallMs: readStats.p50Ms,
      concurrentReadDelayRatio: stats(ratios).p50Ms,
      heavy: heavyStats,
      reads: readStats
    }
  }
  const headOfLineByTool = {}
  for (const name of ['get_workspace_state', 'get_project', 'get_job_queue']) headOfLineByTool[name] = await measureHeadOfLine(name)
  return {
    iterations: ITERATIONS,
    concurrency: CONCURRENCY,
    sequential,
    concurrent,
    headOfLine: headOfLineByTool.get_workspace_state,
    headOfLineByTool
  }
}

let running = null
try {
  running = await launchDesktop()
  const result = await runBenchmark(running.endpoint)
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
} finally {
  if (running) {
    await stopDesktop(running.child)
    rmSync(running.userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    rmSync(running.cacheDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
  }
}
