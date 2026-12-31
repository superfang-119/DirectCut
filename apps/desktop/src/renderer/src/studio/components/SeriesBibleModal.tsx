// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useState } from 'react'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { ModalShell } from '../../components/ui/ModalShell'
import { SeriesCharacterLockEditor } from './SeriesCharacterLockEditor'

interface SeriesWardrobeItem {
  id: string
  label: string
  filePath?: string
  promptFragment?: string
  isDefault?: boolean
}

interface SeriesCharItem {
  id: string
  name: string
  basePrompt?: string
  wardrobes?: SeriesWardrobeItem[]
  voiceProfile?: {
    engine?: string
    voiceId?: string
    toneNotes?: string
    speakerRefAudio?: string
    voiceDescription?: string
    medianF0Hz?: number
    sampleRate?: number
  }
}

export interface SeriesBibleSummary {
  id: string
  title: string
  genre?: string
  aspectRatio?: string
  visualStyleLock?: string
  revision: number
  characters: SeriesCharItem[]
  scenes: Array<{ id: string; name: string }>
  props: Array<{ id: string; name: string }>
  updatedAt?: string
}

interface SyncStatus {
  mounted: boolean
  inSync: boolean
  bibleId?: string
  mountedRevision?: number
  latestRevision?: number
  outdatedCount?: number
}

