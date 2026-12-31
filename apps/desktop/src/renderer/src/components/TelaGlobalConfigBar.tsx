// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useState } from 'react'
import { StudioIcon } from './Icons'
import type { AppLanguage } from '../i18n'
import { useStudioI18n } from '../i18nStudio'
import type { EngineStatusSnapshot } from '../../../shared/telaEngineTypes'

export interface TelaGlobalConfigBarProps {
  language: AppLanguage
  idPrefix: string
  telaStatus?: EngineStatusSnapshot | null
  onRefresh: () => Promise<void> | void
  onOpenSettings: () => void
  onNotify: (msg: string, err?: boolean) => void
}

export const TelaGlobalConfigBar: React.FC<TelaGlobalConfigBarProps> = ({
  idPrefix,
  telaStatus,
  onRefresh,
  onOpenSettings,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [adopting, setAdopting] = useState(false)
  const configured = Boolean(telaStatus?.configured)
  const exePath = telaStatus?.telaExeResolved || ''
  const modelsDir = telaStatus?.modelsDir || ''
  const summaryText = configured
    ? `${exePath || 'tela.exe'}  ·  ${modelsDir || t('telaGlobalModelsDirLabel')}`
    : t('telaGlobalUnconfigured')

  const runAdopt = async (kind: 'root' | 'exe' | 'models') => {
    if (adopting) return
    setAdopting(true)
    try {
      const telaApi = window.directCut?.tela
      if (!telaApi) return
      if (kind === 'root') {
        const r = await telaApi.adoptRootDir()
        if (!r || r.canceled) return
        if (r.ok) {
          onNotify(t('telaGlobalAdoptOkToast'), false)
          await onRefresh()
        } else {
          onNotify(t('telaGlobalAdoptFailToast', { reason: r.error || '' }), true)
        }
      } else if (kind === 'exe') {
        const r = await telaApi.adoptExe()
        if (!r || r.canceled) return
        if (r.ok) {
          onNotify(t('telaGlobalAdoptOkToast'), false)
          await onRefresh()
        } else {
          onNotify(t('telaGlobalAdoptFailToast', { reason: r.error || '' }), true)
        }
      } else {
        const r = await telaApi.adoptModelDir(undefined, { asPrimary: true, verifySha256InBackground: false })
        if (!r || r.canceled) return
        if (r.ok) {
          onNotify(t('telaGlobalAdoptOkToast'), false)
          await onRefresh()
        } else {
          onNotify(t('telaGlobalAdoptFailToast', { reason: r.error || '' }), true)
        }
      }
    } catch (err) {
      onNotify(t('telaGlobalAdoptFailToast', { reason: err instanceof Error ? err.message : String(err) }), true)
    } finally {
      setAdopting(false)
    }
  }

  return (
    <div
      data-testid={`${idPrefix}-bar`}
      style={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: '4px 12px',
        minHeight: 32,
        borderBottom: '1px solid var(--stroke)',
        background: 'var(--panel)',
        fontSize: 11,
        color: 'var(--text)'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
        <span className={`img-stage-engine-pill ${configured ? 'is-ready' : ''}`} data-testid={`${idPrefix}-status`} data-configured={configured ? '1' : '0'}>
          <StudioIcon name={configured ? 'check' : 'alert'} size={11} />
          {configured ? t('telaGlobalConfigured') : t('telaGlobalUnconfigured')}
        </span>
        <span
          data-testid={`${idPrefix}-summary`}
          data-exe={exePath}
          data-models-dir={modelsDir}
          title={summaryText}
          style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-dim)', fontSize: 10.5 }}
        >
          {summaryText}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
        <button type="button" className="tool-btn" data-testid={`${idPrefix}-adopt-dir`} disabled={adopting} onClick={() => void runAdopt('root')}>
          <StudioIcon name="folder" size={11} /> {adopting ? t('telaGlobalAdoptingBtn') : t('telaGlobalAdoptDirBtn')}
        </button>
        <button type="button" className="tool-btn" data-testid={`${idPrefix}-adopt-exe`} disabled={adopting} onClick={() => void runAdopt('exe')}>
          {t('telaGlobalAdoptExeBtn')}
        </button>
        <button type="button" className="tool-btn" data-testid={`${idPrefix}-adopt-models`} disabled={adopting} onClick={() => void runAdopt('models')}>
          {t('telaGlobalAdoptModelsBtn')}
        </button>
        <button type="button" className="tool-btn" data-testid={`${idPrefix}-settings`} onClick={onOpenSettings}>
          <StudioIcon name="gear" size={11} /> {t('telaGlobalSettingsBtn')}
        </button>
      </div>
    </div>
  )
}
