import { useCallback, useState } from 'react'
import type { ContextMenuItem } from '../components/ContextMenu'
import type { FolderDraftMode } from '../components/MediaLibraryPane'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  freezeClipAtPlayhead,
  isTrackLocked,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  reverseClipsInProject,
  splitProjectAt,
  type Clip,
  type ColorGrade,
  type CopiedClipAttributes,
  type MediaAsset,
  type MediaFolder,
  type Project
} from '../types/project'
import type { SharedClipClipboard } from './useTimelineActions'

export interface ActiveContextMenu {
  x: number
  y: number
  items: ContextMenuItem[]
}

interface UseContextMenusOptions {
  language: AppLanguage
  projectRef: React.MutableRefObject<Project>
  playheadRef: React.MutableRefObject<number>
  selectedClipIdsRef: React.MutableRefObject<Set<string>>
  copiedAttrsRef: React.MutableRefObject<CopiedClipAttributes | null>
  copiedGradeRef: React.MutableRefObject<ColorGrade | null>
  clipClipboardRef: React.MutableRefObject<SharedClipClipboard | null>
  silenceCutBusy: boolean
  mutateProject: (fn: (prev: Project) => Project) => void
  handleDuplicateClips: (ids?: Set<string>) => void
  handleCopyClips: (ids?: Set<string>) => void
  handleCutClips: (ids?: Set<string>) => void
  handlePasteClips: (atTime?: number) => void
  handleCopyAttributes: (clipId?: string) => void
  handlePasteAttributes: (ids?: Set<string>) => void
  handleCopyColorGrade: (clipId?: string) => void
  handlePasteColorGrade: (ids?: Set<string>) => void
  handleEvenOutAudioLevels: (ids?: Set<string>) => void
  handleRemoveSilences: (clipId?: string) => Promise<void>
  handleToggleMuteClips: (ids?: Set<string>) => void
  handleDeleteClips: (ids: Set<string>, ripple: boolean) => void
  handleDeleteGapAt: (trackId: string, timeSec: number) => void
  handleCloseTrackGaps: (trackId: string) => void
  handleAddTrack: (kind: 'video' | 'audio') => void
  appendAssetToTimeline: (asset: MediaAsset) => void
  appendAssetsToTimeline: (assets: MediaAsset[]) => void
  handleDeleteMediaAssets: (assetIds: string[]) => void
  handleMatchSequenceToAsset: (asset: MediaAsset) => void
  onReloadAssetFromDisk: (asset: MediaAsset) => Promise<MediaAsset | null>
  onRevealAssetInMedia: (assetId: string) => void
  handleMoveAssetToFolder: (assetId: string, folderId: string | null) => void
  handleToggleHideAsset: (assetId: string) => void
  handleDeleteFolder: (folderId: string) => void
  setFolderDraftMode: (mode: FolderDraftMode) => void
  setFolderDraftName: (name: string) => void
  selectSingleClip?: (id: string | null) => void
  showToast: (msg: string, ms?: number) => void
}

