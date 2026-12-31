import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ProjectSyncGate } from '../projectSyncGate.ts'
import { ProjectSyncCoordinator, flushNativeSyncBeforeExport, registerNativeSyncFlusher } from '../../shared/projectSyncCoordinator.ts'
import { findExistingImportTab } from '../../shared/projectImportTabs.ts'
import { isCapCutProjectFilePath, isSupportedProjectFilePath } from '../../shared/brand.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('DC-F32 Task 11 desktop sync gate and CapCut tab identity', () => {
  it('brand path matching supports .json.txt drafts like C++ is_capcut_project_path', () => {
    assert.equal(isCapCutProjectFilePath('D:/Drafts/a/draft_content.json.txt'), true)
    assert.equal(isCapCutProjectFilePath('D:\\Drafts\\a\\DRAFT_INFO.JSON.TXT'), true)
    assert.equal(isCapCutProjectFilePath('D:/Drafts/a/other.json.txt'), true)
    assert.equal(isCapCutProjectFilePath('D:/Drafts/a/draft_content.json'), true)
    assert.equal(isCapCutProjectFilePath('D:/Drafts/a/random.json'), false)
    assert.equal(isSupportedProjectFilePath('D:/Drafts/a/draft_content.json.txt'), true)
  })

  it('main sync gate serializes overlapping sync tasks in FIFO order and waits in-flight sync before tool dispatch', async () => {
    const gate = new ProjectSyncGate()
    const order: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => { releaseFirst = r })
    const p1 = gate.enqueueSync(async () => {
      order.push('start1')
      await firstGate
      order.push('end1')
      return 'r1'
    })
    const p2 = gate.enqueueSync(async () => {
      order.push('start2')
      order.push('end2')
      return 'r2'
    })
    let toolRan = false
    const exportPromise = gate.waitForIdle().then(() => {
      toolRan = true
      order.push('export')
    })
    await sleep(20)
    assert.equal(toolRan, false, 'export must wait while sync1 is still running')
    releaseFirst()
    const [r1, r2] = await Promise.all([p1, p2, exportPromise])
    assert.equal(r1, 'r1')
    assert.equal(r2, 'r2')
    assert.deepEqual(order, ['start1', 'end1', 'start2', 'end2', 'export'])
  })

  it('main sync gate propagates failed sync to waitForIdle and advances completedSeq only on success', async () => {
    const gate = new ProjectSyncGate()
    await assert.rejects(gate.enqueueSync(async () => { throw new Error('boom') }), /boom/)
    await assert.rejects(gate.waitForIdle(), /boom/)
    assert.equal(gate.getState().completedSeq, 0)
    assert.ok(gate.getState().latestSeq >= 1)
  })

  it('renderer coordinator flush awaits in-flight sync even when triggered again before completion and clears stale throttle seq', async () => {
    const coord = new ProjectSyncCoordinator()
    let seq = 1
    let sentCalls = 0
    let release1!: () => void
    const gate1 = new Promise<void>((r) => { release1 = r })
    const completedMarks: number[] = []
    const send = async (_json: string) => {
      sentCalls += 1
      if (sentCalls === 1) await gate1
    }
    const makePayload = () => ({ json: JSON.stringify({ seq }), title: 't', filePath: '' })
    const f1 = coord.flush(() => seq, makePayload, send, (s) => completedMarks.push(s))
    await sleep(5)
    assert.equal(coord.completedSeq, 0, 'completedSeq must not advance before syncProject resolves')
    seq = 2
    const f2 = coord.flush(() => seq, makePayload, send, (s) => completedMarks.push(s))
    let f2Done = false
    void f2.then(() => { f2Done = true })
    await sleep(10)
    assert.equal(f2Done, false, 'second flush must await first in-flight sync instead of returning early')
    release1()
    await Promise.all([f1, f2])
    assert.equal(f2Done, true)
    assert.ok(sentCalls >= 2, 'latest seq 2 payload must be sent after seq 1 finishes')
    assert.ok(completedMarks[completedMarks.length - 1] >= 2)
  })

  it('flushNativeSyncBeforeExport delegates to registered renderer flusher', async () => {
    let called = 0
    registerNativeSyncFlusher(async () => { called += 1 })
    await flushNativeSyncBeforeExport()
    registerNativeSyncFlusher(null)
    assert.equal(called, 1)
  })

  it('import tab dedupe uses sourceFilePath for imported drafts while keeping filePath empty for save safety', () => {
    const tabs = [
      { id: 't1', filePath: '', sourceFilePath: 'D:\\Drafts\\A\\draft_content.json' },
      { id: 't2', filePath: '', sourceFilePath: 'D:\\Drafts\\B\\draft_content.json' },
      { id: 't3', filePath: '', sourceFilePath: undefined }
    ]
    assert.equal(findExistingImportTab(tabs, 'D:\\Drafts\\A\\draft_content.json', 'D:\\Drafts\\A\\draft_content.json')?.id, 't1')
    assert.equal(findExistingImportTab(tabs, '', 'D:\\Drafts\\B\\draft_content.json')?.id, 't2')
    assert.equal(findExistingImportTab(tabs, '', undefined), undefined)
    assert.equal(findExistingImportTab(tabs, 'D:\\Drafts\\A\\draft_content.json')?.id, 't1')
    assert.equal(findExistingImportTab(tabs, 'D:\\Other\\C\\draft_content.json')?.id, undefined)
  })
})

