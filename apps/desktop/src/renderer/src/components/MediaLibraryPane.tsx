// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import { normalizeFolderAssetIds, type MediaAsset, type MediaFolder } from '../types/project'
import { SparkIcon } from './Icons'
import { readBrandStorage, writeBrandStorage } from '../../../shared/brand'

export type FolderDraftMode =
  | { kind: 'create'; moveAssetId?: string }
  | { kind: 'rename'; folderId: string }
  | null

function normalizeDirPath(p: string): string {
  const norm = (p || '').replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  return idx > 0 ? norm.slice(0, idx) : ''
}

function splitBreadcrumbSegments(dir: string): Array<{ label: string; fullPath: string }> {
  const clean = dir.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!clean) return []
  const parts = clean.split('/').filter(Boolean)
  const out: Array<{ label: string; fullPath: string }> = []
  let acc = clean.startsWith('/') ? '/' : ''
  for (let i = 0; i < parts.length; i++) {
    acc = acc === '' ? parts[i] : acc === '/' ? `/${parts[i]}` : `${acc}/${parts[i]}`
    out.push({ label: parts[i], fullPath: acc })
  }
  return out
}

export interface MediaLibraryPaneProps {
  embedded?: boolean
  language: AppLanguage
  libWidth: number
  dragHover: boolean
  totalAssetsCount: number
  allAssets?: MediaAsset[]
  filteredAssets: MediaAsset[]
  folders: MediaFolder[]
  hiddenSet: Set<string>
  offlinePaths: Set<string>
  thumbs: Record<string, string>
  filmstrips: Record<string, string[]>
  assetBpm: Record<string, number>
  aiSearchSnippets?: Record<string, string>
  searchQuery: string
  mediaFilter: 'all' | 'video' | 'image' | 'audio'
  activeFolderId: string | null
  activeDiskDir?: string | null
  showHiddenMedia: boolean
  showCases: boolean
  folderDraftMode: FolderDraftMode
  folderDraftName: string
  revealTarget?: { assetId: string; seq: number } | null
  draggingAssetRef: React.MutableRefObject<MediaAsset | null>
  draggingAssetsRef?: React.MutableRefObject<MediaAsset[]>
  onSearchQueryChange: (q: string) => void
  onMediaFilterChange: (filter: 'all' | 'video' | 'image' | 'audio') => void
  onActiveFolderChange: (id: string | null) => void
  onActiveDiskDirChange?: (dir: string | null) => void
  onMountWatchFolder?: () => void
  onSyncDiskFolders?: () => void
  diskSyncBusy?: boolean
  onPruneFolders?: () => void
  onToggleShowHidden: () => void
  onFolderDraftModeChange: (mode: FolderDraftMode) => void
  onFolderDraftNameChange: (name: string) => void
  onCommitFolderDraft: () => void
  onOpenCases: () => void
  onLoadSamples: () => void
  onOpenImport: () => void
  onAppendAsset: (asset: MediaAsset) => void
  onAppendAssets?: (assets: MediaAsset[]) => void
  onEnsureFilmstrip?: (asset: MediaAsset) => void
  onHoverSourcePreview?: (asset: MediaAsset | null, timeSec: number) => void
  onOpenMediaContextMenu: (asset: MediaAsset, x: number, y: number, selectedAssets?: MediaAsset[]) => void
  onOpenFolderContextMenu: (folder: MediaFolder, x: number, y: number) => void
}

function readViewModePref(): 'grid' | 'list' {
  return readBrandStorage('directcut.mediaViewMode') === 'list' ? 'list' : 'grid'
}

