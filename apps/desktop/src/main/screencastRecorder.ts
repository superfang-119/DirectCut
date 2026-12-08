import { app, type BrowserWindow } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getBrandEnv } from '../shared/brand'

export interface NativeScreencastRecorder {
  stop: () => Promise<void>
}

export function getScreencastConfig(): {
  outputPath: string
  fps: number
  width: number
  height: number
  stopFile: string
} {
  const outputPath = (getBrandEnv('RECORD_OUTPUT') ?? '').trim()
  const rawFps = Number.parseInt((getBrandEnv('RECORD_FPS') ?? '').trim() || '30', 10)
  const rawW = Number.parseInt((getBrandEnv('RECORD_WIDTH') ?? '').trim() || '1600', 10)
  const rawH = Number.parseInt((getBrandEnv('RECORD_HEIGHT') ?? '').trim() || '900', 10)
  const fps = Number.isFinite(rawFps) ? Math.max(15, Math.min(60, rawFps)) : 30
  const width = Number.isFinite(rawW) && rawW >= 640 ? rawW - (rawW % 2) : 1600
  const height = Number.isFinite(rawH) && rawH >= 480 ? rawH - (rawH % 2) : 900
  const stopFile = (getBrandEnv('RECORD_STOP_FILE') ?? '').trim() || (outputPath ? `${outputPath}.stop` : '')
  return { outputPath, fps, width, height, stopFile }
}

/** Called before `app.whenReady()` when `DIRECTCUT_RECORD_OUTPUT` is set so locked/background windows still tick at full 60fps. */
export function applyScreencastCommandLineSwitches(): void {
  const cfg = getScreencastConfig()
  if (!cfg.outputPath) return
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
}

function resolveFfmpegBin(): string {
  if (process.platform === 'win32' && existsSync('C:/WINDOWS/system32/ffmpeg.exe')) {
    return 'C:/WINDOWS/system32/ffmpeg.exe'
  }
  return 'ffmpeg'
}

function buildFfmpegArgs(
  encoder: 'nvenc' | 'x264',
  width: number,
  height: number,
  fps: number,
  outputPath: string
): string[] {
  const commonIn = [
    '-y',
    '-f', 'rawvideo',
    '-pix_fmt', 'bgra',
    '-s', `${width}x${height}`,
    '-r', String(fps),
    '-i', 'pipe:0'
  ]
  if (encoder === 'nvenc') {
    return [
      ...commonIn,
      '-c:v', 'h264_nvenc',
      '-preset', 'p4',
      '-cq', '18',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputPath
    ]
  }
  return [
    ...commonIn,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '18',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outputPath
  ]
}