describe('DC-F32 Task 12 sync failure propagation and export abort', () => {
  it('ProjectSyncCoordinator does not advance completedSeq on send false or reject, propagates error and allows retry', async () => {
    const coord = new ProjectSyncCoordinator()
    let seq = 1
    const completedMarks: number[] = []
    const flushOnce = (sender: (json: string) => Promise<unknown>) =>
      coord.flush(() => seq, () => ({ json: '{}', title: 't', filePath: '' }), sender, (s) => completedMarks.push(s))

    await assert.rejects(flushOnce(async () => false))
    assert.equal(coord.completedSeq, 0)
    assert.deepEqual(completedMarks, [])

    await assert.rejects(flushOnce(async () => { throw new Error('sync ipc failed') }), /sync ipc failed/)
    assert.equal(coord.completedSeq, 0)
    assert.deepEqual(completedMarks, [])

    let retried = false
    await flushOnce(async () => { retried = true; return true })
    assert.equal(retried, true)
    assert.equal(coord.completedSeq, 1)
    assert.deepEqual(completedMarks, [1])
  })

  it('ProjectSyncGate advances completedSeq only on success, records failures and waitForIdle does not swallow export-blocking failure', async () => {
    const gate = new ProjectSyncGate()
    await assert.rejects(gate.enqueueSync(async () => { throw new Error('gate boom') }), /gate boom/)
    assert.equal(gate.getState().completedSeq, 0)
    await assert.rejects(gate.waitForIdle(), /gate boom/)

    let laterRan = false
    const later = await gate.enqueueSync(async () => { laterRan = true; return 'next-ok' })
    assert.equal(laterRan, true)
    assert.equal(later, 'next-ok')
    await gate.waitForIdle()
    assert.equal(gate.getState().completedSeq, gate.getState().latestSeq)

    const gate2 = new ProjectSyncGate()
    await assert.rejects(gate2.enqueueSync(async () => false))
    assert.equal(gate2.getState().completedSeq, 0)
    await assert.rejects(gate2.waitForIdle())
  })

  it('Export flow aborts runExport and reports error message when sync flush rejects', async () => {
    const mod = await import('../../shared/projectSyncCoordinator.ts') as unknown as {
      runExportWithSyncGate?: (opts: {
        flushSync: () => Promise<void>
        runExport: () => Promise<unknown>
        onSyncFailure: (message: string) => void
      }) => Promise<{ ok: boolean; error?: string }>
    }
    assert.equal(typeof mod.runExportWithSyncGate, 'function')
    let exportCalled = false
    const shownErrors: string[] = []
    const r1 = await mod.runExportWithSyncGate!({
      flushSync: async () => { throw new Error('sync failed 42') },
      runExport: async () => { exportCalled = true },
      onSyncFailure: (msg) => shownErrors.push(msg)
    })
    assert.equal(r1.ok, false)
    assert.equal(exportCalled, false)
    assert.equal(shownErrors.length, 1)
    assert.ok(shownErrors[0].includes('sync failed 42'))

    const r2 = await mod.runExportWithSyncGate!({
      flushSync: async () => {},
      runExport: async () => { exportCalled = true },
      onSyncFailure: (msg) => shownErrors.push(msg)
    })
    assert.equal(r2.ok, true)
    assert.equal(exportCalled, true)
  })

  it('extractCachedImportReport reads capcutImportReport bag from tab project without network/disk', async () => {
    const { extractCachedImportReport } = await import('../../shared/projectImportTabs.ts')
    const proj = { clips: [], capcutImportReport: { sourceFormat: 'capcut_draft', warnings: [{ code: 'w' }] } }
    assert.deepEqual(extractCachedImportReport(proj), proj.capcutImportReport)
    assert.equal(extractCachedImportReport({}), undefined)
    assert.equal(extractCachedImportReport(null), undefined)
  })
})