export interface SeriesBibleModalProps {
  lang?: UILanguage
  open: boolean
  projectTitle?: string
  onClose: () => void
  onSynced?: () => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

export const SeriesBibleModal: React.FC<SeriesBibleModalProps> = ({
  lang,
  open,
  projectTitle,
  onClose,
  onSynced,
  onNotify
}) => {
  const { t } = useStudioI18n(lang)
  const [bibles, setBibles] = useState<SeriesBibleSummary[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null)
  const [styleLockDraft, setStyleLockDraft] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [wardrobeOverrides, setWardrobeOverrides] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const api = window.directStudio
    if (!api?.callTool) return
    const [listRes, syncRes] = await Promise.all([
      api.callTool<{ bibles?: SeriesBibleSummary[] }>('manage_series_bible', { action: 'list' }),
      api.callTool<SyncStatus>('manage_series_bible', { action: 'check_sync' })
    ])
    if (listRes.ok && listRes.data?.bibles) {
      setBibles(listRes.data.bibles)
      setSelectedId((prev) => {
        if (prev && listRes.data!.bibles!.some((b) => b.id === prev)) return prev
        return listRes.data!.bibles![0]?.id || ''
      })
    }
    if (syncRes.ok && syncRes.data) setSyncStatus(syncRes.data)
  }, [])

  useEffect(() => {
    if (open) {
      setNewTitle(projectTitle ? `${projectTitle}` : '')
      void refresh()
    }
  }, [open, projectTitle, refresh])

  const activeBible = bibles.find((b) => b.id === selectedId) || null

  useEffect(() => {
    setStyleLockDraft(activeBible?.visualStyleLock || '')
    setWardrobeOverrides({})
  }, [activeBible?.id, activeBible?.visualStyleLock])

  if (!open) return null

  const handlePromote = async () => {
    setBusy(true)
    try {
      const res = await window.directStudio.callTool<{ bible?: SeriesBibleSummary }>('manage_series_bible', {
        action: 'promote_from_project',
        title: newTitle.trim() || projectTitle || t('sbDefaultTitle'),
        visualStyleLock: styleLockDraft.trim()
      })
      if (!res.ok) {
        onNotify(res.error || t('sbPromoteFailed'), true)
        return
      }
      await refresh()
      if (res.data?.bible?.id) setSelectedId(res.data.bible.id)
      onNotify(t('sbPromoteSuccess'))
    } finally {
      setBusy(false)
    }
  }

  const handleMountSync = async () => {
    if (!activeBible) return
    setBusy(true)
    try {
      const res = await window.directStudio.callTool<{ addedCount?: number; updatedCount?: number }>('manage_series_bible', {
        action: 'mount_to_project',
        bibleId: activeBible.id,
        wardrobeOverrides,
        applyStyleLock: true
      })
      if (!res.ok) {
        onNotify(res.error || t('sbMountFailed'), true)
        return
      }
      await refresh()
      await onSynced?.()
      onNotify(t('sbMountSuccess', { added: res.data?.addedCount ?? 0, updated: res.data?.updatedCount ?? 0 }))
    } finally {
      setBusy(false)
    }
  }

  const handleExport = async () => {
    if (!activeBible) return
    setBusy(true)
    try {
      const res = await window.directStudio.callTool<{ markdownPath?: string }>('manage_series_bible', {
        action: 'export_bundle',
        bibleId: activeBible.id
      })
      if (!res.ok) {
        onNotify(res.error || t('sbExportFailed'), true)
        return
      }
      onNotify(t('sbExportSuccess', { path: res.data?.markdownPath || '' }))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveStyleLock = async () => {
    if (!activeBible) return
    setBusy(true)
    try {
      const res = await window.directStudio.callTool('manage_series_bible', {
        action: 'update',
        bibleId: activeBible.id,
        visualStyleLock: styleLockDraft.trim()
      })
      if (!res.ok) {
        onNotify(res.error || t('sbUpdateFailed'), true)
        return
      }
      await refresh()
      onNotify(t('sbUpdateSuccess'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      busy={busy}
      ariaLabel={t('sbModalTitle')}
      data-testid="modal-series-bible"
      sheetClassName="modal-card"
    >
      <div className="panel-header">
        <span className="panel-title">
          <StudioIcon name="layers" size={14} /> {t('sbModalTitle')}
        </span>
        {syncStatus?.mounted && (
          <span className={`wb-pill ${syncStatus.inSync ? 'green' : 'accent'}`}>
            {syncStatus.inSync
              ? t('sbInSync', { rev: syncStatus.latestRevision ?? 1 })
              : t('sbOutOfSync', { mounted: syncStatus.mountedRevision ?? 0, latest: syncStatus.latestRevision ?? 1 })}
          </span>
        )}
        <button type="button" className="btn btn-xs" onClick={onClose}>{t('commonClose')}</button>
      </div>

      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '72vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 180 }}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={t('sbNewTitlePlaceholder')}
          />
          <button
            type="button"
            className="btn btn-xs"
            data-testid="btn-bible-promote-current"
            disabled={busy}
            onClick={() => void handlePromote()}
          >
            <StudioIcon name="plus" size={12} /> {t('sbPromoteBtn')}
          </button>
        </div>

        {bibles.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-faint)', border: '1px dashed var(--stroke)', borderRadius: 10 }}>
            {t('sbEmptyHint')}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 12, minHeight: 200 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {bibles.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  data-testid={`sb-item-${b.id}`}
                  className={`pill-btn ${selectedId === b.id ? 'active' : ''}`}
                  style={{ justifyContent: 'space-between', width: '100%' }}
                  onClick={() => setSelectedId(b.id)}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.title}</span>
                  <span className="mono" style={{ fontSize: 10 }}>v{b.revision}</span>
                </button>
              ))}
            </div>

            {activeBible && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{activeBible.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                      {t('sbSummaryMeta', {
                        chars: activeBible.characters.length,
                        scenes: activeBible.scenes.length,
                        props: activeBible.props.length,
                        rev: activeBible.revision
                      })}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-xs"
                      disabled={busy}
                      onClick={() => void handleExport()}
                    >
                      {t('sbExportBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-accent btn-xs"
                      data-testid="btn-bible-mount-sync"
                      disabled={busy}
                      onClick={() => void handleMountSync()}
                    >
                      {t('sbMountBtn')}
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={styleLockDraft}
                    onChange={(e) => setStyleLockDraft(e.target.value)}
                    placeholder={t('sbStyleLockPlaceholder')}
                  />
                  <button type="button" className="btn btn-xs" disabled={busy} onClick={() => void handleSaveStyleLock()}>
                    {t('sbSaveStyleBtn')}
                  </button>
                </div>

                {activeBible.characters.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-dim)' }}>
                      {t('sbCharactersHeading')}
                    </div>
                    {activeBible.characters.map((ch) => (
                      <div
                        key={ch.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: 'var(--panel)',
                          border: '1px solid var(--stroke)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: 'wrap'
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>{ch.name}</div>
                          {(ch.voiceProfile?.voiceId || ch.voiceProfile?.speakerRefAudio || ch.voiceProfile?.voiceDescription) && (
                            <div style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                              {ch.voiceProfile.engine || 'indextts'}
                              {ch.voiceProfile.voiceId ? ` · ${ch.voiceProfile.voiceId}` : ''}
                              {ch.voiceProfile.medianF0Hz ? ` · F0 ${ch.voiceProfile.medianF0Hz}Hz` : ''}
                              {ch.voiceProfile.sampleRate ? ` · ${Math.round(ch.voiceProfile.sampleRate / 1000)}kHz` : ''}
                            </div>
                          )}
                        </div>
                        {ch.wardrobes && ch.wardrobes.length > 0 && (
                          <select
                            className="input"
                            style={{ width: 150 }}
                            value={wardrobeOverrides[ch.id] || ''}
                            onChange={(e) =>
                              setWardrobeOverrides((prev) => ({ ...prev, [ch.id]: e.target.value }))
                            }
                          >
                            <option value="">{t('sbWardrobeDefault')}</option>
                            {ch.wardrobes.map((w) => (
                              <option key={w.id} value={w.id}>{w.label}</option>
                            ))}
                          </select>
                        )}
                        <div style={{ flexBasis: '100%' }}>
                          <SeriesCharacterLockEditor bibleId={activeBible.id} character={ch} lang={lang} onChanged={refresh} onNotify={onNotify} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  )
}
