import { useCallback, useRef, useState } from 'react'
import type { FolderDraftMode } from '../components/MediaLibraryPane'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  applyClipAttributesToProject,
  applyTimelineTrimClipsToProject,
  clampClipFades,
  clampTransformOffsets,
  hasClipFreeCropFreedom,
  clipPlaysSource,
  clipSourceLength,
  clipSourceTimeAt,
  cloneClipDeep,
  closeAllGaps,
  defaultColorGrade,
  defaultTextStyle,
  dropAssetOntoTimeline,
  duplicateClipsInProject,
  ensureUnlockedTrack,
  expandLinkedClipIds,
  extractClipAttributes,
  fitClipTransform,
  freezeClipAtPlayhead,
  isTrackLocked,
  makeRoomForTransitions,
  makeUuid,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  projectDuration,
  removeClipsFromProject,
  resolveOverlapsInProject,
  retimeClipDuration,
  reverseClipsInProject,
  rippleTrimHead,
  rippleTrimTail,
  shiftClipTransform,
  splitProjectAt,
  type Clip,
  type ColorGrade,
  type CopiedClipAttributes,
  type MediaAsset,
  type Project,
  type SpeedRamp,
  type Track
} from '../types/project'

export interface SharedClipClipboard {
  clips: Clip[]
  assets: MediaAsset[]
}

export function findAvailableVideoTrack(p: Project, start: number, duration: number, preferOverlay = false): string {
  const tracks = p.videoTracks
  const startIdx = preferOverlay && tracks.length > 1 ? 1 : 0
  for (let i = startIdx; i < tracks.length; i++) {
    const tr = tracks[i]
    if (tr.locked) continue
    const busy = p.clips.some((c) => c.trackID === tr.id && c.start < start + duration - 1e-4 && c.start + c.duration > start + 1e-4)
    if (!busy) return tr.id
  }
  return (tracks.find((t) => !t.locked) ?? tracks[0]).id
}

interface UseTimelineActionsOptions {
  language: AppLanguage
  projectRef: React.MutableRefObject<Project>
  playheadRef: React.MutableRefObject<number>
  selectedClipIdRef: React.MutableRefObject<string | null>
  selectedClipIdsRef: React.MutableRefObject<Set<string>>
  clipClipboardRef: React.MutableRefObject<SharedClipClipboard | null>
  waveformsRef?: React.MutableRefObject<Record<string, ArrayLike<number>>>
  activeFolderId: string | null
  folderDraftMode: FolderDraftMode
  folderDraftName: string
  setActiveFolderId: (id: string | null) => void
  setFolderDraftMode: (mode: FolderDraftMode) => void
  setFolderDraftName: (name: string) => void
  mutateProject: (fn: (prev: Project) => Project, amendTag?: string) => void
  liveProject: (fn: (prev: Project) => Project) => void
  commitLive: () => void
  selectSingleClip: (id: string | null) => void
  updateSelection: (ids: Set<string>, primaryId: string | null) => void
  seekTo: (t: number, scrubAudio?: boolean) => void
  showToast: (msg: string, ms?: number) => void
  carryOverlays?: boolean
}