describe('DC-F32 Task 12 gate drain-only mode for non-model-dependent commands', () => {
  it('waitForIdle({ propagateFailure: false }) waits for chain settle without rethrowing prior failure and later work continues', async () => {
    const g = new ProjectSyncGate()
    await assert.rejects(g.enqueueSync(async () => { throw new Error('prior failure') }))
    await g.waitForIdle({ propagateFailure: false })
    await g.enqueueSync(async () => 'after')
    await g.waitForIdle({ propagateFailure: false })
  })
})

describe('DC-F32 Task 12 main-process gate wiring guards', () => {
  it('studioBridge.runNative awaits projectSyncGate before dispatch and versions direct sync goes through gate (order-based, no fixed slice)', async () => {
    const { readFileSync } = await import('node:fs')
    const studioSrc = readFileSync(new URL('../studio/studioBridge.ts', import.meta.url), 'utf8')
    const runNativeIdx = studioSrc.indexOf('const runNative = async')
    assert.ok(runNativeIdx >= 0)
    const waitIdx = studioSrc.indexOf('await projectSyncGate.waitForIdle(', runNativeIdx)
    const dispatchIdx = studioSrc.indexOf('addon.mcpDispatch', runNativeIdx)
    assert.ok(waitIdx > runNativeIdx && dispatchIdx > waitIdx, `runNativeIdx=${runNativeIdx} waitIdx=${waitIdx} dispatchIdx=${dispatchIdx}`)

    const mainSrc = readFileSync(new URL('../index.ts', import.meta.url), 'utf8')
    const verReqIdx = mainSrc.indexOf('const verReq = JSON.stringify(')
    assert.ok(verReqIdx > 0)
    const enqueueIdx = mainSrc.lastIndexOf('projectSyncGate.enqueueSync(', verReqIdx)
    const asyncCallIdx = mainSrc.indexOf('.setProjectJsonAsync(', enqueueIdx)
    const syncCallIdx = mainSrc.indexOf('addon.setProjectJson(', enqueueIdx)
    assert.ok(enqueueIdx > 0 && enqueueIdx < asyncCallIdx && asyncCallIdx < verReqIdx, `enqueue=${enqueueIdx} asyncCall=${asyncCallIdx} verReq=${verReqIdx}`)
    assert.ok(syncCallIdx < 0 || syncCallIdx < verReqIdx)
  })

  it('mcpServer.ts execDispatch waits on projectSyncGate with open_project drain-only parity', async () => {
    const { readFileSync } = await import('node:fs')
    const mcpSrc = readFileSync(new URL('../mcpServer.ts', import.meta.url), 'utf8')
    const execIdx = mcpSrc.indexOf('const execDispatch = async')
    assert.ok(execIdx >= 0)
    const endIdx = mcpSrc.indexOf('const needsGpuLock', execIdx)
    const block = mcpSrc.slice(execIdx, endIdx > execIdx ? endIdx : undefined)
    assert.match(block, /projectSyncGate\.waitForIdle\(\{\s*propagateFailure:\s*toolName\s*!==\s*'open_project'\s*\}\)/)
  })

  it('App.tsx two background void flushSyncProjectToNative calls catch rejections without swallowing explicit export flush errors', async () => {
    const { readFileSync } = await import('node:fs')
    const appSrc = readFileSync(new URL('../../renderer/src/App.tsx', import.meta.url), 'utf8')
    const bgMatches = appSrc.match(/void flushSyncProjectToNative\(\)\.catch\(\(\) => undefined\)/g) || []
    assert.ok(bgMatches.length >= 2, `expected >=2 background catch flush calls, got ${bgMatches.length}`)
    assert.equal(/void flushSyncProjectToNative\(\);/.test(appSrc), false, 'no bare void flushSyncProjectToNative() left')
    assert.ok(appSrc.includes('await flushSyncProjectToNative()'), 'explicit awaited flush calls remain unswallowed')
  })
})

