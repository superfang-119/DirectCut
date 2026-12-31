// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useStudioI18n, type StudioTranslationKey } from '../../i18nStudio'

interface ResidencyInfo {
  mode: 'keep_resident' | 'idle_timeout' | 'unload_after_each' | 'off'
  maxResidentSlots: number
  idleSeconds: number
  unloadGranularity: 'soft' | 'hard'
  supported?: boolean
  currentVersion?: string
}

interface WorkerRow {
  workerId: string
  modelLabel: string
  port: number
  running: boolean
  weightsLoaded: boolean
  autoManaged?: boolean
  inFlight?: number
  jobsInProgress?: number
  vramFreeMb?: number
  cudaGraph?: string
}

const MODE_ITEMS: Array<{ mode: ResidencyInfo['mode']; labelKey: StudioTranslationKey }> = [
  { mode: 'keep_resident', labelKey: 'telaResModeKeep' },
  { mode: 'idle_timeout', labelKey: 'telaResModeIdle' },
  { mode: 'unload_after_each', labelKey: 'telaResModeEach' },
  { mode: 'off', labelKey: 'telaResModeOff' }
]

function parseToolData<T>(res: { ok?: boolean; data?: Record<string, unknown> | null; text?: string } | null | undefined): T | null {
  if (!res) return null
  if (res.data && typeof res.data === 'object' && Object.keys(res.data).length > 0) return res.data as T
  if (typeof res.text === 'string' && res.text.trim()) {
    try {
      const p = JSON.parse(res.text) as unknown
      if (p && typeof p === 'object') return p as T
    } catch {}
  }
  return null
}

