import { useCallback, useRef, useState } from 'react'
import type { FolderDraftMode } from '../components/MediaLibraryPane'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import {
  applyClipAttributesToProject,
  clampClipFades,
  clipPlaysSource,
  clipSourceTimeAt,
  closeAllGaps,
  defaultColorGrade,
  defaultTextStyle,
  dropAssetOntoTimeline,
  duplicateClipsInProject,
  extractClipAttributes,
  fitClipTransform,
  isTrackLocked,
  makeUuid,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  projectDuration,
  removeClipsFromProject,
  resolveOverlapsInProject,
  rippleTrimHead,
  rippleTrimTail,
  shiftClipTransform,
  splitProjectAt,
  type Clip,
  type ColorGrade,
  type CopiedClipAttributes,
  type MediaAsset,
  type Project,
  type Track
} from '../types/project'

function findAvailableVideoTrack(p: Project, start: number, duration: number, preferOverlay = false): string {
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
  activeFolderId: string | null
  folderDraftMode: FolderDraftMode
  folderDraftName: string
  setActiveFolderId: (id: string | null) => void
  setFolderDraftMode: (mode: FolderDraftMode) => void
  setFolderDraftName: (name: string) => void
  mutateProject: (fn: (prev: Project) => Project) => void
  liveProject: (fn: (prev: Project) => Project) => void
  commitLive: () => void
  selectSingleClip: (id: string | null) => void
  updateSelection: (ids: Set<string>, primaryId: string | null) => void
  seekTo: (t: number, scrubAudio?: boolean) => void
  showToast: (msg: string, ms?: number) => void
}

export function useTimelineActions({
  language,
  projectRef,
  playheadRef,
  selectedClipIdRef,
  selectedClipIdsRef,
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
  showToast
}: UseTimelineActionsOptions) {
  const ex = getExtraTranslations(language)
  const [silenceCutBusy, setSilenceCutBusy] = useState(false)
  const [copiedAttrs, setCopiedAttrs] = useState<CopiedClipAttributes | null>(null)
  const copiedAttrsRef = useRef<CopiedClipAttributes | null>(copiedAttrs)
  copiedAttrsRef.current = copiedAttrs
  const mutedGainRestoreRef = useRef<Map<string, number>>(new Map())
  const pendingOverlapKeepIdsRef = useRef<Set<string>>(new Set())

  const appendAssetToTimeline = useCallback((asset: MediaAsset) => {
    const primaryClipId = makeUuid()
    mutateProject((prev) => {
      const start = projectDuration(prev) > 0.11 ? prev.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0) : 0
      const v1 = (prev.videoTracks.find((t) => !t.locked) ?? prev.videoTracks[0]).id
      const a1 = (prev.audioTracks.find((t) => !t.locked) ?? prev.audioTracks[0]).id
      const linkId = asset.kind === 'video' && asset.hasAudio ? makeUuid() : undefined
      const added: Clip[] = []

      if (asset.kind === 'audio') {
        added.push({
          id: primaryClipId,
          trackID: a1,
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
        added.push({
          id: primaryClipId,
          trackID: v1,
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
          added.push({
            id: makeUuid(),
            trackID: a1,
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
      return { ...prev, clips: [...prev.clips, ...added] }
    })
    selectSingleClip(primaryClipId)
  }, [mutateProject, selectSingleClip])

  const handleDropAssetAt = useCallback((assetId: string, startSec: number, trackId?: string) => {
    const asset = projectRef.current.assets.find((a) => a.id === assetId)
    if (!asset) return
    const res = dropAssetOntoTimeline(projectRef.current, asset, startSec, trackId)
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
    if (!window.openEditroom?.removeSilences || silenceCutBusy) return
    setSilenceCutBusy(true)
    try {
      const res = await window.openEditroom.removeSilences({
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

  const updateSelectedClip = useCallback((patch: Partial<Clip>) => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    mutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === sid ? { ...c, ...patch } : c))
    }))
  }, [mutateProject, selectedClipIdRef])

  const updateSelectedClipLive = useCallback((patch: Partial<Clip>) => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    liveProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === sid ? { ...c, ...patch } : c))
    }))
  }, [liveProject, selectedClipIdRef])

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
        const orig = prev.clips.find((c) => c.id === clipId)
        if (!orig || isTrackLocked(prev, orig.trackID)) return prev
        const oldEnd = orig.start + orig.duration
        const nextEnd = nextStart + nextDuration
        const delta = stickyDelta !== undefined ? nextEnd - oldEnd : 0
        const isHeadTrim =
          Math.abs(nextEnd - oldEnd) < 0.02 && Math.abs(nextStart - orig.start) > 1e-4
        const isTailTrim =
          Math.abs(nextStart - orig.start) < 1e-4 && Math.abs(nextDuration - orig.duration) > 1e-4

        return {
          ...prev,
          clips: prev.clips.map((c) => {
            if (c.id === clipId) {
              let computedSource = nextSourceStart >= 0 ? nextSourceStart : c.sourceStart
              if (isHeadTrim && clipPlaysSource(c) && c.ramp) {
                computedSource = Math.max(0, clipSourceTimeAt(c, nextStart))
              }
              let nextTf = c.transform
              if (isHeadTrim && nextTf) {
                nextTf = shiftClipTransform(nextTf, nextStart - c.start, nextDuration)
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
            if (stickyDelta !== undefined && c.trackID === orig.trackID && !isTrackLocked(prev, c.trackID) && c.start >= oldEnd - 0.02) {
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
    const keepIds = new Set(pendingOverlapKeepIdsRef.current)
    pendingOverlapKeepIdsRef.current.clear()
    if (keepIds.size > 0) {
      liveProject((prev) => resolveOverlapsInProject(prev, keepIds))
    }
    commitLive()
  }, [commitLive, liveProject])

  const handleTimelineFadeClip = useCallback(
    (clipId: string, side: 'in' | 'out', nextFadeSec: number) => {
      liveProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId || isTrackLocked(prev, c.trackID)) return c
          return side === 'in'
            ? { ...c, fadeIn: Math.max(0, Math.min(c.duration - c.fadeOut, nextFadeSec)) }
            : { ...c, fadeOut: Math.max(0, Math.min(c.duration - c.fadeIn, nextFadeSec)) }
        })
      }))
    },
    [liveProject]
  )

  return {
    silenceCutBusy,
    copiedAttrsRef,
    appendAssetToTimeline,
    handleDropAssetAt,
    handleAddTitle,
    handleAddSolid,
    handleAddTrack,
    handleDeleteTrack,
    handleCloseGaps,
    handleDuplicateClips,
    handleToggleMuteClips,
    handleDeleteClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleRemoveSilences,
    handleRippleTrim,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleCommitFolderDraft,
    handleDeleteFolder,
    updateSelectedGrade,
    updateSelectedClip,
    updateSelectedClipLive,
    handleTimelineSplit,
    handleTimelineDelete,
    handleTimelineMoveOrTrim,
    handleTimelineMoveClips,
    handleCommitTimelineEdit,
    handleTimelineFadeClip
  }
}
