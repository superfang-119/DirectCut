import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BladeIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  SelectIcon,
  SparkIcon
} from './components/Icons'
import { DemoClip, TimelineCanvas } from './components/TimelineCanvas'
import type { NativeProbeResult } from '../../preload/index.d'

type ThemeMode = 'dark' | 'grey' | 'amber' | 'light'

const DEMO_MEDIA = [
  { name: 'nyc-trip-1.mov', dur: '0:15', grad: 'linear-gradient(135deg,#2e4a62,#1b2638)' },
  { name: 'golden-hour.mov', dur: '0:42', grad: 'linear-gradient(135deg,#8a5a32,#2b1c12)' },
  { name: 'birthday-party.mov', dur: '0:31', grad: 'linear-gradient(135deg,#52365c,#1f1626)' },
  { name: 'beach-4k60.mov', dur: '2:09', grad: 'linear-gradient(135deg,#2a5e5a,#142829)' }
]

const DEMO_CLIPS: DemoClip[] = [
  { id: 'c1', trackIndex: 1, kind: 'video', name: 'nyc-trip-1', start: 0, duration: 3.2, gradeTag: 'Warm film', accentTint: '#365670' },
  { id: 'c2', trackIndex: 1, kind: 'video', name: 'golden-hour', start: 3.2, duration: 4.1, accentTint: '#855832' },
  { id: 'c3', trackIndex: 1, kind: 'video', name: 'beach-4k60', start: 7.3, duration: 3.8, gradeTag: 'Graded', accentTint: '#2b5f5c' },
  { id: 'c4', trackIndex: 0, kind: 'text', name: 'Text: OpenEditroom', start: 4.0, duration: 3.0, accentTint: '#554466' },
  { id: 'a1', trackIndex: 2, kind: 'audio', name: 'nyc-trip-1 (Audio)', start: 0, duration: 7.3, accentTint: '#2f6a47' },
  { id: 'a2', trackIndex: 3, kind: 'audio', name: 'Score v2  -2.0 dB', start: 0, duration: 11.1, accentTint: '#2f6a47' }
]

