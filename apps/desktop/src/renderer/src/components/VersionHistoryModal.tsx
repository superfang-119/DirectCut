import React, { useCallback, useEffect, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AppLanguage } from '../i18n'
import type { Project } from '../types/project'

interface VersionItem {
  id: string
  name: string
  kind: 'manual' | 'auto'
  createdAt: string
  sha256: string
  bytes: number
  clipCount?: number
  duration?: number
}

interface VersionHistoryModalProps {
  open: boolean
  language: AppLanguage
  project: Project
  projectPath: string
  projectTitle: string
  onRestoreRoomJson: (roomJson: string, label: string) => void
  onToast: (msg: string, ms?: number) => void
  onClose: () => void
}

function formatTime(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  return new Date(ts).toLocaleString()
}

function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(2)} MB`
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  language,
  project,
  projectPath,
  projectTitle,
  onRestoreRoomJson,
  onToast,
  onClose
}) => {
  const zh = language === 'zh-CN'
  const dialogRef = useDialogA11y(open, onClose)

  const [versions, setVersions] = useState<VersionItem[]>([])
  const [projectKey, setProjectKey] = useState('')
  const [snapshotName, setSnapshotName] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const refreshList = useCallback(async () => {
    if (!window.directCut?.versionsAction) return
    setBusy(true)
    setErrorMsg('')
    try {
      const res = await window.directCut.versionsAction({
        action: 'list',
        projectPath: projectPath || undefined,
        projectTitle: projectTitle || 'Untitled.room'
      })
      if (res.ok) {
        setProjectKey(res.project_key || '')
        setVersions(Array.isArray(res.versions) ? res.versions : [])
      } else {
        setErrorMsg(res.error || (zh ? '读取快照列表失败' : 'Failed to load versions'))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [projectPath, projectTitle, zh])

  useEffect(() => {
    if (open) void refreshList()
  }, [open, refreshList])

  const handleSaveManual = async (): Promise<void> => {
    if (!window.directCut?.versionsAction) return
    setBusy(true)
    setErrorMsg('')
    try {
      const roomJson = JSON.stringify({ version: 1, project }, null, 2) + '\n'
      const res = await window.directCut.versionsAction({
        action: 'save',
        projectPath: projectPath || undefined,
        projectTitle: projectTitle || 'Untitled.room',
        roomJson,
        name: snapshotName.trim() || undefined,
        kind: 'manual'
      })
      if (res.ok) {
        setSnapshotName('')
        onToast(
          res.deduplicated
            ? zh
              ? '工程内容与最新快照一致，已自动去重'
              : 'No changes since latest snapshot (deduplicated)'
            : zh
              ? `已保存命名快照：${res.snapshot?.name || ''}`
              : `Saved snapshot: ${res.snapshot?.name || ''}`,
          2200
        )
        await refreshList()
      } else {
        setErrorMsg(res.error || (zh ? '保存快照失败' : 'Failed to save snapshot'))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (item: VersionItem): Promise<void> => {
    if (!window.directCut?.versionsAction) return
    setBusy(true)
    setErrorMsg('')
    try {
      const currentRoomJson = JSON.stringify({ version: 1, project }, null, 2) + '\n'
      const res = await window.directCut.versionsAction({
        action: 'restore',
        projectPath: projectPath || undefined,
        projectTitle: projectTitle || 'Untitled.room',
        roomJson: currentRoomJson,
        versionId: item.id
      })
      if (res.ok && res.updatedRoomJson) {
        onRestoreRoomJson(
          res.updatedRoomJson,
          zh ? `已恢复快照「${item.name}」（还原前状态已自动备份）` : `Restored "${item.name}" (pre-restore backup saved)`
        )
        onClose()
      } else {
        setErrorMsg(res.error || (zh ? '恢复快照失败' : 'Failed to restore snapshot'))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (item: VersionItem): Promise<void> => {
    if (!window.directCut?.versionsAction) return
    setBusy(true)
    setErrorMsg('')
    try {
      const res = await window.directCut.versionsAction({
        action: 'delete',
        projectPath: projectPath || undefined,
        projectTitle: projectTitle || 'Untitled.room',
        versionId: item.id
      })
      if (res.ok) {
        await refreshList()
      } else {
        setErrorMsg(res.error || (zh ? '删除快照失败' : 'Failed to delete snapshot'))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  const manualCount = versions.filter((v) => v.kind === 'manual').length
  const autoCount = versions.filter((v) => v.kind === 'auto').length

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '工程版本快照与自动里程碑' : 'Project Version History'}
        data-testid="versions-modal"
        data-shortcut-surface="modal"
        className="modal-sheet versions-modal"
      >
        <div className="modal-header-row">
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {zh ? '版本快照与自动里程碑' : 'Version History & Milestones'}
            </div>
            <div className="settings-hint mono" style={{ marginTop: 2 }}>
              {zh
                ? `手动 ${manualCount}（永不淘汰）· 自动 ${autoCount}/30（30s 空闲 / 5m 保底 · SHA-256 去重）`
                : `Manual ${manualCount} (pinned) · Auto ${autoCount}/30 (30s idle / 5m ceiling · SHA-256 dedup)`}
              {projectKey ? ` · ${projectKey}` : ''}
            </div>
          </div>
          <button type="button" className="tool-btn" onClick={onClose} disabled={busy}>
            ✕
          </button>
        </div>

        <div className="versions-save-row">
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1 }}
            value={snapshotName}
            onChange={(e) => setSnapshotName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy) void handleSaveManual()
            }}
            placeholder={zh ? '输入命名快照备注（如：粗剪定稿 / 调色前备份）…' : 'Name this snapshot (e.g. Rough cut locked)…'}
          />
          <button type="button" className="pill-btn prominent" disabled={busy} onClick={() => void handleSaveManual()}>
            {zh ? '+ 保存快照' : '+ Save Snapshot'}
          </button>
        </div>

        {errorMsg && <div className="transcript-status-bar mono error">{errorMsg}</div>}

        <div className="versions-list">
          {versions.length === 0 ? (
            <div className="transcript-empty-state">
              <div style={{ fontSize: 13 }}>
                {zh ? '当前工程还没有版本快照' : 'No snapshots recorded for this project yet'}
              </div>
              <div className="settings-hint">
                {zh
                  ? '点击上方「+ 保存快照」立即存档，或持续剪辑 30 秒后系统将自动创建去重里程碑。'
                  : 'Save a named snapshot above or edit for 30 seconds to trigger an automatic milestone.'}
              </div>
            </div>
          ) : (
            versions.map((v) => (
              <div key={v.id} className="version-row">
                <div className="version-row-main">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`version-kind-badge mono ${v.kind}`}>
                      {v.kind === 'manual' ? (zh ? '手动' : 'MANUAL') : zh ? '自动' : 'AUTO'}
                    </span>
                    <span className="version-row-name">{v.name}</span>
                  </div>
                  <div className="version-row-meta mono">
                    <span>{formatTime(v.createdAt)}</span>
                    {typeof v.clipCount === 'number' && <span>{v.clipCount} clips</span>}
                    {typeof v.duration === 'number' && <span>{v.duration.toFixed(1)}s</span>}
                    <span>{formatBytes(v.bytes)}</span>
                    <span>#{v.sha256.slice(0, 8)}</span>
                  </div>
                </div>
                <div className="version-row-actions">
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={busy}
                    onClick={() => void handleRestore(v)}
                  >
                    {zh ? '恢复' : 'Restore'}
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    disabled={busy}
                    onClick={() => void handleDelete(v)}
                    title={zh ? '删除此快照' : 'Delete snapshot'}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
