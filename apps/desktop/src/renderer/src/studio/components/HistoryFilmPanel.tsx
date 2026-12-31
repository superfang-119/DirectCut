// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import { historyFilmFromProject, pilotCandidates, type HistoryFinding } from '../../../../shared/historyFilmModel'
import { historyFilmFindingsText } from '../historyFilmPresentation'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { buildMediaUrl, type StudioProject } from '../studioTypes'
import { StudioIcon } from '../../components/Icons'
import { PromptTextarea } from '../../components/PromptInput'

export const HistoryFilmPanel: React.FC<{
  project: StudioProject
  lang?: UILanguage
  onRefreshState: () => Promise<void>
  onOpenMusic: () => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
  onApplyRoomJson?: (roomJson: string | undefined, label?: string) => boolean | void | Promise<boolean | void>
  onNotify: (message: string, isError?: boolean) => void
}> = ({ project, lang, onRefreshState, onOpenMusic, onImportAudioToTimeline, onApplyRoomJson, onNotify }) => {
  const { t } = useStudioI18n(lang)
  const history = historyFilmFromProject(project)
  const candidates = useMemo(() => pilotCandidates(project), [project])
  const [selected, setSelected] = useState('')
  const [transcript, setTranscript] = useState('')
  const [actualCostUsd, setActualCostUsd] = useState(0)
  const [busy, setBusy] = useState('')
  const [findings, setFindings] = useState<HistoryFinding[]>([])
  const [error, setError] = useState('')
  const [batchResult, setBatchResult] = useState('')
  const [music, setMusic] = useState<{ outputPath: string; eventCount: number; peak: number; durationSec: number; engineLabel?: string } | null>(null)
  const [playing, setPlaying] = useState(false)
  const [roughCut, setRoughCut] = useState<{ outputPath: string; srtPath?: string; durationSec: number } | null>(null)
  const readyShotIds = useMemo(() => project.shots.filter((shot) => shot.takes.some((take) => take.outputPath.trim())).map((shot) => shot.id), [project])
  const current = candidates.find((candidate) => `${candidate.shotId}:${candidate.takeId}` === selected) || candidates[0]
  const bible = history?.bible || {}
  const schedule = history?.schedule || {}
  const sources = Array.isArray(bible.sources) ? bible.sources : []
  const claims = Array.isArray(bible.claims) ? bible.claims : []
  const scenes = Array.isArray(schedule.scenes) ? schedule.scenes : []
  const approved = history?.pilotApproval?.approved === true
  const requiresPilot = bible.requirePilotApproval === true

  useEffect(() => {
    if (current && selected !== `${current.shotId}:${current.takeId}`) setSelected(`${current.shotId}:${current.takeId}`)
  }, [current, selected])

  useEffect(() => {
    setTranscript(current?.expectedDialogue || '')
  }, [current?.shotId, current?.takeId, current?.expectedDialogue])

  useEffect(() => {
    const outputPath = history?.music?.outputPath
    setMusic(typeof outputPath === 'string' && outputPath ? {
      outputPath,
      eventCount: Number(history?.music?.eventCount || 0),
      peak: Number(history?.music?.peak || 0),
      durationSec: Number(history?.music?.durationSec || 0),
      engineLabel: typeof history?.music?.engineLabel === 'string' ? history.music.engineLabel : undefined
    } : null)
  }, [project.id, history?.music?.outputPath])

  if (!history) return null

  const failText = (result: { error?: string; data?: Record<string, unknown> | null } | null | undefined): string => {
    if (result?.error) return result.error
    if (typeof result?.data?.error === 'string') return result.data.error
    if (typeof result?.data?.message === 'string') return result.data.message
    return t('historyActionFailed')
  }

  const audit = async (): Promise<void> => {
    setBusy('audit')
    setError('')
    try {
      const result = await window.directStudio.callTool<{ findings?: HistoryFinding[]; errorCount?: number }>('manage_history_film', { action: 'audit', requirePilot: requiresPilot })
      setFindings(result.data?.findings || [])
      if (!result.ok) setError(failText(result))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const approve = async (): Promise<void> => {
    if (!current) {
      setError(t('historyNoCandidate'))
      return
    }
    setBusy('pilot')
    setError('')
    setBatchResult('')
    try {
      const result = await window.directStudio.callTool('manage_history_film', {
        action: 'approve_pilot', shotId: current.shotId, takeId: current.takeId,
        transcript, approved: true, actualCostUsd
      })
      if (!result.ok) {
        setError(failText(result))
        return
      }
      await onRefreshState()
      onNotify(t('historyApprovalDone'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const renderMusic = async (): Promise<void> => {
    setBusy('music')
    setError('')
    try {
      const result = await window.directCut?.callMcpTool?.('manage_music_studio', {
        action: 'render_regional_score', culture: String(bible.musicCulture || 'jawa'),
        target_duration_sec: Number(schedule.totalDurationSec || 60)
      })
      const data = result?.data as { outputPath?: string; eventCount?: number; peak?: number; durationSec?: number; engineLabel?: string; ok?: boolean } | undefined
      if (!result?.ok || data?.ok === false || !data?.outputPath) {
        setError(failText(result))
        return
      }
      setMusic({
        outputPath: data.outputPath, eventCount: Number(data.eventCount || 0),
        peak: Number(data.peak || 0), durationSec: Number(data.durationSec || 0),
        engineLabel: data.engineLabel
      })
      await onRefreshState()
      onNotify(t('historyMusicDone'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const batch = async (dryRun: boolean): Promise<void> => {
    setBusy(dryRun ? 'dry-run' : 'batch')
    setError('')
    setBatchResult('')
    try {
      const result = await window.directStudio.callTool('batch_render_shots', { dryRun, tier: 'draft' })
      const text = result.ok ? t('historyBatchAccepted') : failText(result)
      setBatchResult(text)
      if (!result.ok) setError(text)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const applyRoom = async (result: { updatedRoomJson?: string }): Promise<void> => {
    if (result.updatedRoomJson && onApplyRoomJson) await onApplyRoomJson(result.updatedRoomJson)
  }

  const transcribe = async (): Promise<void> => {
    if (!current) return
    setBusy('transcribe')
    setError('')
    try {
      const imported = await window.directStudio.callTool('import_media', { paths: [current.outputPath] })
      const first = Array.isArray(imported?.data?.imported) ? imported.data.imported[0] as Record<string, unknown> : null
      const assetId = typeof first?.id === 'string' ? first.id : ''
      if (!imported?.ok || !assetId) {
        setError(failText(imported))
        return
      }
      const result = await window.directStudio.callTool('transcribe_media', { asset_id: assetId, apply_to_captions: false, force: true })
      if (!result?.ok) {
        setError(failText(result))
        return
      }
      const transcriptResult = await window.directStudio.callTool('get_transcript', { asset_id: assetId, words: false })
      const rawSentences = Array.isArray(transcriptResult?.data?.sentences) ? transcriptResult.data.sentences : []
      const text = rawSentences.map((entry) => entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).text === 'string'
        ? String((entry as Record<string, unknown>).text).trim() : '').filter(Boolean).join(' ').trim()
      if (!text) {
        setError(t('historyTranscriptEmpty'))
        return
      }
      setTranscript(text)
      onNotify(t('historyTranscribeDone'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const previewLipSync = async (): Promise<void> => {
    if (!current) return
    setBusy('lip-sync')
    setError('')
    setBatchResult('')
    try {
      const voiceResult = await window.directStudio.callTool<{ outputPath?: string }>('synthesize_voiceover', {
        shotId: current.shotId,
        text: current.expectedDialogue,
        speaker: project.shots.find((shot) => shot.id === current.shotId)?.speaker || 'Narrator',
        engine: 'sapi', bindToShot: true, updateSubtitle: true
      })
      if (!voiceResult.ok || !voiceResult.data?.outputPath) {
        setError(failText(voiceResult))
        return
      }
      const result = await window.directStudio.callTool('apply_lip_sync', {
        shotId: current.shotId, audioPath: voiceResult.data.outputPath, dryRun: true
      })
      if (!result.ok || result.data?.ok === false) {
        setError(failText(result))
        return
      }
      await applyRoom(result)
      await onRefreshState()
      setBatchResult(t('historyLipSyncReady'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const appendShots = async (): Promise<void> => {
    setBusy('append')
    setError('')
    try {
      const result = await window.directStudio.callTool('studio_shots_to_timeline', {
        action: 'append', shotIds: readyShotIds, add_markers: true, sync_subtitles: true
      })
      if (!result.ok || result.data?.ok === false) {
        setError(failText(result))
        return
      }
      await applyRoom(result)
      onNotify(t('historyShotsTimelineDone'))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  const renderRoughCut = async (): Promise<void> => {
    if (!music || readyShotIds.length === 0) {
      setError(t('historyRoughCutNeedMedia'))
      return
    }
    setBusy('rough-cut')
    setError('')
    try {
      const width = Math.min(1280, project.targetWidth)
      const height = Math.round(width * project.targetHeight / project.targetWidth / 2) * 2
      const result = await window.directStudio.callTool<{ outputPath?: string; srtPath?: string; durationSec?: number }>('stitch_rough_cut', {
        shotIds: readyShotIds, width, height, bgmPath: music.outputPath, bgmVolume: 0.2, subtitles: true
      })
      if (!result.ok || !result.data?.outputPath) {
        setError(failText(result))
        return
      }
      setRoughCut({
        outputPath: result.data.outputPath,
        srtPath: result.data.srtPath,
        durationSec: Number(result.data.durationSec || 0)
      })
      await applyRoom(result)
      await onRefreshState()
      onNotify(t('historyRoughCutDone', { sec: Number(result.data.durationSec || 0).toFixed(1) }))
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="home-save-tpl-box history-film-panel" data-testid="history-film-panel" style={{ display: 'grid', gap: 12, marginBottom: 18, minWidth: 0, maxWidth: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17 }}>{t('historyTitle')}</h2>
          <div style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 4 }}>{String(bible.title || '')}</div>
        </div>
        <button className="btn btn-xs" type="button" data-testid="history-audit" disabled={Boolean(busy)} onClick={() => void audit()}>
          <StudioIcon name="shield" size={12} /> {t('historyAudit')}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12 }} data-testid="history-source-summary">
        <span className="uxsa-meta-badge">{t('historySourceCount', { count: sources.length })}</span>
        <span className="uxsa-meta-badge">{t('historyClaimCount', { count: claims.length })}</span>
        <span className="uxsa-meta-badge" data-testid="history-schedule-duration">{t('historyDuration', { sec: Number(schedule.totalDurationSec || 0).toFixed(1), count: scenes.length })}</span>
        <span className="uxsa-meta-badge">{t('historyCulture')}: {String(bible.musicCulture || '')}</span>
      </div>
      <div style={{ color: 'var(--text-dim)', fontSize: 11 }}>{t('historyAiDisclosure')}: {String(bible.aiDisclosure || '')}</div>

      <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--stroke)', paddingTop: 12 }} data-testid={approved ? 'history-pilot-approved' : 'history-pilot-pending'}>
        <strong style={{ fontSize: 13 }}>{approved ? t('historyApproved') : requiresPilot ? t('historyPending') : t('historyNoPilotRequired')}</strong>
        <label style={{ display: 'grid', gap: 5, fontSize: 11 }}>
          <span>{t('historyTakeLabel')}</span>
          <select className="select" data-testid="history-pilot-take" value={current ? `${current.shotId}:${current.takeId}` : ''} disabled={!requiresPilot || approved || candidates.length === 0} onChange={(event) => setSelected(event.target.value)}>
            {candidates.length === 0 && <option value="">{t('historyNoTake')}</option>}
            {candidates.map((candidate) => <option key={`${candidate.shotId}:${candidate.takeId}`} value={`${candidate.shotId}:${candidate.takeId}`}>{candidate.label}</option>)}
          </select>
        </label>
        {current && <video data-testid="history-pilot-preview" controls preload="metadata" src={buildMediaUrl(current.outputPath)} style={{ width: 'min(420px, 100%)', maxHeight: 180, background: 'var(--field)' }} />}
        <label style={{ display: 'grid', gap: 5, fontSize: 11 }}>
          <span>{t('historyTranscriptLabel')}</span>
          <PromptTextarea rows={3} value={transcript} onChange={setTranscript} lang={lang} data-testid="history-transcript-input" />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-xs" type="button" data-testid="history-transcribe" disabled={Boolean(busy) || !current} onClick={() => void transcribe()}>{t('historyTranscribe')}</button>
          <button className="btn btn-xs" type="button" data-testid="history-lip-sync-preview" disabled={Boolean(busy) || !current} onClick={() => void previewLipSync()}>{t('historyLipSyncPreview')}</button>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
          <span>{t('historyPilotCost')}</span>
          <input className="input" style={{ width: 120 }} type="number" min={0} step={0.01} value={actualCostUsd} data-testid="history-pilot-cost" onChange={(event) => setActualCostUsd(Math.max(0, Number(event.target.value)))} />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-xs dc-canvas-hub-btn" type="button" data-testid="history-approve-pilot" disabled={Boolean(busy) || !requiresPilot || approved || !current} onClick={() => void approve()}>{t('historyApprovePilot')}</button>
          <button className="btn btn-xs" type="button" data-testid="history-batch-dry-run" disabled={Boolean(busy)} onClick={() => void batch(true)}>{t('historyPreviewBatch')}</button>
          <button className="btn btn-xs" type="button" data-testid="history-batch-real" disabled={Boolean(busy)} onClick={() => void batch(false)}>{t('historyBatch')}</button>
        </div>
        {batchResult && <div data-testid="history-batch-result" style={{ fontSize: 11 }}>{batchResult}</div>}
      </div>

      <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--stroke)', paddingTop: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-xs" type="button" data-testid="history-render-music" disabled={Boolean(busy)} onClick={() => void renderMusic()}>
            <StudioIcon name="music" size={12} /> {busy === 'music' ? t('historyMusicBusy') : t('historyMusic')}
          </button>
          {music && <>
            <button className="btn btn-xs" type="button" data-testid="history-music-to-timeline" disabled={!onImportAudioToTimeline} onClick={() => { if (onImportAudioToTimeline) void onImportAudioToTimeline(music.outputPath) }}>{t('historyTimeline')}</button>
            <button className="btn btn-xs" type="button" data-testid="history-open-music" onClick={onOpenMusic}>{t('historyOpenMusic')}</button>
            <button className="btn btn-xs" type="button" data-testid="history-shots-timeline" disabled={Boolean(busy) || readyShotIds.length === 0} onClick={() => void appendShots()}>{t('historyShotsTimeline')}</button>
            <button className="btn btn-xs" type="button" data-testid="history-rough-cut" disabled={Boolean(busy) || !music || readyShotIds.length === 0} title={t('historyRoughCutNeedMedia')} onClick={() => void renderRoughCut()}>{busy === 'rough-cut' ? t('historyRoughCutBusy') : t('historyRoughCut')}</button>
          </>}
        </div>
        <div style={{ color: 'var(--text-dim)', fontSize: 11 }}>{t('historyMusicHint')}</div>
        {music && <>
          <audio data-testid="history-music-player" data-playing={playing} controls preload="metadata" src={buildMediaUrl(music.outputPath)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} style={{ width: 'min(520px, 100%)' }} />
          <span data-testid="history-music-stats" style={{ fontSize: 11 }}>{music.durationSec.toFixed(1)}s · 48kHz · 2ch · {music.eventCount} events · peak {music.peak.toFixed(2)}</span>
          {music.engineLabel && <span data-testid="history-music-engine" style={{ fontSize: 11, color: 'var(--text-dim)' }}>{music.engineLabel}</span>}
          {roughCut && <video data-testid="history-rough-cut-player" controls preload="metadata" src={buildMediaUrl(roughCut.outputPath)} style={{ width: 'min(520px, 100%)', maxHeight: 240, background: 'var(--field)' }} />}
        </>}
      </div>

      {findings.length > 0 && <div role="status" data-testid="history-findings" style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>{historyFilmFindingsText(findings, lang)}</div>}
      {error && <div role="alert" data-testid="history-action-error" style={{ color: 'var(--red)', fontSize: 11 }}>{error}</div>}
    </section>
  )
}