function formatTimecode(sec: number, fps = 30): string {
  const clamped = Math.max(0, sec)
  const totalFrames = Math.floor(clamped * fps)
  const f = totalFrames % fps
  const totalSec = Math.floor(totalFrames / fps)
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  return [h, m, s, f].map((v) => String(v).padStart(2, '0')).join(':')
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [tool, setTool] = useState<'select' | 'blade'>('select')
  const [stripMode, setStripMode] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [stickyOn, setStickyOn] = useState(true)
  const [isPlaying, setIsPlaying] = useState(false)
  const [libWidth, setLibWidth] = useState(252)
  const [timelineHeight, setTimelineHeight] = useState(320)
  const [projectTitle, setProjectTitle] = useState('Untitled.room')
  const [probe, setProbe] = useState<NativeProbeResult | null>(null)

  // Live inspector sliders
  const [exposure, setExposure] = useState(0)
  const [contrast, setContrast] = useState(0)
  const [saturation, setSaturation] = useState(0)
  const [temp, setTemp] = useState(0)

  // Playhead lives in a mutable ref so 60Hz playback never triggers React re-renders.
  const playheadRef = useRef(0)
  const tcDomRef = useRef<HTMLSpanElement>(null)
  const meterLRef = useRef<HTMLDivElement>(null)
  const meterRRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => {
    if (window.openEditroom) {
      void window.openEditroom.probeNative().then(setProbe)
    }
  }, [])

  const updateReadout = useCallback((sec: number, active: boolean) => {
    if (tcDomRef.current) tcDomRef.current.textContent = formatTimecode(sec, 30)
    if (meterLRef.current && meterRRef.current) {
      const l = active ? 25 + Math.abs(Math.sin(sec * 9.5)) * 65 : 0
      const r = active ? 22 + Math.abs(Math.cos(sec * 8.3)) * 62 : 0
      meterLRef.current.style.height = `${l}%`
      meterRRef.current.style.height = `${r}%`
    }
  }, [])

  useEffect(() => {
    if (!isPlaying) {
      updateReadout(playheadRef.current, false)
      return
    }
    let last = performance.now()
    let raf = 0
    const tick = (now: number): void => {
      const dt = (now - last) / 1000
      last = now
      playheadRef.current = (playheadRef.current + dt) % 11.1
      updateReadout(playheadRef.current, true)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying, updateReadout])

  // Space to toggle play/pause (protected against text inputs).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.code === 'Space') {
        e.preventDefault()
        setIsPlaying((p) => !p)
      } else if (e.key.toLowerCase() === 'v') {
        setTool('select')
      } else if (e.key.toLowerCase() === 'c') {
        setTool('blade')
      } else if (e.key.toLowerCase() === 's') {
        setSnapOn((v) => !v)
      } else if (e.key.toLowerCase() === 'r') {
        setStickyOn((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const startLibResize = (e: React.MouseEvent): void => {
    const startX = e.clientX
    const startW = libWidth
    const onMove = (ev: MouseEvent): void => {
      setLibWidth(Math.max(190, Math.min(440, startW + (ev.clientX - startX))))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startTimelineResize = (e: React.MouseEvent): void => {
    const startY = e.clientY
    const startH = timelineHeight
    const onMove = (ev: MouseEvent): void => {
      const maxH = Math.max(200, window.innerHeight - 280)
      setTimelineHeight(Math.max(170, Math.min(maxH, startH - (ev.clientY - startY))))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const handleOpenRoom = async (): Promise<void> => {
    const res = await window.openEditroom?.openRoomDialog()
    if (!res) return
    const parts = res.filePath.split(/[\\/]/)
    setProjectTitle(parts[parts.length - 1] || 'Project.room')
  }

  const previewFilter = `brightness(${Math.pow(2, exposure * 0.45).toFixed(2)}) contrast(${(1 + contrast / 80).toFixed(2)}) saturate(${(1 + saturation / 100).toFixed(2)}) sepia(${Math.max(0, temp / 120).toFixed(2)})`

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="tab-strip">
          <button className="tab-pill active" onClick={handleOpenRoom} title="Open .room project">
            <FolderOpenIcon />
            <span>{projectTitle}</span>
          </button>
        </div>

        <div className="gpu-badge mono" title={probe?.version ?? 'Probing native engine...'}>
          <span className={`gpu-dot ${probe?.ok ? '' : 'warn'}`} />
          <span>
            {probe
              ? `${probe.gpu} · ${probe.passed} checks`
              : 'Probing wgpu-native WGSL...'}
          </span>
        </div>

        <button
          className="pill-btn"
          onClick={() => {
            const order: ThemeMode[] = ['dark', 'grey', 'amber', 'light']
            setTheme(order[(order.indexOf(theme) + 1) % order.length])
          }}
        >
          Theme: {theme}
        </button>

        <button className="pill-btn">
          <SparkIcon />
          <span>Magic</span>
        </button>
        <button className="pill-btn prominent">Export</button>
      </header>

      <div className="workspace-top">
        <aside className="library-pane" style={{ width: libWidth }}>
          <div className="pane-header">
            <span className="section-label">MEDIA</span>
            <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10 }}>
              .room v1
            </span>
          </div>
          <input className="search-box" placeholder='Search scenes or "spoken words"...' />
          <div className="media-grid">
            {DEMO_MEDIA.map((m) => (
              <div key={m.name} className="media-card">
                <div className="media-thumb" style={{ background: m.grad }}>
                  <span className="media-duration mono">{m.dur}</span>
                </div>
                <span className="media-name">{m.name}</span>
              </div>
            ))}
          </div>
        </aside>

        <div className="splitter-v" onMouseDown={startLibResize} />

        <main className="preview-pane">
          <div className="viewer-stage">
            <div
              className="viewer-frame"
              style={{
                background: 'radial-gradient(circle at 35% 35%, #3c647d 0%, #1a2433 55%, #0c0e12 100%)',
                filter: previewFilter
              }}
            >
              <div style={{ textAlign: 'center', color: '#f2f2f0' }}>
                <div style={{ fontSize: 24, fontWeight: 600, letterSpacing: '-0.01em' }}>
                  OpenEditroom
                </div>
                <div className="mono" style={{ fontSize: 11, opacity: 0.72, marginTop: 6 }}>
                  Electron + C++20 + wgpu-native (WGSL) · Windows-First
                </div>
              </div>
            </div>
          </div>

          <div className="transport-bar">
            <div>
              <span ref={tcDomRef} className="timecode-main mono">
                00:00:00:00
              </span>
              <span className="timecode-total mono">/ 00:00:11:03</span>
            </div>

            <button className="play-btn" onClick={() => setIsPlaying((p) => !p)} title="Play / Pause (Space)">
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
              <div className="meter-wrap" title="Master L/R Peak Meter">
                <div className="meter-bar">
                  <div ref={meterLRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
                <div className="meter-bar">
                  <div ref={meterRRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
              </div>
              <span className="tool-btn active mono">Fit</span>
            </div>
          </div>
        </main>

        <aside className="inspector-pane">
          <div className="pane-header">
            <span style={{ fontSize: 13, fontWeight: 600 }}>nyc-trip-1</span>
            <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10 }}>
              32³ WGSL LUT
            </span>
          </div>
          <div className="inspector-body">
            <div>
              <div className="section-label" style={{ marginBottom: 10 }}>
                GRADE
              </div>
              <div className="wheels-row">
                {['Shadows', 'Midtones', 'Highlights'].map((label) => (
                  <div key={label} className="wheel-item">
                    <div className="color-wheel">
                      <div className="wheel-dot" />
                    </div>
                    <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>{label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>Exposure</span>
                <input
                  type="range"
                  min={-2}
                  max={2}
                  step={0.05}
                  value={exposure}
                  onChange={(e) => setExposure(Number(e.target.value))}
                />
                <span className="param-val mono">
                  {exposure >= 0 ? `+${exposure.toFixed(2)}` : exposure.toFixed(2)}
                </span>
              </div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>Contrast</span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                />
                <span className="param-val mono">{contrast}</span>
              </div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>Saturate</span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={saturation}
                  onChange={(e) => setSaturation(Number(e.target.value))}
                />
                <span className="param-val mono">{saturation}</span>
              </div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>Temp</span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={temp}
                  onChange={(e) => setTemp(Number(e.target.value))}
                />
                <span className="param-val mono">{temp}</span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <div className="splitter-h" onMouseDown={startTimelineResize} />

      <section className="timeline-pane" style={{ height: timelineHeight }}>
        <div className="timeline-toolbar">
          <div className="tool-group">
            <button
              className={`tool-btn ${tool === 'select' ? 'active' : ''}`}
              onClick={() => setTool('select')}
              title="Select (V)"
            >
              <SelectIcon />
            </button>
            <button
              className={`tool-btn ${tool === 'blade' ? 'active' : ''}`}
              onClick={() => setTool('blade')}
              title="Blade (C)"
            >
              <BladeIcon />
            </button>
            <button className="tool-btn">Split</button>
            <button className="tool-btn">Delete</button>
          </div>

          <div className="tool-group">
            <button className={`tool-btn ${stripMode ? 'active' : ''}`} onClick={() => setStripMode((v) => !v)}>
              Strip
            </button>
            <button className={`tool-btn ${snapOn ? 'active' : ''}`} onClick={() => setSnapOn((v) => !v)}>
              Snap
            </button>
            <button className={`tool-btn ${stickyOn ? 'active' : ''}`} onClick={() => setStickyOn((v) => !v)}>
              Sticky
            </button>
          </div>
        </div>

        <div className="timeline-body">
          <div className="track-headers">
            {['V2', 'V1', 'A1', 'A2'].map((label) => (
              <div key={label} className="track-header-row">
                <span style={{ fontWeight: 600, color: 'var(--text-dim)' }}>{label}</span>
                {label.startsWith('A') ? (
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                    M  S  0.0 dB
                  </span>
                ) : (
                  <span style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>Eye  Lock</span>
                )}
              </div>
            ))}
          </div>

          <TimelineCanvas
            clips={DEMO_CLIPS}
            stripMode={stripMode}
            themeKey={theme}
            playheadRef={playheadRef}
            onSeek={(t) => {
              playheadRef.current = t
              updateReadout(t, isPlaying)
            }}
          />
        </div>
      </section>
    </div>
  )
}