describe('DC-F32 Task 12 follow-up: onlyIfPristine queued check and pristine false skip handling', () => {
  it('enqueueRendererProjectSync evaluates onlyIfPristine inside queued Gate task and returns outer false on benign skip', async () => {
    const mod = await import('../projectSyncGate.ts') as unknown as {
      enqueueRendererProjectSync?: (
        gate: ProjectSyncGate,
        args: { roomJson: string; title?: string; filePath?: string; onlyIfPristine?: boolean },
        deps: {
          ensureAddon: () => Promise<{ setProjectJsonAsync?: (j: string, t?: string, p?: string) => Promise<boolean>; setProjectJson: (j: string, t?: string, p?: string) => boolean } | null>
          isNativeProjectPristine: () => boolean
          markTouched: () => void
        }
      ) => Promise<boolean>
    }
    assert.equal(typeof mod.enqueueRendererProjectSync, 'function')
    const gate = new ProjectSyncGate()
    let releaseBlocker!: () => void
    const blocker = new Promise<void>((r) => { releaseBlocker = r })
    await gate.enqueueSync(async () => {
      // occupy the queue so the next sync must wait in chain before its body runs
      return true
    })
    const slowFirst = gate.enqueueSync(async () => { await blocker; return true })
    void slowFirst
    let pristine = true
    let setProjectCalls = 0
    const deps = {
      ensureAddon: async () => ({
        setProjectJson: () => { setProjectCalls += 1; return true },
        setProjectJsonAsync: async () => { setProjectCalls += 1; return true }
      }),
      isNativeProjectPristine: () => pristine,
      markTouched: () => {}
    }
    const pendingSkip = mod.enqueueRendererProjectSync!(gate, { roomJson: '{"stale":1}', onlyIfPristine: true }, deps)
    // State changes while second sync is queued behind blocker: check MUST happen inside queued task body.
    pristine = false
    releaseBlocker()
    const outerResult = await pendingSkip
    assert.equal(outerResult, false, 'IPC outer result must be false for renderer pristine branch')
    assert.equal(setProjectCalls, 0, 'stale snapshot must NOT be written after state changed while queued')
    await gate.waitForIdle()
    assert.equal(gate.getState().completedSeq, gate.getState().latestSeq, 'benign {skipped:true} is success marker and does not record failure or block completedSeq')

    // Real sync failure inside helper still propagates and marks Gate failure until recovered
    const failingGate = new ProjectSyncGate()
    await assert.rejects(mod.enqueueRendererProjectSync!(failingGate, { roomJson: '{"a":1}' }, {
      ...deps,
      ensureAddon: async () => ({ setProjectJson: () => false, setProjectJsonAsync: async () => false })
    }))
    assert.equal(failingGate.getState().completedSeq, 0)
    await assert.rejects(failingGate.waitForIdle())
  })

  it('Coordinator syncPristine treats send false as benign skip (no throw, no completed advance) while normal flush rejects on false', async () => {
    const coord = new ProjectSyncCoordinator()
    const completedMarks: number[] = []
    await coord.syncPristine(
      () => 0,
      () => ({ json: '{}', title: 't', filePath: '' }),
      async () => false,
      (s) => completedMarks.push(s)
    )
    assert.equal(coord.completedSeq, 0)
    await assert.rejects(
      coord.flush(() => 1, () => ({ json: '{}', title: 't', filePath: '' }), async () => false, (s) => completedMarks.push(s))
    )
    assert.equal(coord.completedSeq, 0)
    assert.deepEqual(completedMarks, [])
  })
})