export function attachNativeScreencast(win: BrowserWindow): NativeScreencastRecorder | null {
  const cfg = getScreencastConfig()
  if (!cfg.outputPath || win.isDestroyed()) return null

  mkdirSync(dirname(cfg.outputPath), { recursive: true })
  const metaPath = `${cfg.outputPath}.meta.json`
  const donePath = `${cfg.outputPath}.done`

  let stopped = false
  let stoppingPromise: Promise<void> | null = null
  let proc: ChildProcessWithoutNullStreams | null = null
  let activeEncoder: 'nvenc' | 'x264' = 'nvenc'
  let stderrTail = ''
  let recW = cfg.width
  let recH = cfg.height
  let startedAtMs = 0
  let firstFrameAtMs = 0
  let uniqueGpuFrames = 0
  let writtenFrames = 0
  let droppedBackpressure = 0
  let latestBgra: Buffer | null = null
  let writingBackpressure = false
  let tickTimer: NodeJS.Timeout | null = null
  let stopPollTimer: NodeJS.Timeout | null = null
  let heartbeatTimer: NodeJS.Timeout | null = null
  let frameSubActive = false

  const ffmpegBin = resolveFfmpegBin()

  const spawnEncoder = (encoder: 'nvenc' | 'x264', w: number, h: number): void => {
    activeEncoder = encoder
    stderrTail = ''
    const args = buildFfmpegArgs(encoder, w, h, cfg.fps, cfg.outputPath)
    const child = spawn(ffmpegBin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    proc = child
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
    })
    child.stdin.on('error', () => {
      // ignore EPIPE on fallback or shutdown
    })
    child.once('close', (code) => {
      if (!stopped && encoder === 'nvenc' && writtenFrames < cfg.fps * 2 && code !== 0) {
        console.warn('[Screencast] h264_nvenc exited early, falling back to libx264:', stderrTail.slice(-300))
        writingBackpressure = false
        spawnEncoder('x264', recW, recH)
      }
    })
  }

  const pushLatestFrame = (): void => {
    if (stopped || !latestBgra || !proc || proc.exitCode !== null || proc.stdin.destroyed) return
    if (writingBackpressure) {
      droppedBackpressure += 1
      return
    }
    const ok = proc.stdin.write(latestBgra)
    writtenFrames += 1
    if (!ok) {
      writingBackpressure = true
      proc.stdin.once('drain', () => {
        writingBackpressure = false
      })
    }
  }

  const startLoop = (): void => {
    if (frameSubActive || stopped || win.isDestroyed()) return
    frameSubActive = true
    startedAtMs = Date.now()

    win.webContents.beginFrameSubscription(false, (image) => {
      if (stopped) return
      const sz = image.getSize()
      if (sz.width < 2 || sz.height < 2) return

      if (!proc) {
        recW = sz.width - (sz.width % 2)
        recH = sz.height - (sz.height % 2)
        firstFrameAtMs = Date.now()
        spawnEncoder('nvenc', recW, recH)
      }

      const aligned =
        sz.width === recW && sz.height === recH
          ? image
          : image.resize({ width: recW, height: recH, quality: 'good' })
      latestBgra = aligned.toBitmap()
      uniqueGpuFrames += 1
    })

    // Inject a 1x1 hidden DOM compositor-pulse + continuous rAF loop directly inside the renderer so
    // Chromium's GPU compositor commits frames smoothly at 30-60fps without cross-process IPC jitter.
    void win.webContents
      .executeJavaScript(
        `(() => {
          if (window.__dcRecRafInstalled) return;
          window.__dcRecRafInstalled = true;
          const dot = document.createElement('div');
          dot.id = '__dc_rec_pulse';
          dot.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;pointer-events:none;z-index:2147483647;will-change:opacity;';
          document.body.appendChild(dot);
          let f = 0;
          const step = () => {
            if (window.__dcRecRafStop) return;
            f = (f + 1) & 1;
            dot.style.opacity = f ? '0.02' : '0.01';
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        })();`,
        false
      )
      .catch(() => {})

    const frameIntervalMs = 1000 / cfg.fps
    let nextTickAt = performance.now() + frameIntervalMs
    const scheduleTick = (): void => {
      if (stopped) return
      const nowMs = performance.now()
      const delay = Math.max(1, Math.round(nextTickAt - nowMs))
      tickTimer = setTimeout(() => {
        if (stopped) return
        pushLatestFrame()
        const afterMs = performance.now()
        nextTickAt += frameIntervalMs
        if (nextTickAt < afterMs - frameIntervalMs * 2) {
          nextTickAt = afterMs + frameIntervalMs
        }
        scheduleTick()
      }, delay)
    }
    scheduleTick()

    if (cfg.stopFile) {
      stopPollTimer = setInterval(() => {
        if (!stopped && existsSync(cfg.stopFile)) {
          void stop()
        }
      }, 150)
    }
  }

  const stop = async (): Promise<void> => {
    if (stoppingPromise) return stoppingPromise
    stoppingPromise = (async () => {
      if (stopped) return
      stopped = true
      if (stopPollTimer) {
        clearInterval(stopPollTimer)
        stopPollTimer = null
      }
      if (tickTimer) {
        clearTimeout(tickTimer)
        tickTimer = null
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = null
      }
      if (frameSubActive && !win.isDestroyed()) {
        void win.webContents.executeJavaScript('window.__dcRecRafStop=true;', false).catch(() => {})
        try {
          win.webContents.endFrameSubscription()
        } catch {
          // ignore if webContents already destroyed
        }
        frameSubActive = false
      }

      const endMs = Date.now()
      const durationMs = Math.max(1, endMs - (firstFrameAtMs || startedAtMs || endMs))
      let exitCode: number | null = null

      if (proc) {
        const curProc = proc
        exitCode = await new Promise<number | null>((resolveExit) => {
          if (curProc.exitCode !== null) {
            resolveExit(curProc.exitCode)
            return
          }
          const killTimer = setTimeout(() => {
            try {
              curProc.kill('SIGKILL')
            } catch {
              // ignore
            }
          }, 20000)
          curProc.once('close', (code) => {
            clearTimeout(killTimer)
            resolveExit(code)
          })
          try {
            curProc.stdin.end()
          } catch {
            try {
              curProc.kill('SIGINT')
            } catch {
              // ignore
            }
          }
        })
      }

      const effectiveCaptureFps = Number((uniqueGpuFrames / (durationMs / 1000)).toFixed(2))
      const meta = {
        mode: 'electron_gpu_frame_subscription',
        encoder: activeEncoder,
        width: recW,
        height: recH,
        targetFps: cfg.fps,
        durationMs,
        uniqueGpuFrames,
        writtenFrames,
        droppedBackpressure,
        effectiveCaptureFps,
        ffmpegExitCode: exitCode,
        outputPath: cfg.outputPath,
        stderrTail
      }
      try {
        writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf-8')
        writeFileSync(donePath, `${exitCode ?? 0}\n`, 'utf-8')
      } catch {
        // ignore telemetry write error on teardown
      }
    })()
    return stoppingPromise
  }

  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(startLoop, 250)
    })
  } else {
    setTimeout(startLoop, 150)
  }

  return { stop }
}