export function useTimelineActions({
  language,
  projectRef,
  playheadRef,
  selectedClipIdRef,
  selectedClipIdsRef,
  clipClipboardRef,
  waveformsRef,
  activeFolderId,
  folderDraftMode,
  folderDraftName,
  setActiveFolderId,
  setFolderDraftMode,
  setFolderDraftName,
  mutateProject,
  liveProject,
  commitLive,
  selectSingleClip,
  updateSelection,
  seekTo,
  showToast,
  carryOverlays = false
}: UseTimelineActionsOptions) {
  const carryOverlaysRef = useRef(carryOverlays)
  carryOverlaysRef.current = carryOverlays
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const [silenceCutBusy, setSilenceCutBusy] = useState(false)
  const [copiedAttrs, setCopiedAttrs] = useState<CopiedClipAttributes | null>(null)
  const copiedAttrsRef = useRef<CopiedClipAttributes | null>(copiedAttrs)
  copiedAttrsRef.current = copiedAttrs
  const copiedGradeRef = useRef<ColorGrade | null>(null)
  const mutedGainRestoreRef = useRef<Map<string, number>>(new Map())
  const pendingOverlapKeepIdsRef = useRef<Set<string>>(new Set())
  const trimOriginClipsRef = useRef<Map<string, Clip>>(new Map())
  const retimeOriginProjectRef = useRef<Project | null>(null)

  const appendAssetToTimeline = useCallback((asset: MediaAsset) => {
    const primaryClipId = makeUuid()
    mutateProject((prev) => {
      let nextProj = prev
      const start = projectDuration(nextProj) > 0.11 ? nextProj.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0) : 0
      const linkId = asset.kind === 'video' && asset.hasAudio ? makeUuid() : undefined
      const added: Clip[] = []

      if (asset.kind === 'audio') {
        const aRes = ensureUnlockedTrack(nextProj, 'audio')
        nextProj = aRes.project
        added.push({
          id: primaryClipId,
          trackID: aRes.trackId,
          kind: 'audio',
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: defaultTextStyle('Text')
        })
      } else {
        const vRes = ensureUnlockedTrack(nextProj, 'video')
        nextProj = vRes.project
        added.push({
          id: primaryClipId,
          trackID: vRes.trackId,
          kind: asset.kind,
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          linkID: linkId,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: defaultTextStyle('Text'),
          grade: defaultColorGrade()
        })
        if (linkId) {
          const aRes = ensureUnlockedTrack(nextProj, 'audio')
          nextProj = aRes.project
          added.push({
            id: makeUuid(),
            trackID: aRes.trackId,
            kind: 'audio',
            assetID: asset.id,
            start,
            duration: asset.duration,
            sourceStart: 0,
            speed: 1,
            fadeIn: 0,
            fadeOut: 0,
            gainDB: 0,
            linkID: linkId,
            color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
            text: defaultTextStyle('Text')
          })
        }
      }
      return { ...nextProj, clips: [...nextProj.clips, ...added] }
    })
    selectSingleClip(primaryClipId)
  }, [mutateProject, selectSingleClip])

  const handleDropGeneratorAt = useCallback(
    (kind: 'text' | 'solid', startSec: number, trackId?: string) => {
      const start = Math.max(0, startSec)
      const duration = 3.0
      const newId = makeUuid()
      mutateProject((prev) => {
        let nextProj = prev
        let targetTrackId = trackId
        if (targetTrackId === '__new_video__') {
          const newTrack: Track = {
            id: makeUuid(),
            kind: 'video',
            hidden: false,
            muted: false,
            gainDB: 0,
            solo: false,
            locked: false,
            duckDB: -12
          }
          nextProj = { ...nextProj, videoTracks: [...nextProj.videoTracks, newTrack] }
          targetTrackId = newTrack.id
        } else if (!targetTrackId || isTrackLocked(nextProj, targetTrackId)) {
          targetTrackId = findAvailableVideoTrack(nextProj, start, duration, kind === 'text')
        }
        const clip: Clip =
          kind === 'text'
            ? {
                id: newId,
                trackID: targetTrackId,
                kind: 'text',
                start,
                duration,
                sourceStart: 0,
                speed: 1,
                fadeIn: 0.2,
                fadeOut: 0.2,
                gainDB: 0,
                color: { r: 0, g: 0, b: 0, a: 0 },
                text: defaultTextStyle('New Title')
              }
            : {
                id: newId,
                trackID: targetTrackId,
                kind: 'solid',
                start,
                duration,
                sourceStart: 0,
                speed: 1,
                fadeIn: 0.2,
                fadeOut: 0.2,
                gainDB: 0,
                color: { r: 0.16, g: 0.28, b: 0.42, a: 1 },
                text: defaultTextStyle('Text'),
                grade: defaultColorGrade()
              }
        return resolveOverlapsInProject({ ...nextProj, clips: [...nextProj.clips, clip] }, new Set([newId]))
      })
      selectSingleClip(newId)
    },
    [mutateProject, selectSingleClip]
  )

  const handleDropCubeOnClip = useCallback(
    (clipId: string | null, cubePath: string) => {
      if (!cubePath) return
      const targetIds = clipId
        ? new Set([clipId])
        : selectedClipIdsRef.current.size > 0
          ? selectedClipIdsRef.current
          : selectedClipIdRef.current
            ? new Set([selectedClipIdRef.current])
            : new Set<string>()
      if (targetIds.size === 0) {
        showToast(language === 'zh-CN' ? '请将 .cube LUT 拖放到视频/图片片段上' : 'Drop .cube LUT onto a video/image clip', 2200)
        return
      }
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (!targetIds.has(c.id) || isTrackLocked(prev, c.trackID) || c.kind === 'audio' || c.kind === 'text') return c
          return {
            ...c,
            grade: { ...(c.grade ?? defaultColorGrade()), look: cubePath, lookIntensity: c.grade?.lookIntensity || 1 }
          }
        })
      }))
      const lutName = cubePath.split(/[\\/]/).pop() || 'LUT'
      showToast(language === 'zh-CN' ? `已应用 3D LUT：${lutName}` : `Applied 3D LUT: ${lutName}`, 2200)
    },
    [language, mutateProject, selectedClipIdRef, selectedClipIdsRef, showToast]
  )

  const handleDropAssetAt = useCallback((assetId: string, startSec: number, trackId?: string) => {
    const asset = projectRef.current.assets.find((a) => a.id === assetId)
    if (!asset) return
    let curProj = projectRef.current
    let resolvedTrackId = trackId
    if (trackId === '__new_video__' || trackId === '__new_audio__') {
      const kind: 'video' | 'audio' = trackId === '__new_audio__' ? 'audio' : 'video'
      const created: Track = {
        id: makeUuid(),
        kind,
        hidden: false,
        muted: false,
        gainDB: 0,
        solo: false,
        locked: false,
        duckDB: -12
      }
      curProj =
        kind === 'video'
          ? { ...curProj, videoTracks: [...curProj.videoTracks, created] }
          : { ...curProj, audioTracks: [...curProj.audioTracks, created] }
      resolvedTrackId = created.id
    }
    const res = dropAssetOntoTimeline(curProj, asset, startSec, resolvedTrackId)
    if (!res.primaryClipId) {
      showToast(ex.toastTrackLocked, 2000)
      return
    }
    mutateProject(() => res.project)
    selectSingleClip(res.primaryClipId)
  }, [ex.toastTrackLocked, mutateProject, projectRef, selectSingleClip, showToast])

  const handleAddTitle = useCallback(() => {
    const start = Math.max(0, playheadRef.current)
    const duration = 3.0
    const newId = makeUuid()
    mutateProject((prev) =>
      resolveOverlapsInProject(
        {
          ...prev,
          clips: [
            ...prev.clips,
            {
              id: newId,
              trackID: findAvailableVideoTrack(prev, start, duration, true),
              kind: 'text',
              start,
              duration,
              sourceStart: 0,
              speed: 1,
              fadeIn: 0.2,
              fadeOut: 0.2,
              gainDB: 0,
              color: { r: 0, g: 0, b: 0, a: 0 },
              text: defaultTextStyle('New Title')
            }
          ]
        },
        new Set([newId])
      )
    )
    selectSingleClip(newId)
  }, [mutateProject, playheadRef, selectSingleClip])

  const handleAddSolid = useCallback(() => {
    const start = Math.max(0, playheadRef.current)
    const duration = 3.0
    const newId = makeUuid()
    mutateProject((prev) =>
      resolveOverlapsInProject(
        {
          ...prev,
          clips: [
            ...prev.clips,
            {
              id: newId,
              trackID: findAvailableVideoTrack(prev, start, duration, false),
              kind: 'solid',
              start,
              duration,
              sourceStart: 0,
              speed: 1,
              fadeIn: 0.2,
              fadeOut: 0.2,
              gainDB: 0,
              color: { r: 0.16, g: 0.28, b: 0.42, a: 1 },
              text: defaultTextStyle('Text'),
              grade: defaultColorGrade()
            }
          ]
        },
        new Set([newId])
      )
    )
    selectSingleClip(newId)
  }, [mutateProject, playheadRef, selectSingleClip])

  const handleAddTrack = useCallback((kind: 'video' | 'audio') => {
    const newTrack: Track = {
      id: makeUuid(),
      kind,
      hidden: false,
      muted: false,
      gainDB: 0,
      solo: false,
      locked: false,
      duckDB: -12
    }
    mutateProject((prev) =>
      kind === 'video'
        ? { ...prev, videoTracks: [...prev.videoTracks, newTrack] }
        : { ...prev, audioTracks: [...prev.audioTracks, newTrack] }
    )
    showToast(kind === 'video' ? ex.toastAddedVideoTrack : ex.toastAddedAudioTrack, 1800)
  }, [ex.toastAddedAudioTrack, ex.toastAddedVideoTrack, mutateProject, showToast])

  const handleDeleteTrack = useCallback((track: Track) => {
    mutateProject((prev) => {
      const list = track.kind === 'video' ? prev.videoTracks : prev.audioTracks
      if (list.length <= 1 || list[0].id === track.id) return prev
      const nextClips = prev.clips.filter((c) => c.trackID !== track.id)
      if (track.kind === 'video') {
        return { ...prev, videoTracks: prev.videoTracks.filter((t) => t.id !== track.id), clips: nextClips }
      }
      return {
        ...prev,
        audioTracks: prev.audioTracks
          .filter((t) => t.id !== track.id)
          .map((t) => (t.duckUnder === track.id ? { ...t, duckUnder: undefined } : t)),
        clips: nextClips
      }
    })
  }, [mutateProject])

  const handleCloseGaps = useCallback(() => {
    const res = closeAllGaps(projectRef.current)
    if (!res.changed) {
      showToast(ex.toastNoGaps, 2000)
      return
    }
    mutateProject(() => res.project)
    showToast(ex.toastClosedGaps, 2000)
  }, [ex.toastClosedGaps, ex.toastNoGaps, mutateProject, projectRef, showToast])

  const handleDuplicateClips = useCallback((clipIds?: Set<string>) => {
    const targets = clipIds && clipIds.size > 0
      ? clipIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (targets.size === 0) return
    const res = duplicateClipsInProject(projectRef.current, targets)
    if (res.newClipIds.length === 0) return
    mutateProject(() => res.project)
    updateSelection(new Set(res.newClipIds), res.primaryNewId)
  }, [mutateProject, projectRef, selectedClipIdRef, selectedClipIdsRef, updateSelection])

  const handleToggleMuteClips = useCallback((clipIds?: Set<string>) => {
    const targets = clipIds && clipIds.size > 0
      ? clipIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (targets.size === 0) return
    mutateProject((prev) => {
      const groupIds = new Set<string>()
      let primaryClip: Clip | undefined
      for (const c of prev.clips) {
        if (!targets.has(c.id) || isTrackLocked(prev, c.trackID)) continue
        if (!primaryClip) primaryClip = c
        groupIds.add(c.id)
        if (c.linkID) {
          for (const other of prev.clips) {
            if (other.linkID === c.linkID && !isTrackLocked(prev, other.trackID)) groupIds.add(other.id)
          }
        }
      }
      if (!primaryClip || groupIds.size === 0) return prev
      const isMuted = primaryClip.gainDB <= -59.5
      return {
        ...prev,
        clips: prev.clips.map((c) => {
          if (!groupIds.has(c.id)) return c
          if (isMuted) return { ...c, gainDB: mutedGainRestoreRef.current.get(c.id) ?? 0 }
          mutedGainRestoreRef.current.set(c.id, c.gainDB)
          return { ...c, gainDB: -60 }
        })
      }
    })
  }, [mutateProject, selectedClipIdRef, selectedClipIdsRef])

  const handleDeleteClips = useCallback((clipIds: Set<string>, ripple: boolean) => {
    if (clipIds.size === 0) return
    mutateProject((prev) => {
      const ids = new Set<string>()
      for (const c of prev.clips) {
        if (!clipIds.has(c.id)) continue
        ids.add(c.id)
        if (c.linkID) prev.clips.filter((o) => o.linkID === c.linkID).forEach((o) => ids.add(o.id))
      }
      return removeClipsFromProject(prev, ids, ripple)
    })
    updateSelection(new Set(), null)
  }, [mutateProject, updateSelection])

  const handleCopyAttributes = useCallback((clipId?: string) => {
    const id = clipId ?? selectedClipIdRef.current
    if (!id) return
    const clip = projectRef.current.clips.find((c) => c.id === id)
    if (!clip) return
    const name =
      clip.kind === 'text'
        ? clip.text.string || ex.inspTitle
        : clip.kind === 'solid'
          ? ex.inspSolid
          : projectRef.current.assets.find((a) => a.id === clip.assetID)?.name ?? ex.inspClip
    setCopiedAttrs(extractClipAttributes(clip, name))
    showToast(`${ex.toastCopiedAttrs} ${name}`, 2000)
  }, [ex.inspClip, ex.inspSolid, ex.inspTitle, ex.toastCopiedAttrs, projectRef, selectedClipIdRef, showToast])

  const handlePasteAttributes = useCallback((targetIds?: Set<string>) => {
    const copied = copiedAttrsRef.current
    if (!copied) {
      showToast(ex.toastCopyAttrsFirst, 2200)
      return
    }
    const ids = targetIds && targetIds.size > 0
      ? targetIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (ids.size === 0) return
    const res = applyClipAttributesToProject(projectRef.current, ids, copied)
    if (res.updatedCount === 0) {
      showToast(ex.toastNoCompatibleClips, 2200)
      return
    }
    mutateProject(() => res.project)
    showToast(`${ex.toastPastedAttrs} ${res.updatedCount}`, 2200)
  }, [ex.toastCopyAttrsFirst, ex.toastNoCompatibleClips, ex.toastPastedAttrs, mutateProject, projectRef, selectedClipIdRef, selectedClipIdsRef, showToast])

  const handleRemoveSilences = useCallback(async (clipId?: string) => {
    if (!window.directCut?.removeSilences || silenceCutBusy) return
    setSilenceCutBusy(true)
    try {
      const res = await window.directCut.removeSilences({
        clipId,
        thresholdDb: -36,
        minSilenceSec: 0.45,
        paddingSec: 0.08,
        dryRun: false
      })
      if (!res.ok) {
        showToast(res.error || ex.toastNoSilences, 3200)
        return
      }
      const removedCount = res.report?.segments_removed ?? 0
      const removedSec = res.report?.removed_seconds ?? 0
      if (res.roomJson && removedCount > 0) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        mutateProject(() => normalizeLoadedProject((parsed.project ?? parsed) as Project))
        showToast(`${ex.toastCutSilencesDone}: ${removedCount} (−${removedSec.toFixed(2)}s)`, 3600)
      } else {
        showToast(ex.toastNoSilences, 2600)
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 3200)
    } finally {
      setSilenceCutBusy(false)
    }
  }, [ex.toastCutSilencesDone, ex.toastNoSilences, mutateProject, showToast, silenceCutBusy])

  const handleRippleTrim = useCallback((side: 'head' | 'tail') => {
    const t = playheadRef.current
    const curProj = projectRef.current
    const minDur = 1 / Math.max(1, curProj.fps)
    let target = selectedClipIdRef.current ? curProj.clips.find((c) => c.id === selectedClipIdRef.current) : undefined
    if (!target || t <= target.start + minDur || t >= target.start + target.duration - minDur) {
      target = curProj.clips.find(
        (c) => !isTrackLocked(curProj, c.trackID) && t > c.start + minDur && t < c.start + c.duration - minDur
      )
    }
    if (!target) return
    if (side === 'head') {
      const res = rippleTrimHead(curProj, target.id, t)
      if (!res.trimmed) return
      mutateProject(() => res.project)
      seekTo(res.newPlayhead)
    } else {
      const res = rippleTrimTail(curProj, target.id, t)
      if (!res.trimmed) return
      mutateProject(() => res.project)
    }
  }, [mutateProject, playheadRef, projectRef, seekTo, selectedClipIdRef])

  const handleMoveAssetToFolder = useCallback((assetId: string, folderId: string | null) => {
    mutateProject((prev) => ({
      ...prev,
      folders: (prev.folders ?? []).map((f) => {
        const ids = normalizeFolderAssetIds(f).filter((id) => id !== assetId)
        if (folderId && f.id === folderId) ids.push(assetId)
        return { ...f, assetIDs: ids }
      })
    }))
  }, [mutateProject])

  const handleToggleHideAsset = useCallback((assetId: string) => {
    mutateProject((prev) => {
      const cur = new Set(prev.hiddenMedia ?? [])
      if (cur.has(assetId)) cur.delete(assetId)
      else cur.add(assetId)
      const list = Array.from(cur)
      return { ...prev, hiddenMedia: list.length > 0 ? list : undefined }
    })
  }, [mutateProject])

  const handleCommitFolderDraft = useCallback(() => {
    const name = folderDraftName.trim()
    const mode = folderDraftMode
    setFolderDraftMode(null)
    setFolderDraftName('')
    if (!name || !mode) return

    if (mode.kind === 'create') {
      const newFolderId = makeUuid()
      mutateProject((prev) => {
        const cleaned = (prev.folders ?? []).map((f) =>
          mode.moveAssetId
            ? { ...f, assetIDs: normalizeFolderAssetIds(f).filter((id) => id !== mode.moveAssetId) }
            : f
        )
        return {
          ...prev,
          folders: [...cleaned, { id: newFolderId, name, assetIDs: mode.moveAssetId ? [mode.moveAssetId] : [] }]
        }
      })
      setActiveFolderId(newFolderId)
    } else if (mode.kind === 'rename') {
      mutateProject((prev) => ({
        ...prev,
        folders: (prev.folders ?? []).map((f) => (f.id === mode.folderId ? { ...f, name } : f))
      }))
    }
  }, [folderDraftMode, folderDraftName, mutateProject, setActiveFolderId, setFolderDraftMode, setFolderDraftName])

  const handleDeleteFolder = useCallback((folderId: string) => {
    mutateProject((prev) => {
      const next = (prev.folders ?? []).filter((f) => f.id !== folderId)
      return { ...prev, folders: next.length > 0 ? next : undefined }
    })
    if (activeFolderId === folderId) setActiveFolderId(null)
  }, [activeFolderId, mutateProject, setActiveFolderId])

  const updateSelectedGrade = useCallback(
    (patch: Partial<ColorGrade>, commit = false) => {
      const targets = selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
      if (targets.size === 0) return
      liveProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (!targets.has(c.id) || isTrackLocked(prev, c.trackID) || c.kind === 'audio' || c.kind === 'text') return c
          return { ...c, grade: { ...(c.grade ?? defaultColorGrade()), ...patch } }
        })
      }))
      if (commit) commitLive()
    },
    [commitLive, liveProject, selectedClipIdRef, selectedClipIdsRef]
  )

  const getSelectionSet = useCallback((): Set<string> => {
    if (selectedClipIdsRef.current.size > 0) return new Set(selectedClipIdsRef.current)
    if (selectedClipIdRef.current) return new Set([selectedClipIdRef.current])
    return new Set<string>()
  }, [selectedClipIdRef, selectedClipIdsRef])

  const applyClipPatchToProject = useCallback(
    (prev: Project, targets: Set<string>, patch: Partial<Clip>, isLive = false): Project => {
      if (targets.size === 0) return prev
      const hasSpeedMutation = patch.speed !== undefined || 'ramp' in patch
      const hasAudioFields =
        patch.gainDB !== undefined ||
        patch.fadeIn !== undefined ||
        patch.fadeOut !== undefined ||
        patch.fadeInCurve !== undefined ||
        patch.fadeOutCurve !== undefined ||
        'voiceIsolation' in patch ||
        patch.preservePitch !== undefined

      // Speed / SpeedRamp mutation:
      // 1) Use lossless drag-origin snapshot during live scrub so clamping at minDur/0 never corrupts source length or positions.
      // 2) Accumulate same-track prefix deltas across ALL subsequent clips (including multi-selected adjacent clips).
      // 3) Synchronize linked audio/video partners of shifted downstream clips without double-shifting tracks already covered.
      if (hasSpeedMutation) {
        let baseProj: Project
        if (isLive) {
          if (!retimeOriginProjectRef.current) {
            retimeOriginProjectRef.current = {
              ...prev,
              clips: prev.clips.map((c) => cloneClipDeep(c))
            }
          }
          baseProj = retimeOriginProjectRef.current
        } else {
          retimeOriginProjectRef.current = null
          baseProj = prev
        }

        const groupIds = expandLinkedClipIds(baseProj, targets)
        if (groupIds.size === 0) return prev

        const retimedMap = new Map<
          string,
          { nextSpeed: number; nextRamp: SpeedRamp | undefined; nextDur: number; delta: number }
        >()
        const trackDeltas: Array<{ clipId: string; trackID: string; origEnd: number; delta: number }> = []

        for (const c of baseProj.clips) {
          if (!groupIds.has(c.id) || !clipPlaysSource(c)) continue
          const nextSpeed = patch.speed !== undefined ? Math.max(0.05, Math.min(100, patch.speed)) : c.speed
          const nextRamp: SpeedRamp | undefined = 'ramp' in patch ? patch.ramp : c.ramp
          const origEnd = c.start + c.duration
          const nextDur = retimeClipDuration(c, nextSpeed, nextRamp, baseProj.fps)
          const delta = nextDur - c.duration
          retimedMap.set(c.id, { nextSpeed, nextRamp, nextDur, delta })
          if (Math.abs(delta) > 1e-4) {
            trackDeltas.push({ clipId: c.id, trackID: c.trackID, origEnd, delta })
          }
        }

        // Compute per-clip same-track prefix shift (covers both non-selected downstream clips AND later multi-selected clips).
        const shiftByClipId = new Map<string, number>()
        if (trackDeltas.length > 0) {
          for (const c of baseProj.clips) {
            if (isTrackLocked(baseProj, c.trackID)) continue
            let totalShift = 0
            for (const td of trackDeltas) {
              if (td.trackID === c.trackID && td.clipId !== c.id && c.start >= td.origEnd - 1e-3) {
                totalShift += td.delta
              }
            }
            if (Math.abs(totalShift) > 1e-4) {
              shiftByClipId.set(c.id, totalShift)
            }
          }

          // Propagate shift to linked partners whose own track had zero delta (e.g., unlinked V1 clip pushing downstream V1+A1 pair).
          const byLinkId = new Map<string, Clip[]>()
          for (const c of baseProj.clips) {
            if (!c.linkID || isTrackLocked(baseProj, c.trackID)) continue
            let list = byLinkId.get(c.linkID)
            if (!list) {
              list = []
              byLinkId.set(c.linkID, list)
            }
            list.push(c)
          }
          for (const peers of byLinkId.values()) {
            if (peers.length < 2) continue
            let refShift = 0
            for (const p of peers) {
              const s = shiftByClipId.get(p.id) ?? 0
              if (Math.abs(s) > 1e-4 && p.kind !== 'audio') {
                refShift = s
                break
              }
            }
            if (Math.abs(refShift) <= 1e-4) {
              for (const p of peers) {
                const s = shiftByClipId.get(p.id) ?? 0
                if (Math.abs(s) > Math.abs(refShift)) refShift = s
              }
            }
            if (Math.abs(refShift) > 1e-4) {
              for (const p of peers) {
                const existing = shiftByClipId.get(p.id) ?? 0
                if (Math.abs(existing) <= 1e-4) {
                  shiftByClipId.set(p.id, refShift)
                }
              }
            }
          }
        }

        const nextClips = baseProj.clips.map((c) => {
          const shift = shiftByClipId.get(c.id) ?? 0
          const nextStart = Math.max(0, c.start + shift)
          const rt = retimedMap.get(c.id)
          if (rt) {
            return clampClipFades({
              ...cloneClipDeep(c),
              start: nextStart,
              speed: rt.nextSpeed,
              ramp: rt.nextRamp,
              ...(patch.preservePitch !== undefined ? { preservePitch: patch.preservePitch } : {}),
              duration: rt.nextDur,
              transform: fitClipTransform(c.transform, rt.nextDur)
            })
          }
          if (Math.abs(shift) > 1e-4) {
            return { ...cloneClipDeep(c), start: nextStart }
          }
          return cloneClipDeep(c)
        })

        return { ...prev, clips: nextClips }
      }

      const linkedAudioIds = hasAudioFields ? expandLinkedClipIds(prev, targets) : targets
      const visualKeys = new Set(['grade', 'transform', 'mask', 'hueSaturation', 'levels', 'greenScreen', 'dropShadow'])
      const audioKeys = new Set(['gainDB', 'fadeIn', 'fadeOut', 'fadeInCurve', 'fadeOutCurve', 'voiceIsolation', 'preservePitch'])
      const patchEntries = Object.entries(patch) as Array<[keyof Clip, unknown]>

      return {
        ...prev,
        clips: prev.clips.map((c) => {
          const isDirect = targets.has(c.id)
          const isLinkedPartner = !isDirect && linkedAudioIds.has(c.id)
          if (!isDirect && !isLinkedPartner) return c
          if (isTrackLocked(prev, c.trackID)) return c

          const isVisual = c.kind === 'video' || c.kind === 'image' || c.kind === 'solid'
          const hasAudio = c.kind === 'video' || c.kind === 'audio'
          const effectiveMaskOn = hasClipFreeCropFreedom({
            mask: 'mask' in patch ? patch.mask : c.mask,
            flexCrop: 'flexCrop' in patch ? patch.flexCrop : c.flexCrop
          })
          const next: Clip = { ...c }
          let changed = false

          for (const [k, v] of patchEntries) {
            if (isLinkedPartner) {
              // Propagate only audio/fade fields to linked partner clips so visual properties never leak onto audio clips.
              if (!audioKeys.has(k)) continue
              if (k === 'gainDB' || k === 'voiceIsolation' || k === 'preservePitch') {
                if (!hasAudio) continue
              }
              ;(next as unknown as Record<string, unknown>)[k] = v
              changed = true
              continue
            }

            if (k === 'text' && c.kind !== 'text') continue
            if (k === 'color' && c.kind !== 'solid') continue
            if (visualKeys.has(k) && !isVisual) continue
            if (k === 'transitionIn' && c.kind === 'audio') continue
            if ((k === 'gainDB' || k === 'voiceIsolation' || k === 'preservePitch') && !hasAudio) continue

            if (k === 'transform' && v && typeof v === 'object') {
              ;(next as unknown as Record<string, unknown>)[k] = clampTransformOffsets(
                v as Clip['transform'] & object,
                effectiveMaskOn
              )
            } else {
              ;(next as unknown as Record<string, unknown>)[k] = v
            }
            changed = true
          }

          return changed ? clampClipFades(next) : c
        })
      }
    },
    []
  )

  const updateSelectedClip = useCallback(
    (patch: Partial<Clip>) => {
      const targets = getSelectionSet()
      if (targets.size === 0) return
      retimeOriginProjectRef.current = null
      const amendTag = `clip:${Array.from(targets).sort().join(',')}:${Object.keys(patch).sort().join(',')}`
      mutateProject((prev) => applyClipPatchToProject(prev, targets, patch, false), amendTag)
    },
    [applyClipPatchToProject, getSelectionSet, mutateProject]
  )

  const updateSelectedClipLive = useCallback(
    (patch: Partial<Clip>) => {
      const targets = getSelectionSet()
      if (targets.size === 0) return
      liveProject((prev) => applyClipPatchToProject(prev, targets, patch, true))
    },
    [applyClipPatchToProject, getSelectionSet, liveProject]
  )

  const retimeSelectedClips = useCallback(
    (patch: { speed?: number; ramp?: SpeedRamp | undefined; preservePitch?: boolean }, live = false) => {
      const targets = getSelectionSet()
      if (targets.size === 0) return
      if (live) {
        liveProject((prev) => applyClipPatchToProject(prev, targets, patch, true))
      } else {
        retimeOriginProjectRef.current = null
        mutateProject((prev) => applyClipPatchToProject(prev, targets, patch, false))
      }
    },
    [applyClipPatchToProject, getSelectionSet, liveProject, mutateProject]
  )

  const handleCommitInspectorEdit = useCallback(() => {
    retimeOriginProjectRef.current = null
    trimOriginClipsRef.current.clear()
    commitLive()
  }, [commitLive])

  const handleTimelineSplit = useCallback(() => {
    mutateProject((prev) =>
      splitProjectAt(
        prev,
        playheadRef.current,
        selectedClipIdsRef.current.size > 0
          ? selectedClipIdsRef.current
          : selectedClipIdRef.current
            ? new Set([selectedClipIdRef.current])
            : undefined
      )
    )
  }, [mutateProject, playheadRef, selectedClipIdRef, selectedClipIdsRef])

  const handleTimelineDelete = useCallback(() => {
    const targets = selectedClipIdsRef.current.size > 0
      ? selectedClipIdsRef.current
      : selectedClipIdRef.current
        ? new Set([selectedClipIdRef.current])
        : new Set<string>()
    if (targets.size > 0) handleDeleteClips(targets, false)
  }, [handleDeleteClips, selectedClipIdRef, selectedClipIdsRef])

  const handleTimelineMoveOrTrim = useCallback(
    (clipId: string, nextStart: number, nextDuration: number, nextSourceStart: number, nextTrackID: string, stickyDelta?: number) => {
      pendingOverlapKeepIdsRef.current.add(clipId)
      liveProject((prev) => {
        const current = prev.clips.find((c) => c.id === clipId)
        if (!current || isTrackLocked(prev, current.trackID)) return prev

        // Capture lossless drag-start snapshot once so back-and-forth head/tail trims never crush curve keyframes.
        if (!trimOriginClipsRef.current.has(clipId)) {
          trimOriginClipsRef.current.set(clipId, cloneClipDeep(current))
        }
        const origin = trimOriginClipsRef.current.get(clipId) ?? current

        const oldEnd = current.start + current.duration
        const nextEnd = nextStart + nextDuration
        const delta = stickyDelta !== undefined ? nextEnd - oldEnd : 0
        const isHeadTrim =
          Math.abs(nextEnd - (origin.start + origin.duration)) < 0.02 && Math.abs(nextStart - origin.start) > 1e-4
        const isTailTrim =
          Math.abs(nextStart - origin.start) < 1e-4 && Math.abs(nextDuration - origin.duration) > 1e-4

        return {
          ...prev,
          clips: prev.clips.map((c) => {
            if (c.id === clipId) {
              let computedSource = nextSourceStart >= 0 ? nextSourceStart : c.sourceStart
              if (isHeadTrim && clipPlaysSource(origin) && origin.ramp) {
                computedSource = Math.max(0, clipSourceTimeAt(origin, nextStart))
              }
              let nextTf = origin.transform
              if (isHeadTrim && nextTf) {
                nextTf = shiftClipTransform(nextTf, nextStart - origin.start, nextDuration)
              } else if (isTailTrim && nextTf) {
                nextTf = fitClipTransform(nextTf, nextDuration)
              }
              return clampClipFades({
                ...c,
                start: Math.max(0, nextStart),
                duration: Math.max(1e-3, nextDuration),
                sourceStart: computedSource,
                trackID: nextTrackID || c.trackID,
                transform: nextTf
              })
            }
            if (stickyDelta !== undefined && c.trackID === current.trackID && !isTrackLocked(prev, c.trackID) && c.start >= oldEnd - 0.02) {
              pendingOverlapKeepIdsRef.current.add(c.id)
              return { ...c, start: Math.max(0, c.start + delta) }
            }
            return c
          })
        }
      })
    },
    [liveProject]
  )

  const handleTimelineTrimClips = useCallback(
    (
      edits: Array<{ clipId: string; start: number; duration: number; sourceStart: number }>,
      stickyTrackId?: string,
      stickySide: 'left' | 'right' = 'right'
    ) => {
      if (edits.length === 0) return
      for (const e of edits) pendingOverlapKeepIdsRef.current.add(e.clipId)
      liveProject((prev) => {
        const { project: nextProj, shiftedClipIds } = applyTimelineTrimClipsToProject(
          prev,
          edits,
          trimOriginClipsRef.current,
          stickyTrackId,
          stickySide,
          carryOverlaysRef.current
        )
        for (const sid of shiftedClipIds) pendingOverlapKeepIdsRef.current.add(sid)
        return nextProj
      })
    },
    [liveProject]
  )

  const handleTimelineMoveClips = useCallback(
    (moves: Array<{ clipId: string; start: number; trackID: string }>) => {
      const map = new Map(moves.map((m) => [m.clipId, m]))
      for (const m of moves) pendingOverlapKeepIdsRef.current.add(m.clipId)
      liveProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          const mv = map.get(c.id)
          if (!mv || isTrackLocked(prev, c.trackID)) return c
          return { ...c, start: Math.max(0, mv.start), trackID: mv.trackID || c.trackID }
        })
      }))
    },
    [liveProject]
  )

  const handleCommitTimelineEdit = useCallback(() => {
    retimeOriginProjectRef.current = null
    trimOriginClipsRef.current.clear()
    const keepIds = new Set(pendingOverlapKeepIdsRef.current)
    pendingOverlapKeepIdsRef.current.clear()
    if (keepIds.size > 0) {
      liveProject((prev) => resolveOverlapsInProject(prev, keepIds))
    }
    commitLive()
  }, [commitLive, liveProject])

  const handleTimelineFadeClip = useCallback(
    (clipId: string, side: 'in' | 'out', nextFadeSec: number) => {
      liveProject((prev) => {
        const groupIds = expandLinkedClipIds(prev, [clipId])
        return {
          ...prev,
          clips: prev.clips.map((c) => {
            if (!groupIds.has(c.id)) return c
            return side === 'in'
              ? { ...c, fadeIn: Math.max(0, Math.min(c.duration - c.fadeOut, nextFadeSec)) }
              : { ...c, fadeOut: Math.max(0, Math.min(c.duration - c.fadeIn, nextFadeSec)) }
          })
        }
      })
    },
    [liveProject]
  )

  const handleSetClipGainLive = useCallback(
    (clipId: string, nextGainDb: number) => {
      const clamped = Math.max(-60, Math.min(12, Math.round(nextGainDb * 2) / 2))
      liveProject((prev) => {
        const groupIds = expandLinkedClipIds(prev, [clipId])
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            groupIds.has(c.id) && (c.kind === 'audio' || c.kind === 'video') ? { ...c, gainDB: clamped } : c
          )
        }
      })
    },
    [liveProject]
  )

  const handleSetClipTransitionDurationLive = useCallback(
    (clipId: string, nextDur: number) => {
      liveProject((prev) => {
        const target = prev.clips.find((c) => c.id === clipId)
        if (!target || !target.transitionIn || isTrackLocked(prev, target.trackID)) return prev
        return makeRoomForTransitions(prev, clipId, nextDur, target.transitionIn.kind)
      })
    },
    [liveProject]
  )

  const handleAltCloneMove = useCallback(
    (moves: Array<{ clipId: string; start: number; trackID: string }>) => {
      if (moves.length === 0) return
      const cur = projectRef.current
      const moveMap = new Map(moves.map((m) => [m.clipId, m]))
      const expandedIds = expandLinkedClipIds(cur, moves.map((m) => m.clipId))
      const primarySource = cur.clips.find((c) => c.id === moves[0].clipId)
      if (!primarySource || expandedIds.size === 0) return
      const baseDt = moves[0].start - primarySource.start

      const linkRemap = new Map<string, string>()
      const clones: Clip[] = []
      const newIds: string[] = []
      let primaryNewId: string | null = null

      for (const orig of cur.clips) {
        if (!expandedIds.has(orig.id)) continue
        const mv = moveMap.get(orig.id)
        const cloneId = makeUuid()
        if (!primaryNewId && orig.id === primarySource.id) primaryNewId = cloneId
        let nextLink: string | undefined
        if (orig.linkID) {
          nextLink = linkRemap.get(orig.linkID) ?? makeUuid()
          linkRemap.set(orig.linkID, nextLink)
        }
        const clone = cloneClipDeep(orig)
        clone.id = cloneId
        clone.linkID = nextLink
        clone.start = Math.max(0, mv ? mv.start : orig.start + baseDt)
        clone.trackID = mv?.trackID || orig.trackID
        clone.transitionIn = undefined
        clones.push(clone)
        newIds.push(cloneId)
      }

      if (clones.length === 0) return
      mutateProject((prev) =>
        resolveOverlapsInProject({ ...prev, clips: [...prev.clips, ...clones] }, new Set(newIds))
      )
      updateSelection(new Set(newIds), primaryNewId ?? newIds[0])
    },
    [mutateProject, projectRef, updateSelection]
  )

  const appendAssetsToTimeline = useCallback(
    (assets: MediaAsset[]) => {
      if (assets.length === 0) return
      let lastPrimary: string | null = null
      mutateProject((prev) => {
        let nextProj = prev
        let curStart =
          projectDuration(nextProj) > 0.11 ? nextProj.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0) : 0
        const added: Clip[] = []
        for (const asset of assets) {
          const cid = makeUuid()
          lastPrimary = cid
          const dur = Math.max(0.2, asset.duration || (asset.kind === 'image' ? 4 : 5))
          if (asset.kind === 'audio') {
            const aRes = ensureUnlockedTrack(nextProj, 'audio')
            nextProj = aRes.project
            added.push({
              id: cid,
              trackID: aRes.trackId,
              kind: 'audio',
              assetID: asset.id,
              start: curStart,
              duration: dur,
              sourceStart: 0,
              speed: 1,
              fadeIn: 0,
              fadeOut: 0,
              gainDB: 0,
              color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
              text: defaultTextStyle('Text')
            })
          } else {
            const vRes = ensureUnlockedTrack(nextProj, 'video')
            nextProj = vRes.project
            const linkId = asset.kind === 'video' && asset.hasAudio ? makeUuid() : undefined
            added.push({
              id: cid,
              trackID: vRes.trackId,
              kind: asset.kind,
              assetID: asset.id,
              start: curStart,
              duration: dur,
              sourceStart: 0,
              speed: 1,
              fadeIn: 0,
              fadeOut: 0,
              gainDB: 0,
              linkID: linkId,
              color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
              text: defaultTextStyle('Text'),
              grade: defaultColorGrade()
            })
            if (linkId) {
              const aRes = ensureUnlockedTrack(nextProj, 'audio')
              nextProj = aRes.project
              added.push({
                id: makeUuid(),
                trackID: aRes.trackId,
                kind: 'audio',
                assetID: asset.id,
                start: curStart,
                duration: dur,
                sourceStart: 0,
                speed: 1,
                fadeIn: 0,
                fadeOut: 0,
                gainDB: 0,
                linkID: linkId,
                color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
                text: defaultTextStyle('Text')
              })
            }
          }
          curStart += dur
        }
        return { ...nextProj, clips: [...nextProj.clips, ...added] }
      })
      if (lastPrimary) selectSingleClip(lastPrimary)
    },
    [mutateProject, selectSingleClip]
  )

  const handleDropAssetsAt = useCallback(
    (assetIds: string[], startSec: number, trackId?: string) => {
      if (assetIds.length === 0) return
      let curProj = projectRef.current
      let cursor = Math.max(0, startSec)
      const addedIds: string[] = []
      let primaryId: string | null = null
      for (const id of assetIds) {
        const asset = curProj.assets.find((a) => a.id === id)
        if (!asset) continue
        const res = dropAssetOntoTimeline(curProj, asset, cursor, trackId)
        if (!res.primaryClipId) continue
        curProj = res.project
        addedIds.push(res.primaryClipId)
        primaryId = res.primaryClipId
        cursor += Math.max(0.2, asset.duration || (asset.kind === 'image' ? 4 : 5))
      }
      if (addedIds.length === 0) {
        showToast(ex.toastTrackLocked, 2000)
        return
      }
      mutateProject(() => curProj)
      updateSelection(new Set(addedIds), primaryId)
    },
    [ex.toastTrackLocked, mutateProject, projectRef, showToast, updateSelection]
  )

  const handleDeleteMediaAssets = useCallback(
    (assetIds: string[]) => {
      if (assetIds.length === 0) return
      const idSet = new Set(assetIds)
      const removedClipIds = new Set(
        projectRef.current.clips.filter((c) => c.assetID && idSet.has(c.assetID)).map((c) => c.id)
      )
      mutateProject((prev) => ({
        ...prev,
        assets: prev.assets.filter((a) => !idSet.has(a.id)),
        clips: prev.clips.filter((c) => !c.assetID || !idSet.has(c.assetID)),
        folders: prev.folders?.map((f) => ({
          ...f,
          assetIDs: normalizeFolderAssetIds(f).filter((id) => !idSet.has(id))
        })),
        hiddenMedia: prev.hiddenMedia?.filter((id) => !idSet.has(id))
      }))
      if (removedClipIds.size > 0) {
        const curSel = selectedClipIdsRef.current
        const curPrimary = selectedClipIdRef.current
        const needsPrune =
          (curPrimary !== null && removedClipIds.has(curPrimary)) ||
          Array.from(curSel).some((cid) => removedClipIds.has(cid))
        if (needsPrune) {
          const nextSel = new Set(Array.from(curSel).filter((cid) => !removedClipIds.has(cid)))
          const nextPrimary =
            curPrimary && nextSel.has(curPrimary) ? curPrimary : (Array.from(nextSel)[0] ?? null)
          updateSelection(nextSel, nextPrimary)
        }
      }
      showToast(`${wb.toastDeletedMedia} (${assetIds.length})`, 2000)
    },
    [mutateProject, projectRef, selectedClipIdRef, selectedClipIdsRef, showToast, updateSelection, wb.toastDeletedMedia]
  )

  const handleMatchSequenceToAsset = useCallback(
    (asset: MediaAsset) => {
      if (!asset.width || !asset.height) return
      const w = Math.max(64, Math.floor(asset.width / 2) * 2)
      const h = Math.max(64, Math.floor(asset.height / 2) * 2)
      const fps = asset.fps > 1 && asset.fps <= 120 ? Math.round(asset.fps * 1000) / 1000 : projectRef.current.fps
      mutateProject((prev) => ({ ...prev, width: w, height: h, fps }))
      showToast(`${wb.toastMatchedSequence} ${w}×${h} @ ${fps}fps`, 2400)
    },
    [mutateProject, projectRef, showToast, wb.toastMatchedSequence]
  )

  const handleCopyColorGrade = useCallback(
    (clipId?: string) => {
      const id = clipId ?? selectedClipIdRef.current
      if (!id) return
      const clip = projectRef.current.clips.find((c) => c.id === id)
      if (!clip || clip.kind === 'audio' || clip.kind === 'text') return
      copiedGradeRef.current = JSON.parse(JSON.stringify(clip.grade ?? defaultColorGrade())) as ColorGrade
      showToast(wb.toastCopiedGrade, 1800)
    },
    [projectRef, selectedClipIdRef, showToast, wb.toastCopiedGrade]
  )

  const handlePasteColorGrade = useCallback(
    (targetIds?: Set<string>) => {
      const g = copiedGradeRef.current
      if (!g) return
      const ids =
        targetIds && targetIds.size > 0
          ? targetIds
          : selectedClipIdsRef.current.size > 0
            ? selectedClipIdsRef.current
            : selectedClipIdRef.current
              ? new Set([selectedClipIdRef.current])
              : new Set<string>()
      if (ids.size === 0) return
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (!ids.has(c.id) || isTrackLocked(prev, c.trackID) || c.kind === 'audio' || c.kind === 'text') return c
          return { ...c, grade: JSON.parse(JSON.stringify(g)) as ColorGrade }
        })
      }))
      showToast(wb.toastPastedGrade, 1800)
    },
    [mutateProject, selectedClipIdRef, selectedClipIdsRef, showToast, wb.toastPastedGrade]
  )

  const handleEvenOutAudioLevels = useCallback(
    (clipIds?: Set<string>) => {
      const seedIds =
        clipIds && clipIds.size > 0
          ? clipIds
          : selectedClipIdsRef.current.size > 0
            ? selectedClipIdsRef.current
            : selectedClipIdRef.current
              ? new Set([selectedClipIdRef.current])
              : new Set<string>()
      if (seedIds.size === 0) return
      const wfs = waveformsRef?.current ?? {}
      const targetRms = 0.2 // ~ -14 dBFS
      mutateProject((prev) => {
        // Expand linkID so selecting a V1 video clip updates both the video and its linked A1 audio partner!
        const expanded = expandLinkedClipIds(prev, seedIds)
        return {
          ...prev,
          clips: prev.clips.map((c) => {
            if (!expanded.has(c.id) || (c.kind !== 'audio' && c.kind !== 'video')) return c
            const wf = c.assetID ? wfs[c.assetID] : undefined
            if (!wf || wf.length === 0) return { ...c, gainDB: 0 }
            const wfRate = 50
            const srcLen = clipSourceLength(c)
            const assetDur = prev.assets.find((a) => a.id === c.assetID)?.duration
            const rawStart = c.reversed && assetDur && assetDur > 0 ? Math.max(0, assetDur - (c.sourceStart + srcLen)) : c.sourceStart
            const i0 = Math.max(0, Math.floor(rawStart * wfRate))
            const i1 = Math.min(wf.length, Math.ceil((rawStart + srcLen) * wfRate))
            let sumSq = 0
            let count = 0
            for (let i = i0; i < i1; i++) {
              const v = wf[i]
              if (v > 0.008) {
                sumSq += v * v
                count += 1
              }
            }
            if (count === 0) return c
            const avgRms = Math.sqrt(sumSq / count)
            const dbDelta = 20 * Math.log10(targetRms / Math.max(1e-4, avgRms))
            const nextGain = Math.max(-24, Math.min(12, Math.round(dbDelta * 2) / 2))
            return { ...c, gainDB: nextGain }
          })
        }
      })
      showToast(wb.toastEvenOutDone, 2000)
    },
    [mutateProject, selectedClipIdRef, selectedClipIdsRef, showToast, waveformsRef, wb.toastEvenOutDone]
  )

  const handleAddDissolveToSelected = useCallback(() => {
    const targets = getSelectionSet()
    if (targets.size === 0) return
    mutateProject((prev) => {
      let nextProj = prev
      for (const id of targets) {
        const c = nextProj.clips.find((cl) => cl.id === id)
        if (!c || c.kind === 'audio' || isTrackLocked(nextProj, c.trackID)) continue
        if (c.transitionIn) {
          nextProj = {
            ...nextProj,
            clips: nextProj.clips.map((cl) => (cl.id === id ? { ...cl, transitionIn: undefined } : cl))
          }
        } else {
          nextProj = makeRoomForTransitions(nextProj, id, Math.min(0.5, c.duration * 0.4), 'dissolve')
        }
      }
      return nextProj
    })
  }, [getSelectionSet, mutateProject])

  const handleDetachAudioSelected = useCallback(() => {
    const targets = getSelectionSet()
    if (targets.size === 0) return
    mutateProject((prev) => {
      const linkSet = new Set<string>()
      for (const c of prev.clips) {
        if (targets.has(c.id) && c.linkID) linkSet.add(c.linkID)
      }
      if (linkSet.size === 0) return prev
      return {
        ...prev,
        clips: prev.clips.map((c) => (c.linkID && linkSet.has(c.linkID) ? { ...c, linkID: undefined } : c))
      }
    })
  }, [getSelectionSet, mutateProject])

  const handleFreezeFrameSelected = useCallback(() => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    const cur = projectRef.current
    const res = freezeClipAtPlayhead(cur, sid, playheadRef.current, 2.0)
    if (!res.freezeClipId) return
    mutateProject(() => res.project)
    selectSingleClip(res.freezeClipId)
  }, [mutateProject, playheadRef, projectRef, selectSingleClip, selectedClipIdRef])

  const handleReverseSelected = useCallback(() => {
    const targets = getSelectionSet()
    if (targets.size === 0) return
    mutateProject((prev) => reverseClipsInProject(prev, targets))
  }, [getSelectionSet, mutateProject])

  const handleDeleteGapAt = useCallback(
    (trackId: string, timeSec: number) => {
      mutateProject((prev) => {
        if (isTrackLocked(prev, trackId)) return prev
        const trackClips = prev.clips
          .filter((c) => c.trackID === trackId)
          .sort((a, b) => a.start - b.start)
        let prevEnd = 0
        let nextStart: number | null = null
        for (const c of trackClips) {
          if (c.start + c.duration <= timeSec + 1e-4) {
            prevEnd = Math.max(prevEnd, c.start + c.duration)
          } else if (c.start >= timeSec - 1e-4) {
            nextStart = c.start
            break
          } else {
            return prev // inside a clip
          }
        }
        if (nextStart === null || nextStart - prevEnd <= 0.01) return prev
        const gap = nextStart - prevEnd
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            c.trackID === trackId && c.start >= nextStart! - 1e-4
              ? { ...c, start: Math.max(0, c.start - gap) }
              : c
          )
        }
      })
      showToast(wb.toastDeletedGap, 1600)
    },
    [mutateProject, showToast, wb.toastDeletedGap]
  )

  const handleCloseTrackGaps = useCallback(
    (trackId: string) => {
      mutateProject((prev) => {
        if (isTrackLocked(prev, trackId)) return prev
        const trackClips = prev.clips
          .filter((c) => c.trackID === trackId)
          .sort((a, b) => a.start - b.start)
        let cursor = 0
        const nextStarts = new Map<string, number>()
        for (const c of trackClips) {
          nextStarts.set(c.id, cursor)
          cursor += c.duration
        }
        return {
          ...prev,
          clips: prev.clips.map((c) => (nextStarts.has(c.id) ? { ...c, start: nextStarts.get(c.id)! } : c))
        }
      })
      showToast(ex.toastClosedGaps, 1800)
    },
    [ex.toastClosedGaps, mutateProject, showToast]
  )

  // Cross-tab Clip Clipboard (Copy / Cut / Paste)
  const handleCopyClips = useCallback(
    (clipIds?: Set<string>) => {
      const targets =
        clipIds && clipIds.size > 0
          ? clipIds
          : selectedClipIdsRef.current.size > 0
            ? selectedClipIdsRef.current
            : selectedClipIdRef.current
              ? new Set([selectedClipIdRef.current])
              : new Set<string>()
      if (targets.size === 0) return
      const cur = projectRef.current
      const groupIds = new Set<string>()
      for (const c of cur.clips) {
        if (!targets.has(c.id)) continue
        groupIds.add(c.id)
        if (c.linkID) {
          for (const other of cur.clips) {
            if (other.linkID === c.linkID) groupIds.add(other.id)
          }
        }
      }
      const clips = cur.clips.filter((c) => groupIds.has(c.id)).map((c) => JSON.parse(JSON.stringify(c)) as Clip)
      if (clips.length === 0) return
      const neededAssetIds = new Set(clips.map((c) => c.assetID).filter((x): x is string => Boolean(x)))
      const assets = cur.assets
        .filter((a) => neededAssetIds.has(a.id))
        .map((a) => JSON.parse(JSON.stringify(a)) as MediaAsset)
      clipClipboardRef.current = { clips, assets }
      showToast(`${wb.toastCopiedClips} (${clips.length})`, 1800)
    },
    [clipClipboardRef, projectRef, selectedClipIdRef, selectedClipIdsRef, showToast, wb.toastCopiedClips]
  )

  const handleCutClips = useCallback(
    (clipIds?: Set<string>) => {
      const targets =
        clipIds && clipIds.size > 0
          ? clipIds
          : selectedClipIdsRef.current.size > 0
            ? selectedClipIdsRef.current
            : selectedClipIdRef.current
              ? new Set([selectedClipIdRef.current])
              : new Set<string>()
      if (targets.size === 0) return
      handleCopyClips(targets)
      handleDeleteClips(targets, false)
    },
    [handleCopyClips, handleDeleteClips, selectedClipIdRef, selectedClipIdsRef]
  )

  const handlePasteClips = useCallback(
    (atTime?: number) => {
      const board = clipClipboardRef.current
      if (!board || board.clips.length === 0) return
      const pasteStart = Math.max(0, atTime ?? playheadRef.current)
      const minOrigStart = Math.min(...board.clips.map((c) => c.start))
      const newIds: string[] = []
      let primaryId: string | null = null

      mutateProject((prev) => {
        const assetIdRemap = new Map<string, string>()
        const nextAssets = [...prev.assets]
        for (const srcAsset of board.assets) {
          const existing = nextAssets.find((a) => a.id === srcAsset.id || (srcAsset.path && a.path === srcAsset.path))
          if (existing) {
            assetIdRemap.set(srcAsset.id, existing.id)
          } else {
            const copy = JSON.parse(JSON.stringify(srcAsset)) as MediaAsset
            nextAssets.push(copy)
            assetIdRemap.set(srcAsset.id, copy.id)
          }
        }

        let nextProj: Project = { ...prev, assets: nextAssets }
        const linkRemap = new Map<string, string>()
        const validTrackIds = new Set([...nextProj.videoTracks, ...nextProj.audioTracks].map((t) => t.id))

        const pasted: Clip[] = board.clips.map((orig) => {
          const id = makeUuid()
          newIds.push(id)
          if (!primaryId) primaryId = id
          let nextLink: string | undefined
          if (orig.linkID) {
            nextLink = linkRemap.get(orig.linkID) ?? makeUuid()
            linkRemap.set(orig.linkID, nextLink)
          }
          let targetTrack: string
          if (validTrackIds.has(orig.trackID) && !isTrackLocked(nextProj, orig.trackID)) {
            targetTrack = orig.trackID
          } else {
            const res = ensureUnlockedTrack(nextProj, orig.kind === 'audio' ? 'audio' : 'video')
            nextProj = res.project
            targetTrack = res.trackId
          }
          return {
            ...(JSON.parse(JSON.stringify(orig)) as Clip),
            id,
            trackID: targetTrack,
            assetID: orig.assetID ? (assetIdRemap.get(orig.assetID) ?? orig.assetID) : undefined,
            linkID: nextLink,
            start: Math.max(0, pasteStart + (orig.start - minOrigStart))
          }
        })

        return resolveOverlapsInProject(
          { ...nextProj, clips: [...nextProj.clips, ...pasted] },
          new Set(newIds)
        )
      })

      if (newIds.length > 0) {
        updateSelection(new Set(newIds), primaryId)
        showToast(`${wb.toastPastedClips} (${newIds.length})`, 1800)
      }
    },
    [clipClipboardRef, mutateProject, playheadRef, showToast, updateSelection, wb.toastPastedClips]
  )

  return {
    silenceCutBusy,
    copiedAttrsRef,
    copiedGradeRef,
    appendAssetToTimeline,
    appendAssetsToTimeline,
    handleDropAssetAt,
    handleDropAssetsAt,
    handleDropGeneratorAt,
    handleDropCubeOnClip,
    handleDeleteMediaAssets,
    handleMatchSequenceToAsset,
    handleAddTitle,
    handleAddSolid,
    handleAddTrack,
    handleDeleteTrack,
    handleCloseGaps,
    handleDeleteGapAt,
    handleCloseTrackGaps,
    handleDuplicateClips,
    handleToggleMuteClips,
    handleDeleteClips,
    handleCopyClips,
    handleCutClips,
    handlePasteClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleCopyColorGrade,
    handlePasteColorGrade,
    handleEvenOutAudioLevels,
    handleRemoveSilences,
    handleRippleTrim,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleCommitFolderDraft,
    handleDeleteFolder,
    updateSelectedGrade,
    updateSelectedClip,
    updateSelectedClipLive,
    retimeSelectedClips,
    handleCommitInspectorEdit,
    handleTimelineSplit,
    handleTimelineDelete,
    handleTimelineMoveOrTrim,
    handleTimelineTrimClips,
    handleTimelineMoveClips,
    handleCommitTimelineEdit,
    handleTimelineFadeClip,
    handleSetClipGainLive,
    handleSetClipTransitionDurationLive,
    handleAltCloneMove,
    handleAddDissolveToSelected,
    handleDetachAudioSelected,
    handleFreezeFrameSelected,
    handleReverseSelected
  }
}