describe('DC-F32 encrypted capcut export config and main-process injection', () => {
  it('CapcutCryptoConfigStore persists engineDir/adapterPath atomically as pure local JSON and handles corrupt/non-string input safely', async () => {
    const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const mod = await import('../capcutCryptoConfig.ts') as unknown as {
      CapcutCryptoConfigStore: new (p: string) => {
        getPath(): string
        load(): { engineDir: string; adapterPath: string }
        save(patch: { engineDir?: unknown; adapterPath?: unknown }): { engineDir: string; adapterPath: string }
      }
    }
    const dir = mkdtempSync(join(tmpdir(), 'dc-capcut-crypto-cfg-'))
    try {
      const file = join(dir, 'nested', 'capcut-crypto.json')
      const store = new mod.CapcutCryptoConfigStore(file)
      assert.equal(store.getPath(), file)
      assert.deepEqual(store.load(), { engineDir: '', adapterPath: '' })
      assert.equal(existsSync(file), false, 'load on missing file must not write anything')

      const saved1 = store.save({ engineDir: '/fake/engine dir 5.9' })
      assert.deepEqual(saved1, { engineDir: '/fake/engine dir 5.9', adapterPath: '' })
      const raw1 = readFileSync(file, 'utf-8')
      assert.deepEqual(JSON.parse(raw1), { engineDir: '/fake/engine dir 5.9', adapterPath: '' })
      assert.deepEqual(Object.keys(JSON.parse(raw1)).sort(), ['adapterPath', 'engineDir'])

      const saved2 = store.save({ adapterPath: '/fake/adapter/jy-draftc.exe' })
      assert.deepEqual(saved2, { engineDir: '/fake/engine dir 5.9', adapterPath: '/fake/adapter/jy-draftc.exe' })
      assert.equal(readdirSync(join(dir, 'nested')).filter((n) => n.endsWith('.tmp') || n.includes('.tmp')).length, 0, 'no temp file residue after atomic rename')

      assert.throws(() => store.save({ engineDir: 123 }), /engineDir/)
      assert.throws(() => store.save({ adapterPath: { x: 1 } }), /adapterPath/)
      assert.deepEqual(store.load(), saved2, 'failed validation must leave stored config unchanged')

      writeFileSync(file, '{broken json', 'utf-8')
      assert.deepEqual(store.load(), { engineDir: '', adapterPath: '' })
      assert.deepEqual(store.save({ engineDir: '/recovered' }), { engineDir: '/recovered', adapterPath: '' })

      store.save({ engineDir: '/fake/engine dir 5.9' })
      const s2 = store.save({ engineDir: '   ' })
      assert.equal(s2.engineDir, '', 'whitespace-only path normalizes to empty string')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('injectCapcutCryptoExportConfig injects only capcut_draft with precedence explicit args > config > default adapter and leaves plaintext default untouched', async () => {
    const mod = await import('../capcutCryptoConfig.ts') as unknown as {
      injectCapcutCryptoExportConfig: (
        toolName: string,
        args: Record<string, unknown>,
        config: { engineDir: string; adapterPath: string },
        defaultAdapterPath?: string
      ) => Record<string, unknown>
    }
    const cfg = { engineDir: '/cfg/engine', adapterPath: '' }
    const nonCap = mod.injectCapcutCryptoExportConfig('export', { format: 'mp4' }, cfg, '/def/adapter.exe')
    assert.deepEqual(nonCap, { format: 'mp4' })
    const otherTool = mod.injectCapcutCryptoExportConfig('open_project', { format: 'capcut_draft' }, cfg, '/def/adapter.exe')
    assert.deepEqual(otherTool, { format: 'capcut_draft' })

    const orig = { format: 'capcut_draft', output_encryption: 'encrypted', output_path: '/out/a' }
    const injected = mod.injectCapcutCryptoExportConfig('export', orig, cfg, '/res/jy-draftc.exe')
    assert.deepEqual(injected, {
      format: 'capcut_draft', output_encryption: 'encrypted', output_path: '/out/a',
      engine_dir: '/cfg/engine', adapter_path: '/res/jy-draftc.exe'
    })
    assert.equal('engine_dir' in orig, false, 'original args object must not be mutated')
    const plainInj = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft' }, { engineDir: '', adapterPath: '' })
    assert.equal('output_encryption' in plainInj, false)
    assert.equal('engine_dir' in plainInj, false)

    const explicit = mod.injectCapcutCryptoExportConfig('export', { format: 'CAPCUT_DRAFT', engine_dir: '/explicit/eng', adapter_path: '/explicit/ad' }, { engineDir: '/cfg/eng', adapterPath: '/cfg/ad' }, '/def/ad')
    assert.equal(explicit.engine_dir, '/explicit/eng')
    assert.equal(explicit.adapter_path, '/explicit/ad')
    const cfgAdapter = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft' }, { engineDir: '', adapterPath: '/cfg/ad' }, '/def/ad')
    assert.equal(cfgAdapter.adapter_path, '/cfg/ad')
    assert.equal('engine_dir' in cfgAdapter, false, 'empty engineDir must not override native env auto-resolution')

    // Review item 1: property-presence injection, explicit empty/whitespace/number must pass through untouched.
    const fullCfg = { engineDir: '/cfg/eng', adapterPath: '/cfg/ad' }
    const explicitEmptyEngine = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', engine_dir: '' }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.ok(Object.prototype.hasOwnProperty.call(explicitEmptyEngine, 'engine_dir') && explicitEmptyEngine.engine_dir === '', 'explicit engine_dir empty string must be preserved')
    assert.equal(explicitEmptyEngine.adapter_path, '/cfg/ad', 'adapter_path still injected when absent')
    const explicitWsEngine = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', engine_dir: '   ' }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.equal(explicitWsEngine.engine_dir, '   ', 'whitespace-only explicit engine_dir must be preserved verbatim')
    const explicitNumEngine = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', engine_dir: 123 }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.equal(explicitNumEngine.engine_dir, 123, 'numeric explicit engine_dir must be preserved verbatim')
    const explicitEmptyAdapter = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', adapter_path: '' }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.ok(Object.prototype.hasOwnProperty.call(explicitEmptyAdapter, 'adapter_path') && explicitEmptyAdapter.adapter_path === '', 'explicit adapter_path empty string must not be replaced by config or default')
    assert.equal(explicitEmptyAdapter.engine_dir, '/cfg/eng')
    const explicitNumAdapter = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', adapter_path: 123 }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.equal(explicitNumAdapter.adapter_path, 123, 'numeric explicit adapter_path must be preserved verbatim')
    const explicitWsAdapter = mod.injectCapcutCryptoExportConfig('export', { format: 'capcut_draft', adapter_path: '  ' }, fullCfg, '/def/ad') as Record<string, unknown>
    assert.equal(explicitWsAdapter.adapter_path, '  ')
  })

  it('wires config IPC, preload API, main/HTTP config injection and ExportModal encrypted option UI', async () => {
    const { readFileSync } = await import('node:fs')
    const mainSrc = readFileSync(new URL('../index.ts', import.meta.url), 'utf-8')
    const bridgeSrc = readFileSync(new URL('../mcpDesktopBridge.ts', import.meta.url), 'utf-8')
    const preloadSrc = readFileSync(new URL('../../preload/index.ts', import.meta.url), 'utf-8')
    const preloadTypes = readFileSync(new URL('../../preload/index.d.ts', import.meta.url), 'utf-8')
    const modalSrc = readFileSync(new URL('../../renderer/src/components/ExportModal.tsx', import.meta.url), 'utf-8')

    for (const ch of ['capcut-crypto:get-config', 'capcut-crypto:save-config', 'capcut-crypto:pick-engine-dir']) {
      assert.ok(mainSrc.includes(ch), `main must register IPC ${ch}`)
    }
    assert.ok(mainSrc.includes("'openDirectory'"), 'engine dir picker uses directory selection mode')
    const injectCount = mainSrc.split('injectCapcutCryptoExportConfig(').length - 1
    assert.ok(injectCount >= 2, `main callNativeMcpTool and mcp:call-tool must inject config (found ${injectCount})`)
    assert.ok(bridgeSrc.includes('getCapcutCryptoConfig'), 'HTTP MCP delegate bridge must receive config provider')
    assert.ok(bridgeSrc.includes('injectCapcutCryptoExportConfig('), 'interceptToolCall must inject capcut export config in-place for HTTP MCP')

    for (const api of ['getCapcutCryptoConfig', 'saveCapcutCryptoConfig', 'pickCapcutEngineDir']) {
      assert.ok(preloadSrc.includes(api), `preload must expose ${api}`)
      assert.ok(preloadTypes.includes(api), `preload index.d.ts must type ${api}`)
    }

    assert.ok(modalSrc.includes('data-testid="export-capcut-output-encryption"'), 'checkbox testid present')
    assert.ok(modalSrc.includes('useState(false)'), 'encrypted checkbox default off')
    assert.ok(modalSrc.includes("output_encryption: capcutEncrypted ? 'encrypted' : 'plaintext'"), 'export args pass output_encryption')
    assert.ok(modalSrc.includes("if (format !== 'capcut_draft') setCapcutEncrypted(false)"), 'ExportModal resets capcutEncrypted via effect on format change')
    assert.ok(modalSrc.includes('export-capcut-engine-dir-input') && modalSrc.includes('export-capcut-engine-dir-pick'), 'engine dir input and picker button present')
    assert.ok(modalSrc.includes('summary.outputEncryption'), 'result panel shows encryption status')
  })
})
