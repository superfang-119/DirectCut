import React from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { normalizeFolderAssetIds, type MediaAsset, type MediaFolder } from '../types/project'
import { SparkIcon } from './Icons'

export type FolderDraftMode =
  | { kind: 'create'; moveAssetId?: string }
  | { kind: 'rename'; folderId: string }
  | null

interface MediaLibraryPaneProps {
  language: AppLanguage
  libWidth: number
  dragHover: boolean
  totalAssetsCount: number
  filteredAssets: MediaAsset[]
  folders: MediaFolder[]
  hiddenSet: Set<string>
  thumbs: Record<string, string>
  assetBpm: Record<string, number>
  searchQuery: string
  mediaFilter: 'all' | 'video' | 'image' | 'audio'
  activeFolderId: string | null
  showHiddenMedia: boolean
  showCases: boolean
  folderDraftMode: FolderDraftMode
  folderDraftName: string
  draggingAssetRef: React.MutableRefObject<MediaAsset | null>
  onSearchQueryChange: (q: string) => void
  onMediaFilterChange: (filter: 'all' | 'video' | 'image' | 'audio') => void
  onActiveFolderChange: (id: string | null) => void
  onToggleShowHidden: () => void
  onFolderDraftModeChange: (mode: FolderDraftMode) => void
  onFolderDraftNameChange: (name: string) => void
  onCommitFolderDraft: () => void
  onOpenCases: () => void
  onLoadSamples: () => void
  onOpenImport: () => void
  onAppendAsset: (asset: MediaAsset) => void
  onOpenMediaContextMenu: (asset: MediaAsset, x: number, y: number) => void
  onOpenFolderContextMenu: (folder: MediaFolder, x: number, y: number) => void
}

export const MediaLibraryPane: React.FC<MediaLibraryPaneProps> = React.memo(({
  language,
  libWidth,
  dragHover,
  totalAssetsCount,
  filteredAssets,
  folders,
  hiddenSet,
  thumbs,
  assetBpm,
  searchQuery,
  mediaFilter,
  activeFolderId,
  showHiddenMedia,
  showCases,
  folderDraftMode,
  folderDraftName,
  draggingAssetRef,
  onSearchQueryChange,
  onMediaFilterChange,
  onActiveFolderChange,
  onToggleShowHidden,
  onFolderDraftModeChange,
  onFolderDraftNameChange,
  onCommitFolderDraft,
  onOpenCases,
  onLoadSamples,
  onOpenImport,
  onAppendAsset,
  onOpenMediaContextMenu,
  onOpenFolderContextMenu
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  return (
    <aside
      className="library-pane"
      data-swarm-zone="media"
      data-magic-anchor="library"
      style={{
        width: libWidth,
        outline: dragHover ? '2px solid var(--accent)' : 'none',
        outlineOffset: -2
      }}
    >
      <div className="pane-header">
        <span className="section-label">
          {tr.mediaHeader}{totalAssetsCount > 0 ? ` (${filteredAssets.length}/${totalAssetsCount})` : ''}
        </span>
        <div className="library-header-actions">
          <button
            type="button"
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

      <input
        className="search-box"
        placeholder={tr.searchPlaceholder}
        value={searchQuery}
        onChange={(e) => onSearchQueryChange(e.target.value)}
      />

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
              className={`media-filter-pill ${mediaFilter === k ? 'active' : ''}`}
              onClick={() => onMediaFilterChange(k)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="media-folder-bar">
        <button
          type="button"
          className={`media-folder-pill ${activeFolderId === null ? 'active' : ''}`}
          onClick={() => onActiveFolderChange(null)}
        >
          {tr.allItems}
        </button>
        {folders.map((f) => {
          const count = normalizeFolderAssetIds(f).length
          return (
            <button
              key={f.id}
              type="button"
              className={`media-folder-pill ${activeFolderId === f.id ? 'active' : ''}`}
              onClick={() => onActiveFolderChange(activeFolderId === f.id ? null : f.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                onOpenFolderContextMenu(f, e.clientX, e.clientY)
              }}
              title={`${f.name} (${count})`}
            >
              <span>{f.name}</span>
              <span className="mono" style={{ opacity: 0.65 }}>{count}</span>
            </button>
          )
        })}
        <button
          type="button"
          className="media-folder-pill"
          onClick={() => {
            onFolderDraftModeChange({ kind: 'create' })
            onFolderDraftNameChange('')
          }}
          title={tr.newFolder}
        >
          {tr.newFolder}
        </button>
        {hiddenSet.size > 0 && (
          <button
            type="button"
            className={`media-folder-pill hidden-toggle ${showHiddenMedia ? 'active' : ''}`}
            onClick={onToggleShowHidden}
            title={tr.hiddenItems}
          >
            {tr.hiddenItems} ({hiddenSet.size})
          </button>
        )}
      </div>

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

      <div className="media-grid" data-magic-anchor="library-list">
        {filteredAssets.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', color: 'var(--text-faint)', padding: '24px 8px', textAlign: 'center', lineHeight: 1.6 }}>
            {totalAssetsCount === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <div>{tr.dropMediaHint}</div>
                <div className="empty-cta-stack">
                  <button
                    type="button"
                    className="pill-btn prominent"
                    onClick={onOpenCases}
                    title={ex.casesModalSubtitle}
                  >
                    <SparkIcon />
                    <span>{tr.browseCasesCta}</span>
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={onLoadSamples}
                    title={tr.loadDemoMedia}
                  >
                    {tr.loadDemoMedia}
                  </button>
                </div>
              </div>
            ) : (
              tr.noMatchingMedia
            )}
          </div>
        ) : (
          filteredAssets.map((a) => {
            const durSec = Math.max(0, Math.floor(a.duration || 0))
            const durLabel = `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}`
            const isHidden = hiddenSet.has(a.id)
            const metaTitle =
              a.kind === 'image'
                ? `${a.name} (${a.width}×${a.height})`
                : `${a.name} (${durLabel}${a.width ? ` · ${a.width}×${a.height}` : ''})`
            return (
              <div
                key={a.id}
                data-magic-asset-id={a.id}
                draggable
                onDragStart={(e) => {
                  draggingAssetRef.current = a
                  e.dataTransfer.setData('application/x-openeditroom-asset', a.id)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onDragEnd={() => {
                  draggingAssetRef.current = null
                }}
                className={`media-card ${isHidden ? 'is-hidden' : ''}`}
                onDoubleClick={() => onAppendAsset(a)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onOpenMediaContextMenu(a, e.clientX, e.clientY)
                }}
                title={metaTitle}
              >
                <div
                  className="media-thumb"
                  style={
                    thumbs[a.id]
                      ? undefined
                      : {
                          background:
                            a.kind === 'audio'
                              ? 'linear-gradient(135deg,#244d35,#132319)'
                              : 'linear-gradient(135deg,#2b3a4a,#141920)'
                        }
                  }
                >
                  {thumbs[a.id] && <img className="media-thumb-img" src={thumbs[a.id]} alt={a.name} draggable={false} />}
                  {isHidden ? (
                    <span className="media-badge-tl mono">{ex.inspStateHidden}</span>
                  ) : assetBpm[a.id] ? (
                    <span className="media-badge-tl bpm mono">{assetBpm[a.id]} BPM</span>
                  ) : a.kind === 'image' ? (
                    <span className="media-badge-tl mono">IMG</span>
                  ) : a.kind === 'audio' ? (
                    <span className="media-badge-tl mono">AUD</span>
                  ) : null}
                  <button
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
                </div>
                <span className="media-name">{a.name}</span>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
})

MediaLibraryPane.displayName = 'MediaLibraryPane'