export function useContextMenus({
  language,
  projectRef,
  playheadRef,
  selectedClipIdsRef,
  copiedAttrsRef,
  copiedGradeRef,
  clipClipboardRef,
  silenceCutBusy,
  mutateProject,
  handleDuplicateClips,
  handleCopyClips,
  handleCutClips,
  handlePasteClips,
  handleCopyAttributes,
  handlePasteAttributes,
  handleCopyColorGrade,
  handlePasteColorGrade,
  handleEvenOutAudioLevels,
  handleRemoveSilences,
  handleToggleMuteClips,
  handleDeleteClips,
  handleDeleteGapAt,
  handleCloseTrackGaps,
  handleAddTrack,
  appendAssetToTimeline,
  appendAssetsToTimeline,
  handleDeleteMediaAssets,
  handleMatchSequenceToAsset,
  onReloadAssetFromDisk,
  onRevealAssetInMedia,
  handleMoveAssetToFolder,
  handleToggleHideAsset,
  handleDeleteFolder,
  setFolderDraftMode,
  setFolderDraftName,
  selectSingleClip,
  showToast
}: UseContextMenusOptions) {
  const [contextMenu, setContextMenu] = useState<ActiveContextMenu | null>(null)
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const handleRelinkMediaFile = useCallback(
    async (assetId: string) => {
      if (!window.openEditroom?.relinkMediaFileDialog) return
      const res = await window.openEditroom.relinkMediaFileDialog(assetId)
      if (res.canceled) return
      if (!res.ok) {
        showToast(res.error || ex.relinkFile, 3000)
        return
      }
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = normalizeLoadedProject((parsed.project ?? parsed) as Project)
        mutateProject(() => nextProj)
        showToast(`${ex.relinkFile}: ${res.newPath?.split(/[\\/]/).pop() ?? 'OK'}`, 2600)
      }
    },
    [ex.relinkFile, mutateProject, showToast]
  )

  const openClipContextMenu = useCallback(
    (clip: Clip, clientX: number, clientY: number) => {
      const locked = isTrackLocked(projectRef.current, clip.trackID)
      const ph = playheadRef.current
      const minDur = 1 / Math.max(1, projectRef.current.fps)
      const canSplit = !locked && ph > clip.start + minDur && ph < clip.start + clip.duration - minDur
      const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid'
      const hasAudioKind = clip.kind === 'video' || clip.kind === 'audio'
      const isMuted = clip.gainDB <= -59.5
      const hasDissolve = Boolean(clip.transitionIn && clip.transitionIn.duration > 0)
      const activeSet =
        selectedClipIdsRef.current.has(clip.id) && selectedClipIdsRef.current.size > 1
          ? selectedClipIdsRef.current
          : new Set([clip.id])
      const countSuffix = activeSet.size > 1 ? ` (${activeSet.size})` : ''

      const cleanCtx = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '')
      const items: ContextMenuItem[] = [
        {
          label: cleanCtx(tr.ctxSplitAtPlayhead),
          shortcut: 'B',
          disabled: !canSplit,
          onSelect: () => mutateProject((prev) => splitProjectAt(prev, playheadRef.current, activeSet))
        },
        {
          label: `${wb.ctxCopyClips}${countSuffix}`,
          shortcut: 'Ctrl+C',
          onSelect: () => handleCopyClips(activeSet)
        },
        {
          label: `${wb.ctxCutClips}${countSuffix}`,
          shortcut: 'Ctrl+X',
          disabled: locked,
          onSelect: () => handleCutClips(activeSet)
        },
        {
          label: wb.ctxPasteClips,
          shortcut: 'Ctrl+V',
          disabled: !clipClipboardRef.current || clipClipboardRef.current.clips.length === 0,
          onSelect: () => handlePasteClips()
        },
        {
          label: `${cleanCtx(tr.ctxDuplicate)}${countSuffix}`,
          shortcut: 'Ctrl+D',
          disabled: locked,
          onSelect: () => handleDuplicateClips(activeSet)
        },
        {
          label: tr.ctxDetachAudio,
          disabled: locked || !clip.linkID,
          onSelect: () => {
            const link = clip.linkID
            if (!link) return
            mutateProject((prev) => ({
              ...prev,
              clips: prev.clips.map((c) => (c.linkID === link ? { ...c, linkID: undefined } : c))
            }))
            showToast(tr.ctxDetachAudio, 1800)
          }
        },
        { type: 'separator' },
        {
          label: cleanCtx(tr.ctxCopyAttributes),
          shortcut: 'Ctrl+Shift+C',
          onSelect: () => handleCopyAttributes(clip.id)
        },
        {
          label: `${cleanCtx(tr.ctxPasteAttributes)}${countSuffix}`,
          shortcut: 'Ctrl+Shift+V',
          disabled: locked || !copiedAttrsRef.current,
          onSelect: () => handlePasteAttributes(activeSet)
        },
        ...(isVisual
          ? [
              {
                label: wb.ctxCopyGrade,
                onSelect: () => handleCopyColorGrade(clip.id)
              } as ContextMenuItem,
              {
                label: `${wb.ctxPasteGrade}${countSuffix}`,
                disabled: locked || !copiedGradeRef.current,
                onSelect: () => handlePasteColorGrade(activeSet)
              } as ContextMenuItem
            ]
          : []),
        ...(hasAudioKind
          ? [
              {
                label: `${wb.ctxEvenOutLevels}${countSuffix}`,
                disabled: locked,
                onSelect: () => handleEvenOutAudioLevels(activeSet)
              } as ContextMenuItem
            ]
          : []),
        {
          label: tr.ctxCutSilences,
          disabled: locked || !hasAudioKind || silenceCutBusy,
          onSelect: () => void handleRemoveSilences(clip.id)
        },
        { type: 'separator' },
        ...(clip.assetID
          ? [
              {
                label: wb.ctxRevealInMedia,
                shortcut: 'Shift+F',
                onSelect: () => onRevealAssetInMedia(clip.assetID!)
              } as ContextMenuItem
            ]
          : []),
        {
          label: tr.ctxToggleReverse,
          checked: Boolean(clip.reversed),
          disabled: locked || !hasAudioKind || Boolean(clip.freeze),
          onSelect: () => mutateProject((prev) => reverseClipsInProject(prev, activeSet))
        },
        {
          label: tr.ctxInsertFreeze,
          disabled: locked || clip.kind !== 'video' || Boolean(clip.freeze),
          onSelect: () => {
            const res = freezeClipAtPlayhead(projectRef.current, clip.id, playheadRef.current, 2.0)
            if (!res.freezeClipId) return
            mutateProject(() => res.project)
            selectSingleClip?.(res.freezeClipId)
          }
        },
        {
          label: `${cleanCtx(tr.ctxToggleMute)}${countSuffix}`,
          shortcut: 'D',
          checked: isMuted,
          disabled: locked || !hasAudioKind,
          onSelect: () => handleToggleMuteClips(activeSet)
        },
        { type: 'separator' },
        {
          label: tr.ctxToggleDissolve,
          checked: hasDissolve,
          disabled: locked || !isVisual,
          onSelect: () =>
            mutateProject((prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === clip.id
                  ? { ...c, transitionIn: hasDissolve ? undefined : { kind: 'dissolve', duration: Math.min(0.5, c.duration * 0.4) } }
                  : c
              )
            }))
        },
        { type: 'separator' },
        {
          label: `${cleanCtx(tr.ctxDelete)}${countSuffix}`,
          shortcut: 'Del',
          danger: true,
          disabled: locked,
          onSelect: () => handleDeleteClips(activeSet, false)
        },
        {
          label: `${cleanCtx(tr.ctxRippleDelete)}${countSuffix}`,
          shortcut: 'Shift+Del',
          danger: true,
          disabled: locked,
          onSelect: () => handleDeleteClips(activeSet, true)
        }
      ]
      setContextMenu({ x: clientX, y: clientY, items })
    },
    [
      clipClipboardRef,
      copiedAttrsRef,
      copiedGradeRef,
      handleCopyAttributes,
      handleCopyClips,
      handleCopyColorGrade,
      handleCutClips,
      handleDeleteClips,
      handleDuplicateClips,
      handleEvenOutAudioLevels,
      handlePasteAttributes,
      handlePasteClips,
      handlePasteColorGrade,
      handleRemoveSilences,
      handleToggleMuteClips,
      mutateProject,
      onRevealAssetInMedia,
      playheadRef,
      projectRef,
      selectSingleClip,
      selectedClipIdsRef,
      showToast,
      silenceCutBusy,
      tr,
      wb
    ]
  )

  const openTrackGapContextMenu = useCallback(
    (trackId: string, timeSec: number, clientX: number, clientY: number) => {
      const locked = isTrackLocked(projectRef.current, trackId)
      const hasClipboard = Boolean(clipClipboardRef.current && clipClipboardRef.current.clips.length > 0)
      const items: ContextMenuItem[] = [
        {
          label: wb.ctxDeleteGap,
          disabled: locked,
          onSelect: () => handleDeleteGapAt(trackId, timeSec)
        },
        {
          label: wb.ctxCloseTrackGaps,
          disabled: locked,
          onSelect: () => handleCloseTrackGaps(trackId)
        },
        { type: 'separator' },
        {
          label: wb.ctxPasteClips,
          shortcut: 'Ctrl+V',
          disabled: !hasClipboard,
          onSelect: () => handlePasteClips(timeSec)
        },
        { type: 'separator' },
        {
          label: '+ V',
          onSelect: () => handleAddTrack('video')
        },
        {
          label: '+ A',
          onSelect: () => handleAddTrack('audio')
        }
      ]
      setContextMenu({ x: clientX, y: clientY, items })
    },
    [
      clipClipboardRef,
      handleAddTrack,
      handleCloseTrackGaps,
      handleDeleteGapAt,
      handlePasteClips,
      projectRef,
      wb
    ]
  )

  const openMediaContextMenu = useCallback(
    (asset: MediaAsset, clientX: number, clientY: number, selectedAssets?: MediaAsset[]) => {
      const batch = selectedAssets && selectedAssets.length > 1 ? selectedAssets : [asset]
      const batchIds = batch.map((a) => a.id)
      const curFolders = projectRef.current.folders ?? []
      const isHidden = (projectRef.current.hiddenMedia ?? []).includes(asset.id)
      const currentFolder = curFolders.find((f) => normalizeFolderAssetIds(f).includes(asset.id))
      const inTimeline = projectRef.current.clips.some((c) => c.assetID && batchIds.includes(c.assetID))
      const countSuffix = batch.length > 1 ? ` (${batch.length})` : ''

      const items: ContextMenuItem[] = [
        {
          label: `${ex.ctxAddToTimeline}${countSuffix}`,
          onSelect: () => (batch.length > 1 ? appendAssetsToTimeline(batch) : appendAssetToTimeline(asset))
        },
        ...(asset.width > 0 && asset.height > 0 && batch.length === 1
          ? [
              {
                label: wb.ctxMatchSequence,
                onSelect: () => handleMatchSequenceToAsset(asset)
              } as ContextMenuItem
            ]
          : []),
        { type: 'separator' },
        ...(batch.length === 1
          ? [
              {
                label: wb.ctxShowInExplorer,
                onSelect: () => {
                  void window.openEditroom?.showMediaInFolder?.(asset.path)
                }
              } as ContextMenuItem,
              {
                label: wb.ctxReloadDisk,
                onSelect: () => {
                  void onReloadAssetFromDisk(asset).then((ok) => {
                    if (ok) showToast(`${wb.toastReloadedMedia}: ${asset.name}`, 2000)
                  })
                }
              } as ContextMenuItem,
              {
                label: ex.ctxRelinkMedia,
                onSelect: () => void handleRelinkMediaFile(asset.id)
              } as ContextMenuItem,
              { type: 'separator' } as ContextMenuItem
            ]
          : []),
        ...(currentFolder
          ? [
              {
                label: ex.ctxMoveToRoot,
                onSelect: () => batchIds.forEach((id) => handleMoveAssetToFolder(id, null))
              } as ContextMenuItem
            ]
          : []),
        ...curFolders.map(
          (f): ContextMenuItem => ({
            label: `${ex.ctxMoveToFolder} "${f.name}"`,
            checked: currentFolder?.id === f.id,
            onSelect: () => batchIds.forEach((id) => handleMoveAssetToFolder(id, f.id))
          })
        ),
        {
          label: ex.ctxNewFolderWithMedia,
          onSelect: () => {
            setFolderDraftMode({ kind: 'create', moveAssetId: asset.id })
            setFolderDraftName('')
          }
        },
        { type: 'separator' },
        {
          label: isHidden ? ex.ctxUnhideMedia : ex.ctxHideMedia,
          onSelect: () => batchIds.forEach((id) => handleToggleHideAsset(id))
        },
        {
          label: `${inTimeline ? wb.ctxDeleteMediaInUse : wb.ctxDeleteMedia}${countSuffix}`,
          danger: true,
          onSelect: () => handleDeleteMediaAssets(batchIds)
        }
      ]
      setContextMenu({ x: clientX, y: clientY, items })
    },
    [
      appendAssetToTimeline,
      appendAssetsToTimeline,
      ex,
      handleDeleteMediaAssets,
      handleMatchSequenceToAsset,
      handleMoveAssetToFolder,
      handleRelinkMediaFile,
      handleToggleHideAsset,
      onReloadAssetFromDisk,
      projectRef,
      setFolderDraftMode,
      setFolderDraftName,
      showToast,
      wb
    ]
  )

  const openFolderContextMenu = useCallback(
    (folder: MediaFolder, clientX: number, clientY: number) => {
      const items: ContextMenuItem[] = [
        {
          label: ex.ctxRenameFolder,
          onSelect: () => {
            setFolderDraftMode({ kind: 'rename', folderId: folder.id })
            setFolderDraftName(folder.name)
          }
        },
        {
          label: ex.ctxDeleteFolder,
          danger: true,
          onSelect: () => handleDeleteFolder(folder.id)
        }
      ]
      setContextMenu({ x: clientX, y: clientY, items })
    },
    [ex, handleDeleteFolder, setFolderDraftMode, setFolderDraftName]
  )

  return {
    contextMenu,
    closeContextMenu: useCallback(() => setContextMenu(null), []),
    openClipContextMenu,
    openTrackGapContextMenu,
    openMediaContextMenu,
    openFolderContextMenu
  }
}