export const MediaLibraryPane: React.FC<MediaLibraryPaneProps> = React.memo(({
  embedded = false,
  language,
  libWidth,
  dragHover,
  totalAssetsCount,
  allAssets,
  filteredAssets,
  folders,
  hiddenSet,
  offlinePaths,
  thumbs,
  filmstrips,
  assetBpm,
  aiSearchSnippets,
  searchQuery,
  mediaFilter,
  activeFolderId,
  activeDiskDir = null,
  showHiddenMedia,
  showCases,
  folderDraftMode,
  folderDraftName,
  revealTarget,
  draggingAssetRef,
  draggingAssetsRef,
  onSearchQueryChange,
  onMediaFilterChange,
  onActiveFolderChange,
  onActiveDiskDirChange,
  onMountWatchFolder,
  onSyncDiskFolders,
  diskSyncBusy = false,
  onPruneFolders,
  onToggleShowHidden,
  onFolderDraftModeChange,
  onFolderDraftNameChange,
  onCommitFolderDraft,
  onOpenCases,
  onLoadSamples,
  onOpenImport,
  onAppendAsset,
  onAppendAssets,
  onEnsureFilmstrip,
  onHoverSourcePreview,
  onOpenMediaContextMenu,
  onOpenFolderContextMenu
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => readViewModePref())
  const [browseDiskMode, setBrowseDiskMode] = useState(false)
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(() => new Set())
  const [scrubState, setScrubState] = useState<{ assetId: string; frac: number } | null>(null)
  const [flashAssetId, setFlashAssetId] = useState<string | null>(null)
  const zh = language === 'zh-CN'

  const diskDirs = useMemo(() => {
    const source = allAssets ?? filteredAssets
    const counts = new Map<string, number>()
    for (const a of source) {
      const d = normalizeDirPath(a.path)
      if (!d) continue
      counts.set(d, (counts.get(d) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .map(([dir, count]) => ({
        dir,
        label: dir.split('/').pop() || dir,
        count
      }))
      .sort((a, b) => a.dir.localeCompare(b.dir))
  }, [allAssets, filteredAssets])

  const breadcrumbs = useMemo(() => (activeDiskDir ? splitBreadcrumbSegments(activeDiskDir) : []), [activeDiskDir])
  const watchedFolderCount = useMemo(() => folders.filter((f) => Boolean(f.diskPath)).length, [folders])
  const activeWatchedFolder = useMemo(
    () => (activeFolderId ? folders.find((f) => f.id === activeFolderId && Boolean(f.diskPath)) ?? null : null),
    [activeFolderId, folders]
  )
  const activeWatchedCrumbs = useMemo(
    () => (activeWatchedFolder?.diskPath ? splitBreadcrumbSegments(activeWatchedFolder.diskPath) : []),
    [activeWatchedFolder]
  )

  const lastClickedIdRef = useRef<string | null>(null)
  const lastPreviewTsRef = useRef<number>(0)
  const listContainerRef = useRef<HTMLDivElement>(null)

  const toggleViewMode = (mode: 'grid' | 'list'): void => {
    setViewMode(mode)
    writeBrandStorage('directcut.mediaViewMode', mode)
  }

  // Reveal in Media scroll + highlight flash
  useEffect(() => {
    if (!revealTarget?.assetId) return
    const id = revealTarget.assetId
    setSelectedAssetIds(new Set([id]))
    setFlashAssetId(id)
    const timer = window.setTimeout(() => {
      const el = listContainerRef.current?.querySelector(`[data-magic-asset-id="${CSS.escape(id)}"]`) as HTMLElement | null
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 30)
    const clearFlash = window.setTimeout(() => setFlashAssetId((cur) => (cur === id ? null : cur)), 1400)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(clearFlash)
    }
  }, [revealTarget])

  // Clean stale selection when filter removes assets
  const selectedFiltered = filteredAssets.filter((a) => selectedAssetIds.has(a.id))

  const handleCardClick = (e: React.MouseEvent, asset: MediaAsset, idx: number): void => {
    if (e.shiftKey && lastClickedIdRef.current) {
      const anchorIdx = filteredAssets.findIndex((a) => a.id === lastClickedIdRef.current)
      if (anchorIdx >= 0) {
        const lo = Math.min(anchorIdx, idx)
        const hi = Math.max(anchorIdx, idx)
        const next = new Set(e.ctrlKey || e.metaKey ? selectedAssetIds : [])
        for (let i = lo; i <= hi; i++) next.add(filteredAssets[i].id)
        setSelectedAssetIds(next)
        return
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedAssetIds)
      if (next.has(asset.id)) next.delete(asset.id)
      else next.add(asset.id)
      setSelectedAssetIds(next)
      lastClickedIdRef.current = asset.id
      return
    }
    setSelectedAssetIds(new Set([asset.id]))
    lastClickedIdRef.current = asset.id
  }

  const handleThumbMouseMove = (e: React.MouseEvent<HTMLDivElement>, asset: MediaAsset): void => {
    if (asset.kind !== 'video' || offlinePaths.has(asset.path)) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 4) return
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    setScrubState({ assetId: asset.id, frac })
    onEnsureFilmstrip?.(asset)
    const now = performance.now()
    if (onHoverSourcePreview && now - lastPreviewTsRef.current >= 65) {
      lastPreviewTsRef.current = now
      onHoverSourcePreview(asset, frac * Math.max(0.05, asset.duration || 0))
    }
  }

  const handleThumbMouseLeave = (asset: MediaAsset): void => {
    if (scrubState?.assetId === asset.id) setScrubState(null)
    if (asset.kind === 'video') onHoverSourcePreview?.(null, 0)
  }

  const content = (
    <>
      <div className="pane-header">
        <span className="section-label">
          {tr.mediaHeader}{totalAssetsCount > 0 ? ` (${filteredAssets.length}/${totalAssetsCount})` : ''}
        </span>
        <div className="library-header-actions">
          <button
            type="button"
            data-testid="top-bar-cases"
            className={`tool-btn library-cases-btn ${showCases ? 'active' : ''}`}
            onClick={onOpenCases}
            title={tr.browseCasesCta}
          >
            {tr.casesBtn}
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={onLoadSamples}
            title={tr.loadDemoMedia}
          >
            {tr.demo}
          </button>
          <button
            type="button"
            className="tool-btn active"
            onClick={onOpenImport}
            title={`${tr.importBtn} (Ctrl+I)`}
          >
            {tr.importBtn}
          </button>
        </div>
      </div>

      <div className="library-search-row">
        <input
          className="search-box"
          style={{ margin: 0, flex: 1, minWidth: 0 }}
          placeholder={tr.searchPlaceholder}
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
        />
        <div className="media-view-toggle">
          <button
            type="button"
            className={`media-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
            onClick={() => toggleViewMode('grid')}
            title={wb.mediaViewGrid}
          >
            ⊞
          </button>
          <button
            type="button"
            className={`media-view-btn ${viewMode === 'list' ? 'active' : ''}`}
            onClick={() => toggleViewMode('list')}
            title={wb.mediaViewList}
          >
            ≡
          </button>
        </div>
      </div>

      {totalAssetsCount > 0 && (
        <div className="media-filter-bar">
          {(
            [
              ['all', tr.filterAll],
              ['video', tr.filterVideo],
              ['image', tr.filterImage],
              ['audio', tr.filterAudio]
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`media-filter-pill ${mediaFilter === k ? 'active' : ''}`}
              onClick={() => onMediaFilterChange(k)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {selectedFiltered.length > 1 && (
        <div className="media-multi-bar">
          <span className="mono" style={{ fontSize: 10.5 }}>
            {selectedFiltered.length} {wb.mediaSelectedCount}
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="tool-btn active"
              style={{ height: 20, fontSize: 10, padding: '0 6px' }}
              onClick={() => {
                if (onAppendAssets) onAppendAssets(selectedFiltered)
                else selectedFiltered.forEach((a) => onAppendAsset(a))
              }}
              title={ex.ctxAddToTimeline}
            >
              + {ex.ctxAddToTimeline}
            </button>
            <button
              type="button"
              className="tool-btn"
              style={{ height: 20, fontSize: 10, padding: '0 5px' }}
              onClick={() => setSelectedAssetIds(new Set())}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="media-folder-bar">
        <button
          type="button"
          className={`media-folder-pill ${activeFolderId === null ? 'active' : ''}`}
          onClick={() => onActiveFolderChange(null)}
        >
          <span className="media-folder-name">{tr.allItems}</span>
        </button>
        {folders.map((f) => {
          const count = normalizeFolderAssetIds(f).length
          const isWatched = Boolean(f.diskPath)
          return (
            <button
              key={f.id}
              type="button"
              className={`media-folder-pill ${activeFolderId === f.id ? 'active' : ''} ${isWatched ? 'watched' : ''}`}
              onClick={() => onActiveFolderChange(activeFolderId === f.id ? null : f.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                onOpenFolderContextMenu(f, e.clientX, e.clientY)
              }}
              title={isWatched ? `${f.name} (${count}) · Watch: ${f.diskPath}` : `${f.name} (${count})`}
            >
              {isWatched && <span className="watch-folder-dot" aria-hidden="true" />}
              <span className="media-folder-name">{f.name}</span>
              <span className="mono media-folder-count">{count}</span>
            </button>
          )
        })}
        {hiddenSet.size > 0 && (
          <button
            type="button"
            className={`media-folder-pill hidden-toggle ${showHiddenMedia ? 'active' : ''}`}
            onClick={onToggleShowHidden}
            title={tr.hiddenItems}
          >
            <span className="media-folder-name">{tr.hiddenItems}</span>
            <span className="mono media-folder-count">{hiddenSet.size}</span>
          </button>
        )}
      </div>

      <div className="media-folder-actions-row">
        <button
          type="button"
          className="media-folder-action-btn"
          onClick={() => {
            onFolderDraftModeChange({ kind: 'create' })
            onFolderDraftNameChange('')
          }}
          title={tr.newFolder}
        >
          {tr.newFolder}
        </button>
        {onMountWatchFolder && (
          <button
            type="button"
            className="media-folder-action-btn"
            onClick={onMountWatchFolder}
            title={zh ? '挂载本地磁盘文件夹并实时双向监听增删 (Watch Folder)' : 'Mount a local disk folder with live bidirectional watch'}
          >
            📂 {zh ? '挂载目录' : 'Watch'}
          </button>
        )}
        {onSyncDiskFolders && watchedFolderCount > 0 && (
          <button
            type="button"
            className="media-folder-action-btn"
            disabled={diskSyncBusy}
            onClick={onSyncDiskFolders}
            title={zh ? '立即扫描全部挂载磁盘目录，同步新增/删除媒体' : 'Scan all mounted disk folders and sync changes now'}
          >
            ↻ {diskSyncBusy ? (zh ? '同步中…' : 'Syncing…') : zh ? '同步磁盘' : 'Sync'}
          </button>
        )}
        {onActiveDiskDirChange && diskDirs.length > 0 && (
          <button
            type="button"
            className={`media-folder-action-btn ${browseDiskMode || activeDiskDir ? 'active' : ''}`}
            onClick={() => {
              const next = !browseDiskMode
              setBrowseDiskMode(next)
              if (!next && activeDiskDir) onActiveDiskDirChange(null)
            }}
            title={zh ? '按真实磁盘目录层级浏览素材' : 'Browse media by real disk folder hierarchy'}
          >
            📁 {zh ? '磁盘目录' : 'Disk'}
          </button>
        )}
        {onPruneFolders && folders.length > 0 && (
          <button
            type="button"
            className="media-folder-action-btn"
            onClick={onPruneFolders}
            title={zh ? '同步清理空分组及已失效/离线素材引用 (pruneFolders)' : 'Sync & prune empty or stale virtual folders'}
          >
            🧹 {zh ? '清理目录' : 'Prune'}
          </button>
        )}
      </div>

      {activeWatchedFolder?.diskPath && (
        <div className="watch-folder-banner">
          <div className="watch-folder-banner-left">
            <span className="watch-folder-dot" aria-hidden="true" />
            <span className="watch-folder-tag">{zh ? '实时同步' : 'LIVE WATCH'}</span>
            <div className="disk-breadcrumb-bar mono" title={activeWatchedFolder.diskPath}>
              {activeWatchedCrumbs.slice(-3).map((seg, idx) => (
                <React.Fragment key={seg.fullPath}>
                  {idx > 0 && <span className="disk-crumb-sep">/</span>}
                  <span className="disk-crumb-static">{seg.label}</span>
                </React.Fragment>
              ))}
            </div>
          </div>
          {onSyncDiskFolders && (
            <button
              type="button"
              className="tool-btn"
              style={{ height: 20, fontSize: 10, padding: '0 6px' }}
              disabled={diskSyncBusy}
              onClick={onSyncDiskFolders}
            >
              ↻ {zh ? '刷新' : 'Sync'}
            </button>
          )}
        </div>
      )}

      {(browseDiskMode || activeDiskDir) && onActiveDiskDirChange && diskDirs.length > 0 && (
        <div className="disk-breadcrumb-panel">
          <div className="disk-breadcrumb-bar mono">
            <button
              type="button"
              className={`disk-crumb-btn ${!activeDiskDir ? 'active' : ''}`}
              onClick={() => onActiveDiskDirChange(null)}
            >
              {zh ? '全部磁盘目录' : 'All Disk Folders'}
            </button>
            {breadcrumbs.map((seg) => (
              <React.Fragment key={seg.fullPath}>
                <span className="disk-crumb-sep">/</span>
                <button
                  type="button"
                  className={`disk-crumb-btn ${activeDiskDir === seg.fullPath ? 'active' : ''}`}
                  onClick={() => onActiveDiskDirChange(seg.fullPath)}
                  title={seg.fullPath}
                >
                  {seg.label}
                </button>
              </React.Fragment>
            ))}
          </div>
          <div className="disk-dir-chips">
            {diskDirs.map((d) => (
              <button
                key={d.dir}
                type="button"
                className={`media-folder-pill ${activeDiskDir === d.dir ? 'active' : ''}`}
                onClick={() => onActiveDiskDirChange(activeDiskDir === d.dir ? null : d.dir)}
                title={d.dir}
              >
                <span>📂 {d.label}</span>
                <span className="mono" style={{ opacity: 0.65 }}>{d.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {folderDraftMode && (
        <div className="media-folder-input-row">
          <input
            type="text"
            autoFocus
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            placeholder={
              folderDraftMode.kind === 'rename'
                ? ex.toastRenameFolderPlaceholder
                : ex.toastNewFolderPlaceholder
            }
            value={folderDraftName}
            onChange={(e) => onFolderDraftNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                onCommitFolderDraft()
              } else if (e.key === 'Escape') {
                onFolderDraftModeChange(null)
                onFolderDraftNameChange('')
              }
            }}
          />
          <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={onCommitFolderDraft}>
            OK
          </button>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 24, padding: '0 6px' }}
            onClick={() => {
              onFolderDraftModeChange(null)
              onFolderDraftNameChange('')
            }}
          >
            ✕
          </button>
        </div>
      )}

      <div
        ref={listContainerRef}
        className={viewMode === 'list' ? 'media-list' : 'media-grid'}
        data-magic-anchor="library-list"
      >
        {filteredAssets.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', color: 'var(--text-faint)', padding: '24px 8px', textAlign: 'center', lineHeight: 1.6 }}>
            {totalAssetsCount === 0 ? (
              <div className="dc-jy-media-dropzone" data-testid="media-empty-dropzone">
                <button type="button" className="dc-jy-media-import-hero" data-testid="btn-media-empty-import" onClick={onOpenImport}>
                  <span>+ {zh ? '导入' : 'Import'}</span>
                </button>
                <div style={{ fontSize: 11.5 }}>{tr.dropMediaHint}</div>
                <div className="empty-cta-stack">
                  <button type="button" className="pill-btn" onClick={onOpenCases} title={ex.casesModalSubtitle}>
                    <SparkIcon />
                    <span>{tr.browseCasesCta}</span>
                  </button>
                  <button type="button" className="pill-btn" onClick={onLoadSamples} title={tr.loadDemoMedia}>
                    {tr.loadDemoMedia}
                  </button>
                </div>
              </div>
            ) : (
              tr.noMatchingMedia
            )}
          </div>
        ) : (
          filteredAssets.map((a, idx) => {
            const durSec = Math.max(0, Math.floor(a.duration || 0))
            const durLabel = `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}`
            const isHidden = hiddenSet.has(a.id)
            const isOffline = offlinePaths.has(a.path)
            const isSelected = selectedAssetIds.has(a.id)
            const isFlashing = flashAssetId === a.id
            const isScrubbing = scrubState?.assetId === a.id
            const strip = filmstrips[a.id]
            let displayImg = thumbs[a.id]
            if (isScrubbing && strip && strip.length > 0) {
              const frameIdx = Math.min(strip.length - 1, Math.floor(scrubState.frac * strip.length))
              displayImg = strip[frameIdx] || displayImg
            }

            const metaTitle =
              a.kind === 'image'
                ? `${a.name} (${a.width}×${a.height})`
                : `${a.name} (${durLabel}${a.width ? ` · ${a.width}×${a.height}` : ''})`

            const handleDragStart = (e: React.DragEvent): void => {
              const dragBatch =
                selectedAssetIds.has(a.id) && selectedFiltered.length > 1
                  ? selectedFiltered
                  : [a]
              draggingAssetRef.current = a
              if (draggingAssetsRef) draggingAssetsRef.current = dragBatch
              e.dataTransfer.setData('application/x-directcut-asset', a.id)
              if (dragBatch.length > 1) {
                e.dataTransfer.setData('application/x-directcut-assets', JSON.stringify(dragBatch.map((x) => x.id)))
              }
              e.dataTransfer.effectAllowed = 'copy'
            }

            const handleDragEnd = (): void => {
              draggingAssetRef.current = null
              if (draggingAssetsRef) draggingAssetsRef.current = []
            }

            const handleCtx = (e: React.MouseEvent): void => {
              e.preventDefault()
              const batch =
                selectedAssetIds.has(a.id) && selectedFiltered.length > 1
                  ? selectedFiltered
                  : [a]
              onOpenMediaContextMenu(a, e.clientX, e.clientY, batch)
            }

            if (viewMode === 'list') {
              return (
                <div
                  key={a.id}
                  data-magic-asset-id={a.id}
                  draggable
                  onDragStart={handleDragStart}
                  onDragEnd={handleDragEnd}
                  onClick={(e) => handleCardClick(e, a, idx)}
                  onDoubleClick={() => onAppendAsset(a)}
                  onContextMenu={handleCtx}
                  className={`media-list-row ${isHidden ? 'is-hidden' : ''} ${isSelected ? 'selected' : ''} ${isFlashing ? 'flash-reveal' : ''}`}
                  title={metaTitle}
                >
                  <div
                    className="media-list-thumb"
                    onMouseMove={(e) => handleThumbMouseMove(e, a)}
                    onMouseLeave={() => handleThumbMouseLeave(a)}
                    style={
                      displayImg
                        ? undefined
                        : {
                            background:
                              a.kind === 'audio'
                                ? 'linear-gradient(135deg,#244d35,#132319)'
                                : 'linear-gradient(135deg,#2b3a4a,#141920)'
                          }
                    }
                  >
                    {displayImg && <img className="media-thumb-img" src={displayImg} alt={a.name} draggable={false} />}
                    {isScrubbing && (
                      <div className="media-scrub-bar">
                        <div className="media-scrub-fill" style={{ width: `${Math.round(scrubState.frac * 100)}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="media-list-info">
                    <div className="media-list-name">{a.name}</div>
                    {aiSearchSnippets?.[a.id] && (
                      <div className="media-said-line" title={aiSearchSnippets[a.id]}>
                        “{aiSearchSnippets[a.id]}”
                      </div>
                    )}
                    <div className="media-list-meta mono">
                      {isOffline && <span className="media-offline-pill">{wb.mediaOffline}</span>}
                      <span>{a.kind.toUpperCase()}</span>
                      {a.width > 0 && <span>{a.width}×{a.height}</span>}
                      {a.kind !== 'image' && <span>{durLabel}</span>}
                      {assetBpm[a.id] && <span>{assetBpm[a.id]} BPM</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tool-btn"
                    style={{ height: 22, padding: '0 7px', flexShrink: 0 }}
                    onClick={(e) => {
                      e.stopPropagation()
                      onAppendAsset(a)
                    }}
                    title={ex.ctxAddToTimeline}
                  >
                    +
                  </button>
                </div>
              )
            }

            return (
              <div
                key={a.id}
                data-magic-asset-id={a.id}
                draggable
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onClick={(e) => handleCardClick(e, a, idx)}
                className={`media-card ${isHidden ? 'is-hidden' : ''} ${isSelected ? 'selected' : ''} ${isFlashing ? 'flash-reveal' : ''}`}
                onDoubleClick={() => onAppendAsset(a)}
                onContextMenu={handleCtx}
                title={metaTitle}
              >
                <div
                  className="media-thumb"
                  onMouseMove={(e) => handleThumbMouseMove(e, a)}
                  onMouseLeave={() => handleThumbMouseLeave(a)}
                  style={
                    displayImg
                      ? undefined
                      : {
                          background:
                            a.kind === 'audio'
                              ? 'linear-gradient(135deg,#244d35,#132319)'
                              : 'linear-gradient(135deg,#2b3a4a,#141920)'
                        }
                  }
                >
                  {displayImg && <img className="media-thumb-img" src={displayImg} alt={a.name} draggable={false} />}
                  {isOffline ? (
                    <span className="media-badge-tl offline mono">{wb.mediaOffline}</span>
                  ) : isHidden ? (
                    <span className="media-badge-tl mono">{ex.inspStateHidden}</span>
                  ) : assetBpm[a.id] ? (
                    <span className="media-badge-tl bpm mono">{assetBpm[a.id]} BPM</span>
                  ) : a.kind === 'image' ? (
                    <span className="media-badge-tl mono">IMG</span>
                  ) : a.kind === 'audio' ? (
                    <span className="media-badge-tl mono">AUD</span>
                  ) : null}
                  <button
                    type="button"
                    className="media-add-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onAppendAsset(a)
                    }}
                    title={ex.ctxAddToTimeline}
                  >
                    +
                  </button>
                  {a.kind !== 'image' && <span className="media-duration mono">{durLabel}</span>}
                  {isScrubbing && (
                    <div className="media-scrub-bar">
                      <div className="media-scrub-fill" style={{ width: `${Math.round(scrubState.frac * 100)}%` }} />
                    </div>
                  )}
                </div>
                <span className="media-name">{a.name}</span>
                {aiSearchSnippets?.[a.id] && (
                  <div className="media-said-line" title={aiSearchSnippets[a.id]}>
                    “{aiSearchSnippets[a.id]}”
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </>
  )

  if (embedded) {
    return <div className="dock-panel-wrap">{content}</div>
  }

  return (
    <aside
      className="library-pane"
      data-shortcut-surface="media"
      data-testid="media-library-pane"
      data-swarm-zone="media"
      data-magic-anchor="library"
      style={{
        width: libWidth,
        outline: dragHover ? '2px solid var(--accent)' : 'none',
        outlineOffset: -2
      }}
    >
      {content}
    </aside>
  )
})

MediaLibraryPane.displayName = 'MediaLibraryPane'