export const TelaResidencyCard: React.FC<{ onToast?: (msg: string, ms?: number) => void }> = ({ onToast }) => {
  const { t } = useStudioI18n()
  const [info, setInfo] = useState<ResidencyInfo | null>(null)
  const [workers, setWorkers] = useState<WorkerRow[]>([])
  const [idleDraft, setIdleDraft] = useState('300')
  const [busy, setBusy] = useState(false)
  const mountedRef = useRef(true)

  const applySnapshot = useCallback((payload: { residency?: ResidencyInfo; workers?: WorkerRow[] } | null) => {
    if (!mountedRef.current || !payload) return
    if (payload.residency) {
      setInfo(payload.residency)
      setIdleDraft(String(payload.residency.idleSeconds || 300))
    }
    if (Array.isArray(payload.workers)) setWorkers(payload.workers)
  }, [])

  const refresh = useCallback(async () => {
    if (!window.directCut?.callMcpTool) return
    try {
      const res = await window.directCut.callMcpTool('manage_tela_workers', { action: 'list' })
      const data = parseToolData<{ residency?: ResidencyInfo; workers?: WorkerRow[] }>(res)
      applySnapshot(data)
    } catch {}
  }, [applySnapshot])

  useEffect(() => {
    mountedRef.current = true
    void refresh()
    const timer = window.setInterval(() => {
      if (!busy) void refresh()
    }, 4000)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [refresh, busy])

  const applyResidency = async (patch: Record<string, unknown>, toastKey?: StudioTranslationKey) => {
    if (busy || !window.directCut?.callMcpTool) return
    setBusy(true)
    try {
      const res = await window.directCut.callMcpTool('manage_tela_workers', { action: 'set_residency', ...patch })
      const data = parseToolData<{ residency?: ResidencyInfo }>(res)
      if (res.ok && data?.residency) {
        setInfo(data.residency)
        setIdleDraft(String(data.residency.idleSeconds || 300))
        if (toastKey) onToast?.(t(toastKey), 2200)
      } else if (res.text || res.error) {
        onToast?.(String(res.error || res.text || 'error'), 3200)
      }
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const freeAll = async () => {
    if (busy || !window.directCut?.callMcpTool) return
    setBusy(true)
    try {
      await window.directCut.callMcpTool('manage_tela_workers', { action: 'free_all' })
      onToast?.(t('telaResFreedToast'), 2200)
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const commitIdleDraft = () => {
    if (!info) return
    const n = Number.parseInt(idleDraft, 10)
    const clean = Number.isFinite(n) ? Math.min(86400, Math.max(10, n)) : info.idleSeconds
    setIdleDraft(String(clean))
    if (clean !== info.idleSeconds) void applyResidency({ idleSeconds: clean })
  }

  return (
    <div className="settings-section" style={{ gap: 10 }} data-testid="tela-residency-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div className="section-label" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{t('telaResTitle')}</span>
          {info?.currentVersion && <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>v{info.currentVersion}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="pill-btn" data-testid="tela-res-free-all" disabled={busy} onClick={() => void freeAll()}>
            {t('telaResFreeAll')}
          </button>
          <button type="button" className="pill-btn" data-testid="tela-res-refresh" disabled={busy} onClick={() => void refresh()}>
            {t('commonRefresh')}
          </button>
        </div>
      </div>

      {info && info.supported === false && (
        <div style={{ fontSize: 11.5, color: 'var(--amber)' }}>{t('telaResUnsupported')}</div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {MODE_ITEMS.map(({ mode, labelKey }) => {
          const active = info?.mode === mode
          return (
            <button
              key={mode}
              type="button"
              className={`pill-btn ${active ? 'prominent' : ''}`}
              data-testid={`tela-res-mode-${mode}`}
              data-active={active ? '1' : '0'}
              disabled={busy}
              onClick={() => void applyResidency({ residencyMode: mode }, 'telaResSavedToast')}
              style={{
                borderColor: active ? 'var(--accent)' : 'var(--stroke)',
                background: active ? 'var(--accent-soft)' : 'var(--field)',
                color: active ? 'var(--accent)' : 'var(--text)'
              }}
            >
              {t(labelKey)}
            </button>
          )
        })}
      </div>

      {info && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--text-dim)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>{t('telaResMaxSlots')}</span>
            <select
              className="inspector-select mono"
              data-testid="tela-res-max-slots"
              value={info.maxResidentSlots}
              disabled={busy}
              onChange={(e) => void applyResidency({ maxResidentSlots: Number(e.target.value) })}
            >
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          {info.mode === 'idle_timeout' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{t('telaResIdleSec')}</span>
              <input
                type="number"
                className="inspector-input mono"
                data-testid="tela-res-idle-seconds"
                style={{ width: 84 }}
                min={10}
                max={86400}
                value={idleDraft}
                onChange={(e) => setIdleDraft(e.target.value)}
                onBlur={commitIdleDraft}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              />
            </label>
          )}
          {info.mode === 'unload_after_each' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{t('telaResGran')}</span>
              <select
                className="inspector-select"
                data-testid="tela-res-granularity"
                value={info.unloadGranularity}
                disabled={busy}
                onChange={(e) => void applyResidency({ unloadGranularity: e.target.value })}
              >
                <option value="soft">{t('telaResGranSoft')}</option>
                <option value="hard">{t('telaResGranHard')}</option>
              </select>
            </label>
          )}
        </div>
      )}

      {workers.length === 0 ? (
        <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('telaResEmpty')}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }} data-testid="tela-res-worker-list">
          {workers.map((w) => (
            <div
              key={w.workerId}
              data-testid={`tela-res-worker-${w.workerId}`}
              data-loaded={w.weightsLoaded ? '1' : '0'}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                padding: '6px 9px',
                borderRadius: 6,
                background: 'var(--field)',
                border: '1px solid var(--stroke)',
                fontSize: 11
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontWeight: 600 }}>{w.modelLabel}</span>
                <span style={{ color: w.autoManaged ? 'var(--accent)' : 'var(--text-dim)' }}>
                  {w.autoManaged ? t('telaResAutoTag') : t('telaResManualTag')}
                </span>
                <span style={{ color: w.weightsLoaded ? 'var(--green)' : 'var(--text-dim)' }}>
                  {w.weightsLoaded ? t('telaResLoaded') : t('telaResParked')}
                </span>
                <span className="mono" style={{ color: 'var(--text-faint)' }}>#{w.port}</span>
                {w.inFlight ? <span className="mono">inFlight={w.inFlight}</span> : null}
              </div>
              {w.weightsLoaded && (
                <button
                  type="button"
                  className="tool-btn"
                  data-testid={`tela-res-free-${w.workerId}`}
                  disabled={busy}
                  onClick={async () => {
                    await window.directCut?.callMcpTool?.('manage_tela_workers', { action: 'free', workerId: w.workerId })
                    await refresh()
                  }}
                >
                  /free
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
