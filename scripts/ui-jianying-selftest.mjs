#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
/**
 * 剪映风格界面与默认键位（方案 B）真实 Electron CDP 点击级验收脚本。
 * 全程隔离临时 user-data-dir 与随机端口，绝不干扰用户已打开的桌面窗口。
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')

const argv = process.argv.slice(2)
const ssIdx = argv.indexOf('--save-screenshots')
const SCREENSHOT_DIR = ssIdx >= 0 && argv[ssIdx + 1] ? resolve(argv[ssIdx + 1]) : ''

let passed = 0
let failed = 0
function check(name, ok, detail = '') {
  if (ok) {
    passed++
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`)
  } else {
    failed++
    console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function httpGetJson(urlStr, timeoutMs = 5000) {
  return new Promise((resolveP, rejectP) => {
    const u = new URL(urlStr)
    const req = http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        try {
          resolveP(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (err) {
          rejectP(err)
        }
      })
    })
    req.on('error', rejectP)
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timeout: ${urlStr}`)))
  })
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.ws = null
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
  }
  async connect() {
    this.ws = new globalThis.WebSocket(this.wsUrl)
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('CDP connect timeout')), 15000)
      this.ws.addEventListener('open', () => { clearTimeout(t); res() })
      this.ws.addEventListener('error', (e) => { clearTimeout(t); rej(new Error(e?.message || 'WS error')) })
    })
    this.ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(String(ev.data)) } catch { return }
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id)
        if (p) {
          this.pending.delete(msg.id)
          clearTimeout(p.t)
          if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error)))
          else p.res(msg.result || {})
        }
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params || {})
      }
    })
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, [])
    this.listeners.get(method).push(fn)
  }
  send(method, params = {}, timeoutMs = 20000) {
    const id = this.nextId++
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP timeout: ${method}`)) }, timeoutMs)
      this.pending.set(id, { res, rej, t })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  close() { try { this.ws?.close() } catch { /* ignore */ } }
}

async function evalJs(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'Runtime.evaluate error')
  return r.result?.value
}

async function waitFor(cdp, expr, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const v = await evalJs(cdp, expr)
    if (v) return v
    await sleep(120)
  }
  return null
}

async function clickTestId(cdp, testId) {
  const rect = await evalJs(cdp, `(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return null;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  })()`)
  if (!rect) throw new Error(`Element not clickable: [data-testid="${testId}"]`)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await sleep(160)
}

async function pressKey(cdp, key, code) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: code || `Key${key.toUpperCase()}`, text: key.length === 1 ? key : '' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: code || `Key${key.toUpperCase()}` })
  await sleep(180)
}

async function saveShot(cdp, filename) {
  if (!SCREENSHOT_DIR) return
  mkdirSync(SCREENSHOT_DIR, { recursive: true })
  const res = await cdp.send('Page.captureScreenshot', { format: 'png' }, 60000)
  writeFileSync(join(SCREENSHOT_DIR, filename), Buffer.from(res.data, 'base64'))
}

