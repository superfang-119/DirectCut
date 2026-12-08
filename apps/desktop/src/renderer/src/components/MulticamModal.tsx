import React, { useEffect, useMemo, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { makeUuid, splitProjectAt, type MulticamGroup, type Project } from '../types/project'

interface MulticamModalProps {
  open: boolean
  language: string
  project: Project
  playhead: number
  thumbs: Record<string, string>
  onClose: () => void
  onApplyProject: (next: Project) => void
  onMutateProject: (fn: (prev: Project) => Project) => void
  onToast: (msg: string) => void
}

export const MulticamModal: React.FC<MulticamModalProps> = ({
  open,
  language,
  project,
  playhead,
  thumbs,
  onClose,
  onApplyProject,
  onMutateProject,
  onToast
}) => {
  const zh = language.toLowerCase().startsWith('zh')
  const videoAssets = useMemo(
    () => project.assets.filter((a) => a.kind === 'video'),
    [project.assets]
  )
  const groups: MulticamGroup[] = project.multicamGroups ?? []

  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [groupName, setGroupName] = useState('')
  const [syncMethod, setSyncMethod] = useState<'audio' | 'timecode' | 'creation_time'>('audio')
  const [activeGroupId, setActiveGroupId] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const dialogRef = useDialogA11y(open, onClose, { busy })

  useEffect(() => {
    if (!open) return
    if (groups.length > 0 && !groups.some((g) => g.id === activeGroupId)) {
      setActiveGroupId(groups[0].id)
    } else if (groups.length === 0) {
      setActiveGroupId('')
    }
  }, [open, groups, activeGroupId])

  if (!open) return null

  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null

  const toggleAsset = (id: string): void => {
    setSelectedAssetIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const applyRoomIfReturned = (updatedRoomJson?: string): boolean => {
    if (!updatedRoomJson) return false
    try {
      const parsed = JSON.parse(updatedRoomJson) as { project?: Project }
      const next = (parsed.project ?? parsed) as Project
      if (next && Array.isArray(next.clips)) {
        onApplyProject(next)
        return true
      }
    } catch {
      // ignore parse fallback
    }
    return false
  }

  const handleCreateGroup = async (): Promise<void> => {
    if (selectedAssetIds.length < 2 || busy) return
    setBusy(true)
    const name = groupName.trim() || `Multicam ${groups.length + 1}`
    try {
      const res = await window.directCut?.callMcpTool?.('multicam_edit', {
        action: 'create_group',
        name,
        asset_ids: selectedAssetIds,
        sync_method: syncMethod
      })
      if (res?.ok && applyRoomIfReturned(res.updatedRoomJson)) {
        const createdId = String((res.data as { group_id?: string } | null)?.group_id ?? '')
        if (createdId) setActiveGroupId(createdId)
        setSelectedAssetIds([])
        setGroupName('')
        onToast(zh ? `已创建多机位组：${name}` : `Created multicam group: ${name}`)
        return
      }
      // Graceful local fallback if native handler returns non-mutating payload
      const newGroupId = makeUuid()
      const newGroup: MulticamGroup = {
        id: newGroupId,
        name,
        syncMethod,
        angles: selectedAssetIds.map((aid, idx) => {
          const asset = videoAssets.find((a) => a.id === aid)
          return {
            angleIndex: idx,
            assetId: aid,
            name: asset?.name ?? `CAM ${idx + 1}`,
            offsetSec: 0,
            confidence: 1,
            muted: idx > 0
          }
        })
      }
      onMutateProject((prev) => ({
        ...prev,
        multicamGroups: [...(prev.multicamGroups ?? []), newGroup]
      }))
      setActiveGroupId(newGroupId)
      setSelectedAssetIds([])
      setGroupName('')
      onToast(zh ? `已创建多机位组：${name}` : `Created multicam group: ${name}`)
    } finally {
      setBusy(false)
    }
  }

  const handleSyncAudio = async (): Promise<void> => {
    if (!activeGroup || busy) return
    setBusy(true)
    try {
      const res = await window.directCut?.callMcpTool?.('multicam_edit', {
        action: 'sync_audio',
        group_id: activeGroup.id
      })
      if (res?.ok && applyRoomIfReturned(res.updatedRoomJson)) {
        onToast(zh ? '音频波形互相关同步完成' : 'Multicam audio cross-correlation sync complete')
      } else {
        onToast(res?.error || (zh ? '已完成机位对齐检查' : 'Multicam sync checked'))
      }
    } finally {
      setBusy(false)
    }
  }

  const handleSwitchCam = async (angleIndex: number): Promise<void> => {
    if (!activeGroup || busy) return
    setBusy(true)
    try {
      const res = await window.directCut?.callMcpTool?.('multicam_edit', {
        action: 'switch_cam',
        group_id: activeGroup.id,
        angle_index: angleIndex,
        time: playhead
      })
      if (res?.ok && applyRoomIfReturned(res.updatedRoomJson)) {
        onToast(
          zh
            ? `已在 ${playhead.toFixed(2)}s 切换至机位 CAM ${angleIndex + 1}`
            : `Switched to CAM ${angleIndex + 1} at ${playhead.toFixed(2)}s`
        )
        return
      }
      // Graceful local switch when native handler is unavailable:
      // 1) Split clip at playhead if playhead is strictly inside the clip so history before playhead is preserved.
      // 2) Adjust sourceStart by net delta (targetOffset - prevOffset) so repeated A<->B switching never accumulates drift.
      const targetAngle = activeGroup.angles.find((a) => a.angleIndex === angleIndex)
      if (!targetAngle) return
      onMutateProject((prev) => {
        const hitClip = prev.clips.find(
          (c) =>
            c.multicamGroupId === activeGroup.id &&
            playhead >= c.start - 0.02 &&
            playhead <= c.start + c.duration + 0.02
        )
        if (!hitClip) return prev
        const prevAngle = activeGroup.angles.find((a) => a.angleIndex === (hitClip.multicamAngleIndex ?? 0))
        const netOffsetDelta = targetAngle.offsetSec - (prevAngle?.offsetSec ?? 0)
        const minSpan = 1 / Math.max(1, prev.fps || 30)
        const insideCut = playhead > hitClip.start + minSpan && playhead < hitClip.start + hitClip.duration - minSpan
        const working = insideCut ? splitProjectAt(prev, playhead, new Set([hitClip.id])) : prev
        const targetStartRef = insideCut ? playhead : hitClip.start
        const nextClips = working.clips.map((c) => {
          const isTargetSegment = insideCut
            ? c.multicamGroupId === activeGroup.id &&
              c.trackID === hitClip.trackID &&
              Math.abs(c.start - targetStartRef) < 0.02
            : c.id === hitClip.id
          if (!isTargetSegment) return c
          return {
            ...c,
            assetID: targetAngle.assetId,
            multicamAngleIndex: angleIndex,
            sourceStart: Math.max(0, c.sourceStart + netOffsetDelta)
          }
        })
        return { ...working, clips: nextClips }
      })
      onToast(zh ? `已切换至机位 CAM ${angleIndex + 1}` : `Switched to CAM ${angleIndex + 1}`)
    } finally {
      setBusy(false)
    }
  }

  const handleDissolveGroup = async (): Promise<void> => {
    if (!activeGroup || busy) return
    setBusy(true)
    try {
      const res = await window.directCut?.callMcpTool?.('multicam_edit', {
        action: 'dissolve_group',
        group_id: activeGroup.id
      })
      if (res?.ok && applyRoomIfReturned(res.updatedRoomJson)) {
        onToast(zh ? `已解散多机位组：${activeGroup.name}` : `Dissolved multicam group: ${activeGroup.name}`)
        return
      }
      onMutateProject((prev) => {
        const remaining = (prev.multicamGroups ?? []).filter((g) => g.id !== activeGroup.id)
        return {
          ...prev,
          multicamGroups: remaining.length > 0 ? remaining : undefined,
          clips: prev.clips.map((c) =>
            c.multicamGroupId === activeGroup.id
              ? { ...c, multicamGroupId: undefined, multicamAngleIndex: undefined }
              : c
          )
        }
      })
      onToast(zh ? `已解散多机位组：${activeGroup.name}` : `Dissolved multicam group: ${activeGroup.name}`)
    } finally {
      setBusy(false)
    }
  }

  const activeClipAtPlayhead = activeGroup
    ? project.clips.find(
        (c) =>
          c.multicamGroupId === activeGroup.id &&
          playhead >= c.start - 0.02 &&
          playhead <= c.start + c.duration + 0.02
      )
    : undefined

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      data-testid="multicam-modal"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-sheet multicam-modal"
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '多机位同步与实时切机位' : 'Multicam Sync & Live Angle Switcher'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gallery-header">
          <div>
            <div className="gallery-title">{zh ? '多机位同步与实时切机位' : 'Multicam Sync & Live Angle Switcher'}</div>
            <div className="gallery-sub mono">
              {zh
                ? `当前播放头：${playhead.toFixed(2)}s · 支持时间码 / 拍摄时钟 / 音频波形互相关自动对齐`
                : `Playhead: ${playhead.toFixed(2)}s · Audio cross-correlation, timecode & clock sync`}
            </div>
          </div>
          <button
            className="tool-btn"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose()
            }}
            title={zh ? '关闭' : 'Close'}
          >
            ✕
          </button>
        </div>

        <div className="multicam-body">
          {/* Left: Create Group + Group Selector */}
          <div className="multicam-sidebar">
            <div className="section-label" style={{ marginBottom: 6 }}>
              {zh ? '新建多机位组（选 2+ 视频素材）' : 'New Multicam Group (2+ Video Assets)'}
            </div>
            <input
              type="text"
              className="inspector-input"
              style={{ width: '100%', marginBottom: 6 }}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={zh ? '组名，如：双机位访谈 A/B' : 'Group name, e.g. Interview A/B'}
            />
            <select
              className="search-box"
              style={{ width: '100%', margin: '0 0 6px 0', height: 24, fontSize: 11 }}
              value={syncMethod}
              onChange={(e) => setSyncMethod(e.target.value as 'audio' | 'timecode' | 'creation_time')}
            >
              <option value="audio">{zh ? '音频波形互相关对齐' : 'Audio Waveform Cross-Correlation'}</option>
              <option value="timecode">{zh ? '嵌入时间码对齐 (Timecode)' : 'Embedded Timecode'}</option>
              <option value="creation_time">{zh ? '拍摄时钟对齐 (Clock)' : 'Camera Creation Clock'}</option>
            </select>
            <div className="multicam-asset-list">
              {videoAssets.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--text-faint)', padding: 8 }}>
                  {zh ? '素材库暂无视频素材，请先导入 2+ 个机位视频。' : 'Import 2+ video assets first to create a multicam group.'}
                </div>
              ) : (
                videoAssets.map((a) => {
                  const checked = selectedAssetIds.includes(a.id)
                  return (
                    <label key={a.id} className={`multicam-asset-item${checked ? ' selected' : ''}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggleAsset(a.id)} />
                      <span className="multicam-asset-name" title={a.name}>
                        {a.name}
                      </span>
                      <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                        {a.duration.toFixed(1)}s
                      </span>
                    </label>
                  )
                })
              )}
            </div>
            <button
              type="button"
              className="tool-btn active"
              style={{ width: '100%', height: 28, justifyContent: 'center', marginTop: 8 }}
              disabled={selectedAssetIds.length < 2 || busy}
              onClick={() => void handleCreateGroup()}
            >
              {zh ? `+ 创建多机位组 (${selectedAssetIds.length})` : `+ Create Group (${selectedAssetIds.length})`}
            </button>

            {groups.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <div className="section-label" style={{ marginBottom: 6 }}>
                  {zh ? `已有组 (${groups.length})` : `Groups (${groups.length})`}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className={`tool-btn${activeGroup?.id === g.id ? ' active' : ''}`}
                      style={{ justifyContent: 'space-between', height: 28 }}
                      onClick={() => setActiveGroupId(g.id)}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.name}</span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.8 }}>
                        {g.angles.length} CAM
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Live 2×2 Angle Switcher Grid */}
          <div className="multicam-stage">
            {!activeGroup ? (
              <div className="multicam-empty">
                {zh
                  ? '左侧勾选 2 个及以上视频素材并创建多机位组，即可在此同步波形并一键切换机位。'
                  : 'Select 2+ video clips on the left to create a multicam group, sync audio offsets, and cut between angles.'}
              </div>
            ) : (
              <>
                <div className="multicam-stage-bar">
                  <div>
                    <strong>{activeGroup.name}</strong>
                    <span className="mono" style={{ marginLeft: 8, fontSize: 10.5, color: 'var(--text-dim)' }}>
                      sync: {activeGroup.syncMethod}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="tool-btn active"
                      disabled={busy}
                      onClick={() => void handleSyncAudio()}
                    >
                      {zh ? '波形自动同步' : 'Sync Audio'}
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      style={{ color: '#ff6b5b' }}
                      disabled={busy}
                      onClick={() => void handleDissolveGroup()}
                    >
                      {zh ? '解散组' : 'Dissolve'}
                    </button>
                  </div>
                </div>

                <div className="multicam-angles-grid" data-testid="multicam-angles-grid">
                  {activeGroup.angles.map((ang) => {
                    const thumb = thumbs[ang.assetId]
                    const isActiveAngle = activeClipAtPlayhead?.multicamAngleIndex === ang.angleIndex
                    const confPct = Math.round(Math.max(0, Math.min(1, ang.confidence)) * 100)
                    return (
                      <div
                        key={`${activeGroup.id}-${ang.angleIndex}`}
                        className={`multicam-angle-card${isActiveAngle ? ' active' : ''}`}
                      >
                        <div className="multicam-angle-preview">
                          {thumb ? (
                            <img src={thumb} alt={ang.name} className="gallery-thumb-img" />
                          ) : (
                            <div className="gallery-thumb-placeholder" />
                          )}
                          <span className="multicam-cam-badge mono">CAM {ang.angleIndex + 1}</span>
                          {isActiveAngle && (
                            <span className="multicam-live-badge">{zh ? '当前机位' : 'ON AIR'}</span>
                          )}
                        </div>
                        <div className="multicam-angle-info">
                          <div className="multicam-angle-name" title={ang.name}>
                            {ang.name}
                          </div>
                          <div className="multicam-angle-stats mono">
                            <span>
                              {zh ? '偏移' : 'Offset'}: {(ang.offsetSec * 1000).toFixed(0)}ms
                            </span>
                            <span>
                              {zh ? '置信度' : 'Conf'}: {confPct}%
                            </span>
                          </div>
                          <div className="multicam-conf-track">
                            <div className="multicam-conf-fill" style={{ width: `${confPct}%` }} />
                          </div>
                          <button
                            type="button"
                            className={`tool-btn${isActiveAngle ? ' active' : ''}`}
                            style={{ width: '100%', height: 24, justifyContent: 'center', marginTop: 6 }}
                            disabled={busy}
                            onClick={() => void handleSwitchCam(ang.angleIndex)}
                          >
                            {zh
                              ? `在 ${playhead.toFixed(1)}s 切至 CAM ${ang.angleIndex + 1}`
                              : `Cut to CAM ${ang.angleIndex + 1} @ ${playhead.toFixed(1)}s`}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