async function run() {
  const exe = process.platform === 'win32'
    ? join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
    : join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron')
  if (!existsSync(exe)) throw new Error(`Electron not found: ${exe}`)

  const stamp = `${Date.now()}_${process.pid}`
  const userDataDir = join(tmpdir(), `directcut_jy_ui_${stamp}`)
  const cacheDir = join(tmpdir(), `directcut_jy_cache_${stamp}`)
  mkdirSync(userDataDir, { recursive: true })
  mkdirSync(cacheDir, { recursive: true })

  const env = {
    ...process.env,
    DIRECTCUT_CACHE_DIR: cacheDir,
    DIRECTCUT_TELA_CONFIG_PATH: 'none',
    DIRECTCUT_YUE2_CONFIG_PATH: 'none',
    DIRECTCUT_VOICE_CONFIG_PATH: 'none',
    DIRECTCUT_MCP_PORT: '0',
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1'
  }
  delete env.ELECTRON_RUN_AS_NODE

  const child = spawn(exe, ['.', '--remote-debugging-port=0', '--disable-backgrounding-occluded-windows', `--user-data-dir=${userDataDir}`], {
    cwd: DESKTOP_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let cdp = null
  const exceptions = []
  const consoleErrors = []
  try {
    let logs = ''
    const cdpPort = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`CDP port timeout\n${logs.slice(-600)}`)), 25000)
      const onData = (b) => {
        logs += b.toString('utf8')
        const m = logs.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\//i)
        if (m) { clearTimeout(t); res(Number(m[1])) }
      }
      child.stdout.on('data', onData)
      child.stderr.on('data', onData)
      child.on('exit', (c) => { clearTimeout(t); rej(new Error(`Electron exited ${c}\n${logs.slice(-600)}`)) })
    })

    let pageTarget = null
    for (let i = 0; i < 60 && !pageTarget; i++) {
      try {
        const list = await httpGetJson(`http://127.0.0.1:${cdpPort}/json/list`)
        pageTarget = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      } catch { /* retry */ }
      if (!pageTarget) await sleep(200)
    }
    if (!pageTarget) throw new Error('No Electron page target found')

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.connect()
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(p.exceptionDetails?.text || 'exception'))
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '))
    })

    // Resize window to 1440x900 for clean screenshots & overflow verification
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId: pageTarget.id })
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1440, height: 900, windowState: 'normal' } })
    } catch { /* ignore on unsupported platforms */ }

    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="shell-stage-rail"]'))`, 20000)
    await sleep(400)

    // JY.01: Default JianYing Cyan theme + Home Cyan Hero + StatusBar 0..3 index preservation
    const themeInfo = await evalJs(cdp, `({
      theme: document.documentElement.dataset.theme,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
      hasHomeEditHero: Boolean(document.querySelector('[data-testid="btn-home-task-edit"]'))
    })`)
    check('JY.01a 默认剪映暗黑青主题与首页青蓝开始创作 Hero', themeInfo?.theme === 'jianying' && themeInfo?.accent === '#00cae0' && themeInfo?.hasHomeEditHero, JSON.stringify(themeInfo))
    await saveShot(cdp, 'jy_ui_00_home_launcher.png')

    await clickTestId(cdp, 'statusbar-theme')
    const menuInfo = await evalJs(cdp, `(() => {
      const btns = Array.from(document.querySelectorAll('[data-testid="statusbar-theme-menu"] button'));
      return { count: btns.length, idx4Checked: btns[4]?.getAttribute('aria-checked'), labels: btns.map((b) => b.textContent?.trim()) };
    })()`)
    check('JY.01b 底部主题菜单保持前4项索引兼容且第5项为剪映默认', menuInfo?.count === 6 && menuInfo?.idx4Checked === 'true', JSON.stringify(menuInfo))
    await pressKey(cdp, 'Escape', 'Escape')

    // JY.02: Enter Edit stage, verify zero horizontal overflow, resource dock labels visible, viewer topbar & media import hero
    await clickTestId(cdp, 'stage-edit')
    const editReady = await waitFor(cdp, `Boolean(document.querySelector('[data-testid="timeline-toolbar"]') && document.querySelector('[data-testid="viewer-topbar"]'))`, 10000)
    const editLayout = await evalJs(cdp, `(() => {
      const lbls = Array.from(document.querySelectorAll('.dc-dock-nav .resource-dock-tab-lbl'));
      const visLbls = lbls.filter((el) => getComputedStyle(el).display !== 'none').length;
      return {
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        visLbls,
        hasViewerTopbar: Boolean(document.querySelector('[data-testid="viewer-topbar"]')),
        hasViewerFs: Boolean(document.querySelector('[data-testid="viewer-fullscreen-btn"]')),
        hasMediaImportHero: Boolean(document.querySelector('[data-testid="btn-media-empty-import"]'))
      };
    })()`)
    check(
      'JY.02 剪辑台零溢出、资源栏图标文字常驻、播放器零遮挡顶栏与媒体导入区',
      Boolean(editReady) && editLayout.sw <= editLayout.iw + 1 && editLayout.visLbls === 8 && editLayout.hasViewerTopbar && editLayout.hasViewerFs && editLayout.hasMediaImportHero,
      JSON.stringify(editLayout)
    )

    // JY.03: JianYing timeline right toggles & legacy snap menu preserved
    const toggleIds = ['tl-jy-magnetic', 'tl-jy-snap', 'tl-jy-linkage', 'tl-jy-skim']
    let allFlipped = true
    for (const id of toggleIds) {
      const before = await evalJs(cdp, `document.querySelector('[data-testid="${id}"]')?.getAttribute('aria-pressed')`)
      await clickTestId(cdp, id)
      const after = await evalJs(cdp, `document.querySelector('[data-testid="${id}"]')?.getAttribute('aria-pressed')`)
      await clickTestId(cdp, id)
      if (!before || before === after) allFlipped = false
    }
    await clickTestId(cdp, 'tl-btn-snap-menu')
    const snapMenuOpen = await evalJs(cdp, `Boolean(document.querySelector('[data-testid="tl-snap-menu"]'))`)
    await pressKey(cdp, 'Escape', 'Escape')
    check('JY.03 时间线右侧四开关外露与旧吸附菜单兼容', allFlipped && snapMenuOpen, `flipped=${allFlipped} legacyMenu=${snapMenuOpen}`)

    // JY.04: Viewer bottom-right aspect ratio quick picker
    const initAspect = await evalJs(cdp, `document.querySelector('[data-testid="viewer-aspect-btn"]')?.textContent?.trim()`)
    await clickTestId(cdp, 'viewer-aspect-btn')
    await clickTestId(cdp, 'viewer-aspect-opt-9:16')
    const vAspect = await evalJs(cdp, `document.querySelector('[data-testid="viewer-aspect-btn"]')?.textContent?.trim()`)
    await clickTestId(cdp, 'viewer-aspect-btn')
    await clickTestId(cdp, 'viewer-aspect-opt-16:9')
    const restoredAspect = await evalJs(cdp, `document.querySelector('[data-testid="viewer-aspect-btn"]')?.textContent?.trim()`)
    check('JY.04 播放器右下画幅速切 (16:9 -> 9:16 -> 16:9)', initAspect?.includes('16:9') && vAspect?.includes('9:16') && restoredAspect?.includes('16:9'), `${initAspect} -> ${vAspect} -> ${restoredAspect}`)

    // JY.05: Resource Dock left vertical tree + right cards across 4 tabs
    const dockChecks = [
      ['dock-tab-fx', 'dock-fx-split'],
      ['dock-tab-transitions', 'dock-tr-split'],
      ['dock-tab-looks', 'dock-look-split'],
      ['dock-tab-audio', 'dock-audio-split']
    ]
    const dockOk = []
    for (const [tabId, splitId] of dockChecks) {
      await clickTestId(cdp, tabId)
      const cnt = await evalJs(cdp, `document.querySelectorAll('[data-testid="${splitId}"] .dc-jy-dock-rail-btn').length`)
      dockOk.push(`${tabId}:${cnt}`)
    }
    await clickTestId(cdp, 'dock-tab-fx')
    await evalJs(cdp, `document.querySelectorAll('[data-testid="dock-fx-split"] .dc-jy-dock-rail-btn')[1]?.click()`)
    await sleep(150)
    const fxCat2Selected = await evalJs(cdp, `document.querySelectorAll('[data-testid="dock-fx-split"] .dc-jy-dock-rail-btn')[1]?.getAttribute('aria-selected')`)
    check('JY.05 资源坞四页签左树右卡与二级分类筛选', dockOk.every((s) => Number(s.split(':')[1]) >= 3) && fxCat2Selected === 'true', dockOk.join(', '))

    // JY.06: Insert solid clip, test mirror/rotate quick actions & Inspector Video sub-tabs
    await clickTestId(cdp, 'tl-btn-insert')
    await clickTestId(cdp, 'tl-insert-solid')
    await sleep(300)
    const quickEnabled = await evalJs(cdp, `!document.querySelector('[data-testid="tl-jy-mirror"]')?.disabled && !document.querySelector('[data-testid="tl-jy-rotate"]')?.disabled`)
    await clickTestId(cdp, 'tl-jy-mirror')
    await clickTestId(cdp, 'tl-jy-rotate')

    const subVis = async () => evalJs(cdp, `(() => {
      const vis = (id) => {
        const el = document.querySelector('.insp-collapsible[data-section-id="' + id + '"]');
        return Boolean(el && getComputedStyle(el).display !== 'none');
      };
      return { transform: vis('transform'), chroma: vis('chroma'), mask: vis('mask') };
    })()`)
    const allVis = await subVis()
    await clickTestId(cdp, 'inspector-video-subtab-basic')
    const basicVis = await subVis()
    await clickTestId(cdp, 'inspector-video-subtab-cutout')
    const cutoutVis = await subVis()
    await clickTestId(cdp, 'inspector-video-subtab-mask')
    const maskVis = await subVis()
    await evalJs(cdp, `document.querySelector('.insp-collapsible[data-section-id="mask"] .insp-collapsible-toggle')?.click()`)
    await sleep(160)
    const maskBodyMounted = await evalJs(cdp, `Boolean(document.querySelector('[data-testid="masks-section"]'))`)
    await clickTestId(cdp, 'inspector-video-subtab-all')
    check(
      'JY.06 片段快捷镜像旋转与属性「画面」二级子分段过滤',
      quickEnabled &&
        allVis.transform && allVis.chroma && allVis.mask &&
        basicVis.transform && !basicVis.chroma && !basicVis.mask &&
        !cutoutVis.transform && cutoutVis.chroma && !cutoutVis.mask &&
        !maskVis.transform && !maskVis.chroma && maskVis.mask &&
        maskBodyMounted,
      JSON.stringify({ quickEnabled, allVis, basicVis, cutoutVis, maskVis, maskBodyMounted })
    )

    // JY.07: Capture Overview Screenshot 1 (Media tab + selected clip white handles + pure white playhead) & Test Pure 4-Pane Rail Collapse
    await clickTestId(cdp, 'dock-tab-media')
    await sleep(160)
    await saveShot(cdp, 'jy_ui_01_edit_overview.png')

    await clickTestId(cdp, 'dock-tab-fx')
    await clickTestId(cdp, 'btn-toggle-stage-rail')
    await sleep(220)
    const collapsedState = await evalJs(cdp, `({
      attr: document.querySelector('[data-testid="dc-app-shell"]')?.getAttribute('data-rail-collapsed'),
      railW: Math.round(document.querySelector('[data-testid="shell-stage-rail"]')?.getBoundingClientRect().width || 0)
    })`)
    await saveShot(cdp, 'jy_ui_03_edit_pure_4pane.png')
    await clickTestId(cdp, 'btn-toggle-stage-rail')
    await sleep(200)
    const restoredRailW = await evalJs(cdp, `Math.round(document.querySelector('[data-testid="shell-stage-rail"]')?.getBoundingClientRect().width || 0)`)
    check(
      'JY.07 左侧 9 页主导航一键收起纯净 4 窗格与一键展开恢复',
      collapsedState?.attr === '1' && collapsedState.railW === 0 && restoredRailW >= 40,
      JSON.stringify({ collapsedState, restoredRailW })
    )

    // JY.08: Live JianYing default shortcuts (B=blade, A=select, P=magnetic, N=snap)
    await evalJs(cdp, `document.activeElement?.blur?.()`)
    await pressKey(cdp, 'b', 'KeyB')
    const bladeOn = await evalJs(cdp, `document.querySelector('[data-testid="tl-tool-blade"]')?.getAttribute('aria-pressed') === 'true'`)
    await pressKey(cdp, 'a', 'KeyA')
    const selectOn = await evalJs(cdp, `document.querySelector('[data-testid="tl-tool-select"]')?.getAttribute('aria-pressed') === 'true'`)
    const mag0 = await evalJs(cdp, `document.querySelector('[data-testid="tl-jy-magnetic"]')?.getAttribute('aria-pressed')`)
    await pressKey(cdp, 'p', 'KeyP')
    const mag1 = await evalJs(cdp, `document.querySelector('[data-testid="tl-jy-magnetic"]')?.getAttribute('aria-pressed')`)
    check('JY.08 剪映默认快捷键实机触发 (B刀片 / A选择 / P磁吸)', bladeOn && selectOn && mag0 !== mag1, `blade=${bladeOn} select=${selectOn} mag=${mag0}->${mag1}`)

    // JY.09: Shortcut preset switcher (JianYing <-> DirectCut Classic) + Screenshot 2
    await clickTestId(cdp, 'btn-shortcuts-help')
    await waitFor(cdp, `Boolean(document.querySelector('[data-testid="shortcut-preset-jianying"]'))`, 6000)
    const presetBarRect = await evalJs(cdp, `(() => {
      const r = document.querySelector('[data-testid="shortcut-preset-bar"]')?.getBoundingClientRect();
      return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null;
    })()`)
    const jyChecked = await evalJs(cdp, `document.querySelector('[data-testid="shortcut-preset-jianying"]')?.getAttribute('aria-checked') === 'true'`)
    await saveShot(cdp, 'jy_ui_02_shortcuts_modal.png')
    await clickTestId(cdp, 'shortcut-preset-directcut')
    const dcChecked = await evalJs(cdp, `document.querySelector('[data-testid="shortcut-preset-directcut"]')?.getAttribute('aria-checked') === 'true'`)
    await pressKey(cdp, 'Escape', 'Escape')
    await sleep(160)
    await evalJs(cdp, `document.activeElement?.blur?.()`)
    await pressKey(cdp, 'c', 'KeyC')
    const classicBlade = await evalJs(cdp, `document.querySelector('[data-testid="tl-tool-blade"]')?.getAttribute('aria-pressed') === 'true'`)
    await pressKey(cdp, 'v', 'KeyV')
    const classicSelect = await evalJs(cdp, `document.querySelector('[data-testid="tl-tool-select"]')?.getAttribute('aria-pressed') === 'true'`)
    check(
      'JY.09 快捷键方案热切换与顶栏全宽排版 (剪映 <-> DirectCut 原版 C/V)',
      jyChecked && dcChecked && classicBlade && classicSelect && Boolean(presetBarRect && presetBarRect.w >= 600 && presetBarRect.h <= 90),
      `jy=${jyChecked} dc=${dcChecked} C=${classicBlade} V=${classicSelect} bar=${JSON.stringify(presetBarRect)}`
    )

    // JY.10: Zero exceptions & zero console errors
    check('JY.10 全程零未捕获异常与零控制台报错', exceptions.length === 0 && consoleErrors.length === 0, `exceptions=${exceptions.length} consoleErrors=${consoleErrors.length}`)
  } finally {
    cdp?.close()
    try { if (child.exitCode === null) child.kill() } catch { /* ignore */ }
    await sleep(400)
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
    try { rmSync(cacheDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }

  console.log(`\nSUMMARY: ${passed}/${passed + failed} passed, ${failed} failed`)
  if (exceptions.length) console.error('Exceptions:', exceptions)
  if (consoleErrors.length) console.error('ConsoleErrors:', consoleErrors)
  process.exit(failed === 0 ? 0 : 1)
}

run().catch((err) => {
  console.error('[FATAL]', err)
  process.exit(1)
})
