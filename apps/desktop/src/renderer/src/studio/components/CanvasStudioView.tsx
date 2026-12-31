// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Connection, Viewport } from '@xyflow/react'
import {
  buildMediaUrl,
  isVideoPath,
  type QualityTier,
  type RenderJob,
  type StudioAsset,
  type StudioCanvasEdge,
  type StudioCanvasGraph,
  type StudioCanvasNode,
  type StudioShot,
  type StudioStateSnapshot,
  type StudioSubtitleCue,
  type TelaHardwareStatus
} from '../studioTypes'
import { ASSET_DRAG_MIME } from '../dragConstants'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import { StudioIcon, type StudioIconName } from '../../components/Icons'
import { ShotInspectorHeader } from './inspector/ShotInspectorHeader'
import { ShotRenderFooter } from './inspector/ShotRenderFooter'
import { StageToolbar } from '../../shell/StageToolbar'
import {
  analyzeCanvasBranches,
  canCanvasNodesConnect,
  collectUpstreamMentions,
  computeDropGridPositions,
  computeQuickSpawnWorldPos,
  evaluateCanvasRunPlan,
  getQuickSpawnCatalog,
  inferBestPort,
  PORT_SEMANTIC_COLORS,
  resolveMediaCardLayout,
  type CanvasAlignMode,
  type CanvasInputMode,
  type CanvasRunReviewRow,
  type CanvasRunScope,
  type CanvasToolMode,
  type QuickSpawnItem
} from './canvas/canvasPortsAndLayout'
import type { DraftConnectionState } from './canvas/SemanticEdgesLayer'
import { calculateCanvasFitViewport } from './canvas/canvasViewportModel'
import type { CanvasAuditFinding, CanvasAuditReport } from './canvas/canvasAuditModel'
import { ReactFlowCanvas, type CanvasNodePositionUpdate, type DirectCutFlowEdge, type DirectCutFlowNodeChanges } from './canvas/ReactFlowCanvas'
import { CanvasRichNodeCard, type CanvasTimelineSummary } from './canvas/CanvasRichNodeCard'
import { QuickConnectMenu } from './canvas/QuickConnectMenu'
import {
  CanvasBottomBar,
  CanvasContextMenu,
  CanvasMediaLightbox,
  CanvasPagesBar,
  MultiSelectBar,
  type CanvasContextMenuItem,
  type CanvasPageTab
} from './canvas/CanvasFloatingBars'
import { CanvasConsistencyControl } from './canvas/CanvasConsistencyControl'
import { CanvasDocumentsControl } from './canvas/CanvasDocumentsControl'
import { NodeParamDock } from './canvas/NodeParamDock'
import { CanvasRunReviewModal, type CanvasRunReviewConfirmPayload } from './canvas/CanvasRunReviewModal'
import { CanvasRecoveryBar } from './canvas/CanvasRecoveryBar'
import { ScriptBreakdownModal } from './ScriptBreakdownModal'
import { PromptTextarea } from '../../components/PromptInput'
import { computeCanvasPasteOffset, createCanvasClipboard } from './canvas/canvasInteractionModel'
import {
  buildClipboardImageNodes,
  clipboardImageExtension,
  clipboardImageFileName,
  normalizeClipboardImagePath,
  sha256ClipboardDataUrl,
  type ClipboardImageAsset
} from './canvas/clipboardImageModel'
import '../styles/studio-workbenches-b.css'

interface CanvasStudioViewProps {
  graph: StudioCanvasGraph | null
  subtitles: StudioSubtitleCue[]
  assets?: StudioAsset[]
  shots?: StudioShot[]
  jobs?: RenderJob[]
  hwStatus?: TelaHardwareStatus | null
  busy: boolean
  onRefreshGraph: (autoLayout?: boolean, autoSync?: boolean) => Promise<StudioCanvasGraph | null | void>
  onMutateGraph: (ops: Record<string, unknown>, expectedRevision?: number, quiet?: boolean) => Promise<boolean>
  onPasteNodes: (ops: Record<string, unknown>, expectedRevision?: number) => Promise<string[]>
  onOpenShot: (shotId: string) => void
  onOpenMusicStudio?: () => void
  onSynthesizeAndLipSync: (shotId: string, text: string, speaker: string) => Promise<void>
  onAutoSubtitles: () => Promise<void>
  onExportSubtitledCut: () => Promise<void>
  onSaveTemplate?: () => Promise<void>
  onSyncShotPrompt?: (shotId: string, prompt: string, title?: string) => Promise<void>
  onPatchShot?: (shotId: string, patch: Record<string, unknown>) => Promise<void>
  onRenderShotDraft?: (shotId: string) => void
  onRefineShot?: (shotId: string, tier: QualityTier) => void
  onPushToTimeline?: (mode: 'all' | 'replace_outdated', shotIds?: string[]) => Promise<void>
  onFanoutStage3d?: () => Promise<void>
  onBranchAb?: (nodeIds: string[], videoEngine?: string) => Promise<void>
  onDuplicateNodes?: (nodeIds: string[]) => Promise<void>
  onAlignNodes?: (nodeIds: string[], mode: CanvasAlignMode) => Promise<void>
  onRunShotsBatch?: (shotIds: string[]) => Promise<void>
  onImportDroppedFile?: (filePath: string, kindHint?: string) => Promise<string | null>
  onSwitchActiveTake?: (shotId: string, takeId: string) => Promise<void>
  onExtractFrameToNextShot?: (
    node: StudioCanvasNode,
    dataUrl: string,
    timeSec: number,
    videoPath: string
  ) => Promise<void>
  topBanner?: React.ReactNode
  lang?: UILanguage
}

interface QuickAddKindSpec {
  kind: string
  icon: StudioIconName
  labelKey: StudioTranslationKey
  defaultTitleKey: StudioTranslationKey
  width: number
  height: number
}

const QUICK_ADD_KINDS: QuickAddKindSpec[] = [
  { kind: 'script', icon: 'edit', labelKey: 'canvasQuickAddScript', defaultTitleKey: 'canvasDefaultTitleScript', width: 296, height: 188 },
  { kind: 'character', icon: 'user', labelKey: 'canvasQuickAddCharacter', defaultTitleKey: 'canvasDefaultTitleCharacter', width: 252, height: 260 },
  { kind: 'scene', icon: 'landscape', labelKey: 'canvasQuickAddScene', defaultTitleKey: 'canvasDefaultTitleScene', width: 328, height: 224 },
  { kind: 'shot', icon: 'clapper', labelKey: 'canvasQuickAddShot', defaultTitleKey: 'canvasDefaultTitleShot', width: 328, height: 224 },
  { kind: 'voice', icon: 'mic', labelKey: 'canvasQuickAddVoice', defaultTitleKey: 'canvasDefaultTitleVoice', width: 264, height: 148 },
  { kind: 'subtitle', icon: 'message', labelKey: 'canvasQuickAddSubtitle', defaultTitleKey: 'canvasDefaultTitleSubtitle', width: 264, height: 148 },
  { kind: 'export', icon: 'rocket', labelKey: 'canvasQuickAddExport', defaultTitleKey: 'canvasDefaultTitleExport', width: 296, height: 188 }
]

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|avif|gif)$/i
const MODEL_3D_EXT_RE = /\.(glb|gltf)$/i
const AUDIO_EXT_RE = /\.(wav|mp3|flac|m4a|ogg|aac)$/i

function classifyMediaPath(filePath?: string): 'image' | 'video' | 'model3d' | 'other' {
  if (!filePath) return 'other'
  const clean = filePath.split('?')[0].split('#')[0]
  if (isVideoPath(clean)) return 'video'
  if (MODEL_3D_EXT_RE.test(clean)) return 'model3d'
  if (IMAGE_EXT_RE.test(clean)) return 'image'
  return 'other'
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

function readClipboardFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid clipboard file'))
    reader.onerror = () => reject(reader.error || new Error('Failed to read clipboard file'))
    reader.readAsDataURL(file)
  })
}

function readImageSize(source: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth || undefined, height: image.naturalHeight || undefined })
    image.onerror = () => resolve({})
    image.src = source
  })
}

const CanvasStudioViewContent: React.FC<CanvasStudioViewProps> = ({
  graph,
  subtitles,
  assets = [],
  shots = [],
  jobs = [],
  hwStatus,
  busy,
  onRefreshGraph,
  onMutateGraph,
  onPasteNodes,
  onOpenShot,
  onOpenMusicStudio,
  onSynthesizeAndLipSync,
  onAutoSubtitles,
  onExportSubtitledCut,
  onSaveTemplate,
  onSyncShotPrompt,
  onPatchShot,
  onRenderShotDraft,
  onRefineShot,
  onPushToTimeline,
  onFanoutStage3d,
  onBranchAb,
  onDuplicateNodes,
  onAlignNodes,
  onRunShotsBatch,
  onImportDroppedFile,
  onSwitchActiveTake,
  onExtractFrameToNextShot,
  topBanner,
  lang
}) => {
  const { lang: activeLang, isZh, t } = useStudioI18n(lang)
  const [nodes, setNodes] = useState<StudioCanvasNode[]>([])
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  const selectedEdgeId = selectedEdgeIds[0] || ''
  const setSelectedEdgeId = useCallback((id: string) => setSelectedEdgeIds(id ? [id] : []), [])
  const [pan, setPan] = useState({ x: 24, y: 24 })
  const [zoom, setZoom] = useState(0.92)
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select')
  const [inputMode, setInputMode] = useState<CanvasInputMode>(() => {
    try {
      const saved = window.localStorage.getItem('directcut.canvas.inputMode')
      if (saved === 'mouse' || saved === 'trackpad' || saved === 'auto') return saved
    } catch {
      // ignore storage errors
    }
    return 'auto'
  })
  const [activePageId, setActivePageId] = useState<string>('all')
  const [localPages, setLocalPages] = useState<CanvasPageTab[]>([])
  const [runReviewRows, setRunReviewRows] = useState<CanvasRunReviewRow[] | null>(null)
  const [scriptBreakdownOpen, setScriptBreakdownOpen] = useState(false)
  const [runReviewAudit, setRunReviewAudit] = useState<CanvasAuditReport | null>(null)
  const [runReviewAuditFailed, setRunReviewAuditFailed] = useState(false)
  const runReviewTargetIdsRef = useRef<Set<string> | undefined>(undefined)
  const runReviewShotsRef = useRef<StudioShot[]>([])
  const runReviewRequestRef = useRef(0)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [minimapVisible, setMinimapVisible] = useState(true)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [isDragFileOver, setIsDragFileOver] = useState(false)
  const [dropTargetNodeId, setDropTargetNodeId] = useState('')
  const [voText, setVoText] = useState('')
  const [voSpeaker, setVoSpeaker] = useState('')
  const [editLabel, setEditLabel] = useState('')
  const [editPrompt, setEditPrompt] = useState('')
  const [viewportSize, setViewportSize] = useState({ w: 960, h: 640 })
  const [clipboardCount, setClipboardCount] = useState(0)

  const [draftConnection, setDraftConnection] = useState<DraftConnectionState | null>(null)
  const [quickConnect, setQuickConnect] = useState<{
    screenX: number
    screenY: number
    anchorNodeId: string
    direction: 'downstream' | 'upstream'
  } | null>(null)
  const [contextMenu, setContextMenu] = useState<{
    screenX: number
    screenY: number
    worldX: number
    worldY: number
    nodeId?: string
  } | null>(null)
  const [lightbox, setLightbox] = useState<{
    title: string
    mediaPath: string
    mediaType: 'image' | 'video'
  } | null>(null)
  const [quickSpawn, setQuickSpawn] = useState<{
    screenX: number
    screenY: number
    worldX: number
    worldY: number
    query: string
  } | null>(null)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const graphRevisionRef = useRef(0)
  const graphManagedIdsRef = useRef<Set<string>>(new Set())
  const panLiveRef = useRef({ x: 24, y: 24 })
  const zoomLiveRef = useRef(0.92)
  const labelInputRef = useRef<HTMLInputElement | null>(null)
  const autoFitKeyRef = useRef('')
  const wireDragRef = useRef<{
    anchorNodeId: string
    direction: 'downstream' | 'upstream'
    startX: number
    startY: number
    startClientX: number
    startClientY: number
    moved: boolean
    hoverNodeId?: string
  } | null>(null)
  const canvasClipboardRef = useRef<{ nodeIds: string[]; nodes: StudioCanvasNode[] } | null>(null)
  const pointerClientRef = useRef<{ x: number; y: number } | null>(null)
  const clipboardPasteSequenceRef = useRef(0)
  const clipboardPasteBusyRef = useRef(false)
  const nodePasteShortcutTimerRef = useRef<number | null>(null)
  const nodeSizeRef = useRef(new Map<string, { width: number; height: number }>())
  const viewportAnimationRef = useRef<number | null>(null)

  useEffect(() => {
    panLiveRef.current = pan
  }, [pan])

  useEffect(() => {
    zoomLiveRef.current = zoom
  }, [zoom])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => {
      setViewportSize({ w: el.clientWidth || 960, h: el.clientHeight || 640 })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const nextRevision = graph?.revision || 0
    const nextNodes = graph?.nodes || []
    const nextManagedIds = new Set(nextNodes.map((node) => node.id).filter((id) => id !== 'node_export_master'))
    const isEmptyProjectGraph = nextNodes.length === 0 || nextNodes.every((node) => node.id === 'node_export_master')
    const overlapsCurrentProject = Array.from(nextManagedIds).some((id) => graphManagedIdsRef.current.has(id))
    if (isEmptyProjectGraph || (nextRevision < graphRevisionRef.current && !overlapsCurrentProject)) graphRevisionRef.current = 0
    if (nextRevision < graphRevisionRef.current) return
    graphRevisionRef.current = nextRevision
    graphManagedIdsRef.current = nextManagedIds
    const activeIds = nextManagedIds
    for (const id of nodeSizeRef.current.keys()) {
      if (!activeIds.has(id)) nodeSizeRef.current.delete(id)
    }
    setNodes(nextNodes)
  }, [graph])

  useEffect(() => {
    void onRefreshGraph(false)
  }, [onRefreshGraph])

  const edges: StudioCanvasEdge[] = useMemo(() => graph?.edges || [], [graph])
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets])
  const shotMap = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots])
  const selectedIdSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])

  const canvasPages = useMemo<CanvasPageTab[]>(() => {
    const byId = new Map<string, CanvasPageTab>()
    for (const lp of localPages) byId.set(lp.id, { ...lp, count: 0 })
    for (const n of nodes) {
      const pid = typeof n.data?.canvasPageId === 'string' ? n.data.canvasPageId.trim() : ''
      if (!pid || pid === 'all') continue
      const ptitle = typeof n.data?.canvasPageTitle === 'string' && n.data.canvasPageTitle.trim()
        ? n.data.canvasPageTitle.trim()
        : pid
      const cur = byId.get(pid)
      if (cur) cur.count = (cur.count || 0) + 1
      else byId.set(pid, { id: pid, title: ptitle, count: 1 })
    }
    return Array.from(byId.values())
  }, [localPages, nodes])

  const visibleNodes = useMemo(() => {
    if (activePageId === 'all') return nodes
    return nodes.filter((n) => n.data?.canvasPageId === activePageId)
  }, [activePageId, nodes])

  const visibleNodeIdSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes])

  const visibleEdges = useMemo(() => {
    if (activePageId === 'all') return edges
    return edges.filter((e) => visibleNodeIdSet.has(e.fromNodeId) && visibleNodeIdSet.has(e.toNodeId))
  }, [activePageId, edges, visibleNodeIdSet])

  const handleSetInputMode = useCallback((next: CanvasInputMode) => {
    setInputMode(next)
    try {
      window.localStorage.setItem('directcut.canvas.inputMode', next)
    } catch {
      // ignore storage errors
    }
  }, [])

  const handleCycleInputMode = useCallback(() => {
    const next: CanvasInputMode = inputMode === 'auto' ? 'mouse' : inputMode === 'mouse' ? 'trackpad' : 'auto'
    handleSetInputMode(next)
  }, [handleSetInputMode, inputMode])

  const handleUndo = useCallback(async () => {
    await onMutateGraph({ historyAction: 'undo' }, undefined, true)
  }, [onMutateGraph])

  const handleRedo = useCallback(async () => {
    await onMutateGraph({ historyAction: 'redo' }, undefined, true)
  }, [onMutateGraph])

  const handleAddCanvasPage = useCallback(() => {
    const nextIdx = canvasPages.length + 1
    const pageId = `page_${Date.now().toString(36)}`
    const title = t('canvasPagesDefaultName', { n: nextIdx })
    setLocalPages((prev) => [...prev, { id: pageId, title, count: 0 }])
    setActivePageId(pageId)
    if (selectedNodeIds.length > 0) {
      void onMutateGraph(
        { assignCanvasPage: { nodeIds: selectedNodeIds, pageId, pageTitle: title } },
        graph?.revision,
        true
      )
    }
  }, [canvasPages.length, graph?.revision, onMutateGraph, selectedNodeIds, t])

  const handleAssignNodesToPage = useCallback(
    async (nodeIds: string[], pageId: string, pageTitle?: string) => {
      if (nodeIds.length === 0) return
      await onMutateGraph(
        { assignCanvasPage: { nodeIds, pageId, ...(pageTitle ? { pageTitle } : {}) } },
        graph?.revision,
        true
      )
    },
    [graph?.revision, onMutateGraph]
  )

  const primarySelectedNode = useMemo(() => {
    if (selectedNodeIds.length === 1) return nodeMap.get(selectedNodeIds[0]) || null
    if (selectedNodeIds.length > 1) return nodeMap.get(selectedNodeIds[0]) || null
    return null
  }, [nodeMap, selectedNodeIds])

  const drawerNode = useMemo(
    () => primarySelectedNode || nodes.find((n) => n.kind === 'shot') || nodes[0] || null,
    [nodes, primarySelectedNode]
  )

  const runningShotIds = useMemo(() => {
    const s = new Set<string>()
    for (const j of jobs) {
      if (j.status === 'running' && j.shotId) s.add(j.shotId)
    }
    return s
  }, [jobs])

  const queuedShotIds = useMemo(() => {
    const s = new Set<string>()
    for (const j of jobs) {
      if (j.status === 'queued' && j.shotId) s.add(j.shotId)
    }
    return s
  }, [jobs])

  const timelineSummary = useMemo<CanvasTimelineSummary>(() => {
    let readyShots = 0
    let outdatedShots = 0
    let totalDurationSec = 0
    const staleShotIds = new Set<string>()
    for (const n of nodes) {
      if (n.kind === 'shot' && n.refId && Boolean(n.data?.stale)) staleShotIds.add(n.refId)
    }
    for (const sh of shots) {
      const hasTake = sh.takes && sh.takes.length > 0
      if (hasTake) {
        readyShots += 1
        const active = sh.takes.find((tk) => tk.id === sh.activeTakeId) || sh.takes[sh.takes.length - 1]
        totalDurationSec += active?.durationSec || sh.durationSec || (sh.frames || 56) / (sh.fps || 24)
        if (staleShotIds.has(sh.id)) outdatedShots += 1
      }
    }
    return { readyShots, outdatedShots, totalDurationSec }
  }, [nodes, shots])

  useEffect(() => {
    if (!drawerNode) return
    const isDefaultExportLabel =
      drawerNode.id === 'node_export_master' &&
      (!drawerNode.label || /ffmpeg|DirectCut\s*\.room/i.test(drawerNode.label))
    setEditLabel(isDefaultExportLabel ? t('uxcpCanvasExportMasterLabel') : drawerNode.label || '')
    const linked = drawerNode.refId ? shotMap.get(drawerNode.refId) : undefined
    const p =
      linked?.prompt ||
      (typeof drawerNode.data?.prompt === 'string' ? drawerNode.data.prompt : '') ||
      (typeof drawerNode.data?.text === 'string' ? drawerNode.data.text : '') ||
      (typeof drawerNode.data?.notes === 'string' ? drawerNode.data.notes : '')
    setEditPrompt(p)
    if (drawerNode.kind === 'shot') {
      setVoText(typeof drawerNode.data?.dialogue === 'string' ? drawerNode.data.dialogue : linked?.dialogue || '')
      setVoSpeaker(typeof drawerNode.data?.speaker === 'string' ? drawerNode.data.speaker : linked?.speaker || '')
    }
  }, [drawerNode, shotMap, activeLang])

  const resolveNodeThumbnail = useCallback(
    (node: StudioCanvasNode): { mediaPath: string; mediaType: 'image' | 'video' | 'model3d' | 'other' } => {
      if (node.refId) {
        const asset = assetMap.get(node.refId)
        if (asset?.filePath) {
          return { mediaPath: asset.filePath, mediaType: classifyMediaPath(asset.filePath) }
        }
        const shot = shotMap.get(node.refId)
        if (shot) {
          const activeTake = shot.takes.find((tk) => tk.id === shot.activeTakeId) || shot.takes[shot.takes.length - 1]
          if (activeTake?.outputPath) {
            return { mediaPath: activeTake.outputPath, mediaType: classifyMediaPath(activeTake.outputPath) }
          }
          if (shot.firstFrameAssetId) {
            const ff = assetMap.get(shot.firstFrameAssetId)
            if (ff?.filePath && classifyMediaPath(ff.filePath) === 'image') {
              return { mediaPath: ff.filePath, mediaType: 'image' }
            }
          }
          const refImg = shot.refs?.find((r) => {
            const a = assetMap.get(r.assetId)
            return a?.filePath && classifyMediaPath(a.filePath) === 'image'
          })
          if (refImg) {
            const a = assetMap.get(refImg.assetId)
            if (a?.filePath) return { mediaPath: a.filePath, mediaType: 'image' }
          }
        }
      }
      const dataPath =
        (typeof node.data?.takePath === 'string' && node.data.takePath) ||
        (typeof node.data?.filePath === 'string' && node.data.filePath) ||
        (typeof node.data?.imagePath === 'string' && node.data.imagePath) ||
        ''
      return { mediaPath: dataPath, mediaType: classifyMediaPath(dataPath) }
    },
    [assetMap, shotMap]
  )

  const cancelViewportAnimation = useCallback(() => {
    if (viewportAnimationRef.current !== null) {
      window.cancelAnimationFrame(viewportAnimationRef.current)
      viewportAnimationRef.current = null
    }
  }, [])

  const animateViewportTo = useCallback((target: Viewport, duration = 180) => {
    cancelViewportAnimation()
    if (duration <= 0) {
      panLiveRef.current = { x: target.x, y: target.y }
      zoomLiveRef.current = target.zoom
      setPan({ x: target.x, y: target.y })
      setZoom(target.zoom)
      return
    }
    const start = { x: panLiveRef.current.x, y: panLiveRef.current.y, zoom: zoomLiveRef.current }
    const startedAt = performance.now()
    const step = (now: number) => {
      const progress = Math.max(0, Math.min(1, (now - startedAt) / duration))
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = {
        x: start.x + (target.x - start.x) * eased,
        y: start.y + (target.y - start.y) * eased,
        zoom: start.zoom + (target.zoom - start.zoom) * eased
      }
      panLiveRef.current = { x: next.x, y: next.y }
      zoomLiveRef.current = next.zoom
      setPan({ x: next.x, y: next.y })
      setZoom(next.zoom)
      viewportAnimationRef.current = progress < 1 ? window.requestAnimationFrame(step) : null
    }
    viewportAnimationRef.current = window.requestAnimationFrame(step)
  }, [cancelViewportAnimation])

  useEffect(() => () => cancelViewportAnimation(), [cancelViewportAnimation])

  const handleFitView = useCallback(
    (maxZoom = 1.2, targetNodes?: StudioCanvasNode[]) => {
      const viewport = viewportRef.current
      const fittingNodes = targetNodes || nodes
      if (!viewport || fittingNodes.length === 0) {
        animateViewportTo(calculateCanvasFitViewport({
          nodes: [],
          viewportWidth: viewport?.clientWidth || 800,
          viewportHeight: viewport?.clientHeight || 560,
          reservedBottom: 0
        }), 0)
        return
      }
      const rendered = new Map(
        Array.from(viewport.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')).map((element) => [element.dataset.id || '', element])
      )
      viewport.dataset.fitNodeCount = String(fittingNodes.length)
      const measuredNodes = fittingNodes.map((node) => {
        const element = rendered.get(node.id)
        const measured = nodeSizeRef.current.get(node.id)
        return {
          id: node.id,
          x: node.x,
          y: node.y,
          width: element?.offsetWidth || measured?.width || node.width || 280,
          height: element?.offsetHeight || measured?.height || node.height || 180
        }
      })
      const dockHeight = selectedNodeIds.length === 1
        ? viewport.querySelector<HTMLElement>('.dc-canvas-param-dock')?.getBoundingClientRect().height || 0
        : 0
      const fitTarget = calculateCanvasFitViewport({
        nodes: measuredNodes,
        viewportWidth: viewport.clientWidth || 800,
        viewportHeight: viewport.clientHeight || 560,
        reservedBottom: dockHeight,
        maxZoom
      })
      viewport.dataset.fitZoom = String(fitTarget.zoom)
      animateViewportTo(fitTarget)
    },
    [animateViewportTo, nodes, selectedNodeIds.length]
  )

  const handleFitViewLatest = useCallback(async (maxZoom = 1.2, targetNodes?: StudioCanvasNode[]) => {
    const refreshed = await onRefreshGraph(false, false)
    const nextNodes = refreshed?.nodes || targetNodes || nodes
    if (refreshed) setNodes(nextNodes)
    window.requestAnimationFrame(() => handleFitView(maxZoom, targetNodes || nextNodes))
  }, [handleFitView, nodes, onRefreshGraph])

  const handleAutoLayout = useCallback(async () => {
    const refreshed = await onRefreshGraph(true)
    if (!refreshed) return
    const nextNodes = refreshed.nodes || []
    setNodes(nextNodes)
    window.requestAnimationFrame(() => handleFitView(1.2, nextNodes))
  }, [handleFitView, onRefreshGraph])

  const handleScriptBreakdownApplied = useCallback(async () => {
    const refreshed = await onRefreshGraph(false)
    if (!refreshed) return
    const nextNodes = refreshed.nodes || []
    setNodes(nextNodes)
    window.requestAnimationFrame(() => handleFitView(1.2, nextNodes))
  }, [handleFitView, onRefreshGraph])

  useEffect(() => {
    if (nodes.length === 0) {
      autoFitKeyRef.current = ''
      return
    }
    const ids = nodes.map((n) => n.id)
    const prevIds = autoFitKeyRef.current ? autoFitKeyRef.current.split('|') : []
    const overlap = prevIds.some((id) => ids.includes(id))
    autoFitKeyRef.current = ids.join('|')
    if (overlap) return
    const raf = window.requestAnimationFrame(() => handleFitView(0.95))
    return () => window.cancelAnimationFrame(raf)
  }, [nodes, handleFitView])

  const locateNode = useCallback(
    (nodeId: string) => {
      const target = nodeMap.get(nodeId)
      if (!target) return
      setSelectedNodeIds([target.id])
      setSelectedEdgeId('')
      const vw = viewportRef.current?.clientWidth || 800
      const vh = viewportRef.current?.clientHeight || 560
      const nextZoom = Math.max(0.75, Math.min(1.05, zoom))
      const cx = target.x + (target.width || 280) * 0.5
      const cy = target.y + (target.height || 180) * 0.5
      const dockHeight = viewportRef.current?.querySelector<HTMLElement>('.dc-canvas-param-dock')?.getBoundingClientRect().height || 0
      const availableHeight = Math.max(240, vh - dockHeight)
      animateViewportTo({
        x: Math.round(vw * 0.5 - cx * nextZoom),
        y: Math.round(availableHeight * 0.45 - cy * nextZoom),
        zoom: nextZoom
      }, 0)
    },
    [animateViewportTo, nodeMap, zoom]
  )

  const handleZoomAt = useCallback((nextZoomRaw: number, anchorClientX?: number, anchorClientY?: number) => {
    const vp = viewportRef.current
    cancelViewportAnimation()
    const curZoom = zoomLiveRef.current
    const nextZoom = Math.max(0.08, Math.min(3, Number(nextZoomRaw.toFixed(3))))
    if (Math.abs(nextZoom - curZoom) < 0.0001) return

    let ax = (vp?.clientWidth || 800) * 0.5
    let ay = (vp?.clientHeight || 560) * 0.5
    if (vp && anchorClientX !== undefined && anchorClientY !== undefined) {
      const rect = vp.getBoundingClientRect()
      ax = anchorClientX - rect.left
      ay = anchorClientY - rect.top
    }
    const worldX = (ax - panLiveRef.current.x) / curZoom
    const worldY = (ay - panLiveRef.current.y) / curZoom
    const nextPanX = Math.round(ax - worldX * nextZoom)
    const nextPanY = Math.round(ay - worldY * nextZoom)

    zoomLiveRef.current = nextZoom
    panLiveRef.current = { x: nextPanX, y: nextPanY }
    setZoom(nextZoom)
    setPan({ x: nextPanX, y: nextPanY })
  }, [cancelViewportAnimation])

  const handleFlowViewportChange = useCallback((viewport: Viewport) => {
    panLiveRef.current = { x: viewport.x, y: viewport.y }
    zoomLiveRef.current = viewport.zoom
    setPan((current) => current.x === viewport.x && current.y === viewport.y ? current : { x: viewport.x, y: viewport.y })
    setZoom((current) => current === viewport.zoom ? current : viewport.zoom)
  }, [])

  const handleFlowNodeChanges = useCallback((changes: DirectCutFlowNodeChanges) => {
    const positions = new Map<string, { x: number; y: number }>()
    const dimensions = new Map<string, { width: number; height: number }>()
    for (const change of changes) {
      if (change.type === 'position' && change.position) {
        positions.set(change.id, { x: change.position.x, y: change.position.y })
      }
      if (change.type === 'dimensions' && change.dimensions) {
        dimensions.set(change.id, { width: change.dimensions.width, height: change.dimensions.height })
      }
    }
    if (positions.size === 0 && dimensions.size === 0) return
    for (const [id, size] of dimensions) nodeSizeRef.current.set(id, size)
    setNodes((current) => current.map((node) => {
      const position = positions.get(node.id)
      const size = dimensions.get(node.id)
      const width = size?.width ?? node.width
      const height = size?.height ?? node.height
      if (!position && width === node.width && height === node.height) return node
      return {
        ...node,
        x: position?.x ?? node.x,
        y: position?.y ?? node.y,
        width,
        height
      }
    }))
  }, [])

  const handleFlowNodeDragStop = useCallback(async (updates: CanvasNodePositionUpdate[]) => {
    if (updates.length === 0) return
    const positions = new Map(updates.map((update) => [update.id, update]))
    setNodes((current) => current.map((node) => {
      const position = positions.get(node.id)
      return position ? { ...node, x: position.x, y: position.y } : node
    }))
    await onMutateGraph({
      updateNodes: updates.map((update) => ({ id: update.id, x: update.x, y: update.y }))
    }, graph?.revision, true)
  }, [graph?.revision, onMutateGraph])

  const handleFlowNodeDragStart = useCallback(() => {
    if (isTypingTarget(document.activeElement)) (document.activeElement as HTMLElement).blur()
    cancelViewportAnimation()
    setContextMenu(null)
    setQuickConnect(null)
    setQuickSpawn(null)
    setAddMenuOpen(false)
  }, [cancelViewportAnimation])

  const handleFlowSelectionChange = useCallback((nodeIds: string[], additive = false) => {
    setSelectedNodeIds(nodeIds)
    if (!additive) setSelectedEdgeIds([])
  }, [])

  const handleFlowEdgeSelectionChange = useCallback((edgeIds: string[], additive = false) => {
    setSelectedEdgeIds(edgeIds)
    if (!additive) setSelectedNodeIds([])
  }, [])

  const handleFlowEdgeSelect = useCallback((edgeId: string, additive = false) => {
    if (additive) {
      setSelectedEdgeIds((current) => current.includes(edgeId) ? current.filter((id) => id !== edgeId) : [...current, edgeId])
    } else {
      setSelectedEdgeIds([edgeId])
      setSelectedNodeIds([])
    }
  }, [])

  const handleFlowPaneClick = useCallback(() => {
    setAddMenuOpen(false)
    setQuickConnect(null)
    setQuickSpawn(null)
    setContextMenu(null)
    setSelectedNodeIds([])
    setSelectedEdgeId('')
  }, [])

  const handleDeleteNodes = useCallback(
    async (ids: string[]) => {
      const deletable = ids.filter((id) => id !== 'node_export_master')
      if (deletable.length === 0) return
      const ok = await onMutateGraph(
        { removeNodeIds: deletable, syncProjectEntities: true },
        graph?.revision
      )
      if (ok) {
        setSelectedNodeIds((prev) => prev.filter((id) => !deletable.includes(id)))
      }
    },
    [graph?.revision, onMutateGraph]
  )

  const handleDeleteEdge = useCallback(
    async (edgeId: string) => {
      if (!edgeId) return
      const ok = await onMutateGraph(
        { removeEdgeIds: [edgeId], syncProjectEntities: true },
        graph?.revision
      )
      if (ok && selectedEdgeId === edgeId) setSelectedEdgeId('')
    },
    [graph?.revision, onMutateGraph, selectedEdgeId]
  )

  const handleDeleteSelection = useCallback(async () => {
    const nodeIds = selectedNodeIds.filter((id) => id !== 'node_export_master')
    if (nodeIds.length === 0 && selectedEdgeIds.length === 0) return
    const ok = await onMutateGraph({
      ...(nodeIds.length > 0 ? { removeNodeIds: nodeIds } : {}),
      ...(selectedEdgeIds.length > 0 ? { removeEdgeIds: selectedEdgeIds } : {}),
      syncProjectEntities: true
    }, graph?.revision)
    if (ok) {
      setSelectedNodeIds([])
      setSelectedEdgeIds([])
    }
  }, [graph?.revision, onMutateGraph, selectedEdgeIds, selectedNodeIds])

  const handleReconnectEdge = useCallback((oldEdge: DirectCutFlowEdge, connection: Connection) => {
    const previous = oldEdge.data?.edge
    const source = nodeMap.get(connection.source)
    const target = nodeMap.get(connection.target)
    if (!previous || !source || !target || source.id === target.id) return
    if (previous.fromNodeId === source.id && previous.toNodeId === target.id) return
    if (!canCanvasNodesConnect(source.kind, target.kind)) return
    const targetShot = target.refId ? shotMap.get(target.refId) : undefined
    const edgeId = `edge_reconnect_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    void onMutateGraph({
      connectEdges: [{
        id: edgeId,
        fromNodeId: source.id,
        toNodeId: target.id,
        port: inferBestPort(source.kind, target.kind, targetShot?.mode)
      }],
      removeEdgeIds: [previous.id],
      syncProjectEntities: true
    }, graph?.revision).then((ok) => {
      if (ok) {
        setSelectedEdgeIds([edgeId])
        setSelectedNodeIds([])
      }
    })
  }, [graph?.revision, nodeMap, onMutateGraph, shotMap])

  const handleDuplicateIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      if (onDuplicateNodes) {
        await onDuplicateNodes(ids)
      } else {
        await onMutateGraph({ duplicateNodeIds: ids, branchAb: false }, graph?.revision)
      }
    },
    [graph?.revision, onDuplicateNodes, onMutateGraph]
  )

  const handleCopyNodes = useCallback((ids?: string[]) => {
    const snapshot = createCanvasClipboard(nodes, ids && ids.length > 0 ? ids : selectedNodeIds)
    if (snapshot.nodeIds.length === 0) return
    canvasClipboardRef.current = snapshot
    setClipboardCount(snapshot.nodeIds.length)
  }, [nodes, selectedNodeIds])

  const handlePasteClipboard = useCallback(async (anchor?: { worldX: number; worldY: number }) => {
    const clipboard = canvasClipboardRef.current
    const viewport = viewportRef.current
    if (!clipboard) return
    const sourceNodes = clipboard.nodes.filter((node) => nodeMap.has(node.id))
    if (sourceNodes.length === 0) return
    const pointer = pointerClientRef.current
    const rect = viewport?.getBoundingClientRect()
    const target = anchor
      ? { x: anchor.worldX, y: anchor.worldY }
      : pointer && rect
        ? {
            x: (pointer.x - rect.left - panLiveRef.current.x) / zoomLiveRef.current,
            y: (pointer.y - rect.top - panLiveRef.current.y) / zoomLiveRef.current
          }
        : {
            x: ((viewport?.clientWidth || 800) * 0.45 - panLiveRef.current.x) / zoomLiveRef.current,
            y: ((viewport?.clientHeight || 560) * 0.45 - panLiveRef.current.y) / zoomLiveRef.current
          }
    const createdIds = await onPasteNodes({
      duplicateNodeIds: sourceNodes.map((node) => node.id),
      duplicateOffset: computeCanvasPasteOffset(sourceNodes, target),
      duplicateInternalEdges: true
    }, graph?.revision)
    if (createdIds.length > 0) {
      setSelectedNodeIds(createdIds)
      setSelectedEdgeIds([])
    }
    setContextMenu(null)
    setQuickSpawn(null)
  }, [graph?.revision, nodeMap, onPasteNodes])

  const handleBranchIds = useCallback(
    async (ids: string[], videoEngine?: string) => {
      if (ids.length === 0) return
      if (onBranchAb && !videoEngine) {
        await onBranchAb(ids)
      } else if (videoEngine && onBranchAb) {
        await onBranchAb(ids, videoEngine)
      } else {
        await onMutateGraph(
          { duplicateNodeIds: ids, branchAb: true, ...(videoEngine ? { branchEngine: videoEngine } : {}) },
          graph?.revision,
          true
        )
      }
    },
    [graph?.revision, onBranchAb, onMutateGraph]
  )

  const handleRunWorkflow = useCallback(
    async (scopeOrIds?: CanvasRunScope | Set<string>) => {
      const requestId = ++runReviewRequestRef.current
      setRunReviewAudit(null)
      setRunReviewAuditFailed(false)
      let planNodes = nodes
      let planEdges = edges
      let planShots = shots
      try {
        const [graphResult, stateResult] = await Promise.all([
          window.directStudio.callTool<StudioCanvasGraph>('get_canvas_graph', { autoSync: false }),
          window.directStudio.callTool<StudioStateSnapshot>('get_studio_state', {})
        ])
        if (graphResult?.data && stateResult?.data?.project) {
          planNodes = graphResult.data.nodes || []
          planEdges = graphResult.data.edges || []
          planShots = stateResult.data.project.shots || []
        }
      } catch {
      }
      if (requestId !== runReviewRequestRef.current) return

      let targetIds: Set<string> | undefined
      if (scopeOrIds instanceof Set) {
        targetIds = scopeOrIds
      } else if (scopeOrIds === 'stale_only') {
        const staleSet = new Set<string>()
        for (const n of planNodes) {
          if (n.kind === 'shot' && Boolean(n.data?.stale)) staleSet.add(n.id)
        }
        targetIds = staleSet
      } else if (scopeOrIds === 'active_branch' || scopeOrIds === undefined) {
        const { mainShotNodeIds } = analyzeCanvasBranches(planNodes, planEdges)
        if (mainShotNodeIds.size > 0) targetIds = mainShotNodeIds
      }
      runReviewTargetIdsRef.current = targetIds
      runReviewShotsRef.current = planShots
      const rows = evaluateCanvasRunPlan(planNodes, planEdges, planShots, targetIds)
      setRunReviewRows(rows)
      try {
        const result = await window.directStudio.callTool<{ audit?: CanvasAuditReport }>('get_canvas_graph', {
          autoSync: false,
          includeAudit: true,
          ...(targetIds ? { auditNodeIds: Array.from(targetIds) } : {})
        })
        if (!result.ok || !result.data?.audit) throw new Error(result.error || 'Canvas audit unavailable')
        if (requestId === runReviewRequestRef.current) setRunReviewAudit(result.data.audit)
      } catch {
        if (requestId === runReviewRequestRef.current) setRunReviewAuditFailed(true)
      }
    },
    [edges, nodes, shots]
  )

  const handleFixRunReviewAudit = useCallback(async (finding: CanvasAuditFinding) => {
    if (finding.fix?.kind === 'disconnect_edge' && finding.edgeId) {
      await onMutateGraph({ disconnectEdgeIds: [finding.edgeId] }, graph?.revision)
    } else if (finding.fix?.kind === 'use_auto_engine' && finding.shotId) {
      await onPatchShot?.(finding.shotId, { videoEngine: 'auto' })
    } else {
      return
    }
    const targetIds = runReviewTargetIdsRef.current
    await handleRunWorkflow(targetIds ? new Set(targetIds) : undefined)
  }, [graph?.revision, handleRunWorkflow, onMutateGraph, onPatchShot])

  const handleConfirmRunReview = useCallback(
    async (payload: CanvasRunReviewConfirmPayload) => {
      ++runReviewRequestRef.current
      setRunReviewRows(null)
      setRunReviewAudit(null)
      for (const p of payload.patches) {
        await onPatchShot?.(p.shotId, p.patch)
      }
      if (payload.shotIdsToRun.length === 0) return
      if (onRunShotsBatch) {
        void onRunShotsBatch(payload.shotIdsToRun)
      } else if (onRenderShotDraft) {
        for (const sid of payload.shotIdsToRun) onRenderShotDraft(sid)
      }
    },
    [onPatchShot, onRenderShotDraft, onRunShotsBatch]
  )

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false)
        setQuickSpawn(null)
        setQuickConnect(null)
        setContextMenu(null)
        setDraftConnection(null)
        wireDragRef.current = null
        if (!lightbox) {
          setSelectedNodeIds([])
          setSelectedEdgeIds([])
        }
        return
      }
      if (isTypingTarget(e.target) || e.isComposing) return
      const lower = e.key.toLowerCase()
      const isMod = e.ctrlKey || e.metaKey
      if (isMod && lower === 'a') {
        e.preventDefault()
        setSelectedNodeIds(nodes.map((n) => n.id))
        return
      }
      if (isMod && lower === 'c' && selectedNodeIds.length > 0 && !window.getSelection()?.toString()) {
        e.preventDefault()
        handleCopyNodes()
        return
      }
      if (isMod && lower === 'v' && canvasClipboardRef.current) {
        if (nodePasteShortcutTimerRef.current !== null) window.clearTimeout(nodePasteShortcutTimerRef.current)
        nodePasteShortcutTimerRef.current = window.setTimeout(() => {
          nodePasteShortcutTimerRef.current = null
          void handlePasteClipboard()
        }, 120)
        return
      }
      if (isMod && lower === 'd') {
        e.preventDefault()
        if (selectedNodeIds.length > 0) void handleDuplicateIds(selectedNodeIds)
        return
      }
      if (isMod && e.key === '0') {
        e.preventDefault()
        void handleFitViewLatest()
        return
      }
      if (e.key === '0' && !e.altKey) {
        e.preventDefault()
        handleZoomAt(1)
        return
      }
      if (isMod && (e.key === '=' || e.key === '+' || e.key === '-')) {
        e.preventDefault()
        handleZoomAt(zoomLiveRef.current * (e.key === '-' ? 1 / 1.1 : 1.1))
        return
      }
      if (lower === 'v') {
        setToolMode('select')
        return
      }
      if (lower === 'h') {
        setToolMode('pan')
        return
      }
      if (lower === 'f') {
        const targetNodes = e.shiftKey && selectedNodeIds.length > 0
          ? nodes.filter((node) => selectedIdSet.has(node.id))
          : undefined
        handleFitView(1.2, targetNodes)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeIds.length > 0 || selectedEdgeIds.length > 0) void handleDeleteSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleCopyNodes,
    handleDeleteSelection,
    handleDuplicateIds,
    handlePasteClipboard,
    handleFitView,
    handleFitViewLatest,
    handleZoomAt,
    lightbox,
    nodes,
    selectedEdgeIds,
    selectedIdSet,
    selectedNodeIds
  ])

  useEffect(() => () => {
    if (nodePasteShortcutTimerRef.current !== null) window.clearTimeout(nodePasteShortcutTimerRef.current)
    nodePasteShortcutTimerRef.current = null
  }, [])

  const handleQuickAddNode = useCallback(
    async (
      kindSpec: QuickAddKindSpec,
      overridePos?: { worldX: number; worldY: number },
      customNode?: { refId?: string; label?: string; data?: Record<string, unknown> }
    ) => {
      setAddMenuOpen(false)
      setQuickSpawn(null)
      const vp = viewportRef.current
      const vw = vp?.clientWidth || 760
      const vh = vp?.clientHeight || 520
      const centerX = overridePos
        ? Math.round(overridePos.worldX)
        : Math.round((vw * 0.45 - pan.x) / zoom - kindSpec.width * 0.5 + (nodes.length % 4) * 28)
      const centerY = overridePos
        ? Math.round(overridePos.worldY)
        : Math.round((vh * 0.45 - pan.y) / zoom - kindSpec.height * 0.5 + (nodes.length % 4) * 24)
      const nodeId = `node_${kindSpec.kind}_${Date.now().toString(36)}`
      const ok = await onMutateGraph(
        {
          createLinkedEntities: true,
          addNodes: [
            {
              id: nodeId,
              kind: kindSpec.kind,
              refId: customNode?.refId || '',
              label: customNode?.label || `${t(kindSpec.defaultTitleKey)} #${nodes.length + 1}`,
              x: Math.max(20, centerX),
              y: Math.max(20, centerY),
              width: kindSpec.width,
              height: kindSpec.height,
              data: customNode?.data || {
                prompt:
                  kindSpec.kind === 'script'
                    ? t('canvasDefaultScriptPrompt')
                    : kindSpec.kind === 'shot'
                      ? 'Warm natural sunlight cinematic medium shot with crisp depth.'
                      : ''
              }
            }
          ]
        },
        graph?.revision
      )
      if (ok) {
        setSelectedNodeIds([nodeId])
      }
    },
    [graph?.revision, nodes.length, onMutateGraph, pan.x, pan.y, t, zoom]
  )

  const handleSaveNodeFields = useCallback(
    async (nodeId: string, label: string, prompt: string, quiet = true) => {
      const target = nodeMap.get(nodeId)
      if (!target) return
      const nextData = {
        ...(target.data || {}),
        prompt,
        text: prompt
      }
      await onMutateGraph(
        {
          updateNodes: [
            {
              id: nodeId,
              label: label.trim() || target.label,
              data: nextData
            }
          ]
        },
        graph?.revision,
        quiet
      )
      if (target.kind === 'shot' && target.refId && onSyncShotPrompt) {
        await onSyncShotPrompt(target.refId, prompt, label.trim() || undefined)
      }
    },
    [graph?.revision, nodeMap, onMutateGraph, onSyncShotPrompt]
  )

  const handleAutoBindAsset = useCallback(
    async (targetNode: StudioCanvasNode, assetId: string) => {
      const asset = assetMap.get(assetId)
      if (!asset) return
      const existingSrc = nodes.find((n) => n.refId === assetId)
      const srcId = existingSrc?.id || `node_${asset.kind}_${Date.now().toString(36)}`
      const port = inferBestPort(asset.kind, targetNode.kind)
      const alreadyConnected = existingSrc
        ? edges.some((e) => e.fromNodeId === existingSrc.id && e.toNodeId === targetNode.id)
        : false
      if (alreadyConnected) return

      const layout = resolveMediaCardLayout(asset.kind, undefined, asset.width, asset.height)
      const spawnPos = computeQuickSpawnWorldPos(nodes, targetNode, 'upstream', layout.width, layout.cardMinHeight)
      const ops: Record<string, unknown> = {
        connectEdges: [
          {
            id: `edge_${Date.now().toString(36)}`,
            fromNodeId: srcId,
            toNodeId: targetNode.id,
            port
          }
        ]
      }
      if (!existingSrc) {
        ops.addNodes = [
          {
            id: srcId,
            kind: asset.kind === 'audio' ? 'voice' : asset.kind === 'refmod' ? 'character' : asset.kind,
            refId: asset.id,
            label: asset.name,
            x: spawnPos.x,
            y: spawnPos.y,
            width: layout.width,
            height: layout.cardMinHeight,
            data: { filePath: asset.filePath, prompt: asset.prompt || '' }
          }
        ]
      }
      await onMutateGraph(ops, graph?.revision, true)
    },
    [assetMap, edges, graph?.revision, nodes, onMutateGraph]
  )

  const handleQuickConnectSelect = useCallback(
    async (item: QuickSpawnItem) => {
      if (!quickConnect) return
      const anchor = nodeMap.get(quickConnect.anchorNodeId)
      setQuickConnect(null)
      if (!anchor) return

      if (item.sendToTimeline) {
        const filter = anchor.kind === 'shot' && anchor.refId ? [anchor.refId] : undefined
        await onPushToTimeline?.('all', filter)
        return
      }

      const layout = resolveMediaCardLayout(item.targetKind, undefined)
      const pos = computeQuickSpawnWorldPos(
        nodes,
        anchor,
        quickConnect.direction,
        layout.width,
        layout.cardMinHeight
      )
      const newId = `node_${item.targetKind}_${Date.now().toString(36)}`
      const edgeFrom = quickConnect.direction === 'downstream' ? anchor.id : newId
      const edgeTo = quickConnect.direction === 'downstream' ? newId : anchor.id
      const label = t(item.labelKey as StudioTranslationKey) || item.labelEn
      const data: Record<string, unknown> = {}
      if (item.shotMode) data.mode = item.shotMode
      if (item.twoStageUpscaler) data.twoStageUpscaler = item.twoStageUpscaler
      if (item.targetKind === 'shot') {
        const anchorPrompt =
          (typeof anchor.data?.prompt === 'string' && anchor.data.prompt) ||
          (typeof anchor.data?.text === 'string' && anchor.data.text) ||
          ''
        if (anchorPrompt) data.prompt = anchorPrompt
      }

      await onMutateGraph(
        {
          createLinkedEntities: true,
          addNodes: [
            {
              id: newId,
              kind: item.targetKind,
              refId: '',
              label,
              x: pos.x,
              y: pos.y,
              width: layout.width,
              height: layout.cardMinHeight,
              data
            }
          ],
          connectEdges: [
            {
              id: `edge_${Date.now().toString(36)}`,
              fromNodeId: edgeFrom,
              toNodeId: edgeTo,
              port: item.port
            }
          ]
        },
        graph?.revision
      )
    },
    [graph?.revision, nodeMap, nodes, onMutateGraph, onPushToTimeline, quickConnect, t]
  )

  const handlePortDragStart = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, node: StudioCanvasNode, direction: 'downstream' | 'upstream') => {
      e.stopPropagation()
      e.preventDefault()
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Pointer capture is optional for synthetic or legacy input events.
      }
      const startX = direction === 'downstream' ? node.x + (node.width || 280) : node.x
      const startY = node.y + (node.height || 180) * 0.5
      wireDragRef.current = {
        anchorNodeId: node.id,
        direction,
        startX,
        startY,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false
      }
      setDraftConnection({
        fromNodeId: node.id,
        direction,
        startX,
        startY,
        endX: startX,
        endY: startY,
        port: inferBestPort(node.kind, 'shot')
      })
    },
    []
  )

  const handlePortMouseEnter = useCallback((nodeId: string, _direction: 'downstream' | 'upstream') => {
    const wd = wireDragRef.current
    if (!wd || wd.anchorNodeId === nodeId) return
    wd.hoverNodeId = nodeId
    const anchor = nodeMap.get(wd.anchorNodeId)
    const target = nodeMap.get(nodeId)
    if (!anchor || !target) return
    const ok =
      wd.direction === 'downstream'
        ? canCanvasNodesConnect(anchor.kind, target.kind)
        : canCanvasNodesConnect(target.kind, anchor.kind)
    setDraftConnection((prev) =>
      prev ? { ...prev, hoverTargetNodeId: nodeId, hoverCompatible: ok } : null
    )
  }, [nodeMap])

  const handlePortMouseLeave = useCallback((nodeId: string) => {
    const wd = wireDragRef.current
    if (!wd || wd.hoverNodeId !== nodeId) return
    wd.hoverNodeId = undefined
    setDraftConnection((prev) =>
      prev ? { ...prev, hoverTargetNodeId: undefined, hoverCompatible: undefined } : null
    )
  }, [])

  const handleViewportMouseMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    pointerClientRef.current = { x: e.clientX, y: e.clientY }
    const wd = wireDragRef.current
    if (!wd) return
    const vp = viewportRef.current
    if (!vp) return
    const rect = vp.getBoundingClientRect()
    const wx = (e.clientX - rect.left - panLiveRef.current.x) / zoomLiveRef.current
    const wy = (e.clientY - rect.top - panLiveRef.current.y) / zoomLiveRef.current
    if (Math.abs(e.clientX - wd.startClientX) > 4 || Math.abs(e.clientY - wd.startClientY) > 4) {
      wd.moved = true
    }
    setDraftConnection((prev) => (prev ? { ...prev, endX: wx, endY: wy } : null))
  }, [])

  const handleViewportMouseUp = useCallback(
    async (e: React.PointerEvent<HTMLDivElement>) => {
      const wd = wireDragRef.current
      if (wd) {
        wireDragRef.current = null
        const hitNodeId = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
        const hoverId = hitNodeId || wd.hoverNodeId
        const anchor = nodeMap.get(wd.anchorNodeId)
        setDraftConnection(null)
        if (anchor && hoverId && hoverId !== anchor.id) {
          const target = nodeMap.get(hoverId)
          if (target) {
            const fromNode = wd.direction === 'downstream' ? anchor : target
            const toNode = wd.direction === 'downstream' ? target : anchor
            if (canCanvasNodesConnect(fromNode.kind, toNode.kind)) {
              const targetShot = toNode.refId ? shotMap.get(toNode.refId) : undefined
              const port = inferBestPort(fromNode.kind, toNode.kind, targetShot?.mode)
              await onMutateGraph(
                {
                  connectEdges: [
                    {
                      id: `edge_${Date.now().toString(36)}`,
                      fromNodeId: fromNode.id,
                      toNodeId: toNode.id,
                      port
                    }
                  ]
                },
                graph?.revision
              )
              return
            }
          }
        }
        // Dropped on blank canvas OR clicked port: open QuickConnectMenu
        const vp = viewportRef.current
        if (vp && anchor) {
          const rect = vp.getBoundingClientRect()
          setQuickConnect({
            screenX: e.clientX - rect.left,
            screenY: e.clientY - rect.top,
            anchorNodeId: anchor.id,
            direction: wd.direction
          })
        }
        return
      }

    },
    [graph?.revision, nodeMap, onMutateGraph, shotMap]
  )

  const handleWheel = useCallback((e: WheelEvent) => {
    if (e.target instanceof Element && e.target.closest(
      'input, textarea, select, button, [contenteditable="true"], .dc-canvas-param-dock, .dc-canvas-bottom-bar, .react-flow__minimap'
    )) return
    cancelViewportAnimation()
    e.preventDefault()
    const isDiscreteWheel = e.deltaMode !== 0 || (Math.abs(e.deltaX) === 0 && Math.abs(e.deltaY) >= 80)
    const shouldZoom =
      inputMode === 'mouse'
        ? !e.shiftKey
        : inputMode === 'trackpad'
          ? e.ctrlKey || e.metaKey
          : e.ctrlKey || e.metaKey || isDiscreteWheel
    if (shouldZoom) {
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      handleZoomAt(zoomLiveRef.current * factor, e.clientX, e.clientY)
      return
    }
    const nextX = Math.round(panLiveRef.current.x - e.deltaX)
    const nextY = Math.round(panLiveRef.current.y - e.deltaY)
    const nextZoom = zoomLiveRef.current
    panLiveRef.current = { x: nextX, y: nextY }
    setPan({ x: nextX, y: nextY })
  }, [cancelViewportAnimation, handleZoomAt, inputMode])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    viewport.addEventListener('wheel', handleWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', handleWheel)
  }, [handleWheel])

  const handleNodeDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>, nodeId: string) => {
    e.stopPropagation()
    setSelectedNodeIds([nodeId])
    setDrawerOpen(true)
    window.requestAnimationFrame(() => {
      labelInputRef.current?.focus()
      labelInputRef.current?.select()
    })
  }, [])

  const handleNodeContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>, node: StudioCanvasNode) => {
    e.preventDefault()
    e.stopPropagation()
    const vp = viewportRef.current
    if (!vp) return
    const rect = vp.getBoundingClientRect()
    const sx = e.clientX - rect.left
    const sy = e.clientY - rect.top
    if (!selectedIdSet.has(node.id)) {
      setSelectedNodeIds([node.id])
    }
    setContextMenu({
      screenX: sx,
      screenY: sy,
      worldX: Math.round((sx - panLiveRef.current.x) / zoomLiveRef.current),
      worldY: Math.round((sy - panLiveRef.current.y) / zoomLiveRef.current),
      nodeId: node.id
    })
  }, [selectedIdSet])

  const handleViewportDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setIsDragFileOver(false)
      const prevTargetNodeId = dropTargetNodeId
      setDropTargetNodeId('')
      const vp = viewportRef.current
      if (!vp) return
      const rect = vp.getBoundingClientRect()
      const worldX = Math.max(24, Math.round((e.clientX - rect.left - panLiveRef.current.x) / zoomLiveRef.current - 120))
      const worldY = Math.max(24, Math.round((e.clientY - rect.top - panLiveRef.current.y) / zoomLiveRef.current - 80))

      // 1) Asset dragged from AssetBrowser
      const draggedAssetId = e.dataTransfer.getData(ASSET_DRAG_MIME)
      if (draggedAssetId) {
        const targetNode = prevTargetNodeId ? nodeMap.get(prevTargetNodeId) : undefined
        if (targetNode) {
          await handleAutoBindAsset(targetNode, draggedAssetId)
          return
        }
        const asset = assetMap.get(draggedAssetId)
        if (!asset) return
        const kind = asset.kind === 'audio' ? 'voice' : asset.kind === 'refmod' ? 'character' : asset.kind
        const layout = resolveMediaCardLayout(kind, undefined, asset.width, asset.height)
        await onMutateGraph(
          {
            addNodes: [
              {
                id: `node_${kind}_${Date.now().toString(36)}`,
                kind,
                refId: asset.id,
                label: asset.name,
                x: worldX,
                y: worldY,
                width: layout.width,
                height: layout.cardMinHeight,
                data: { filePath: asset.filePath, prompt: asset.prompt || '' }
              }
            ]
          },
          graph?.revision
        )
        return
      }

      // 2) OS local files dropped
      const files = Array.from(e.dataTransfer.files || [])
      if (files.length === 0 || !onImportDroppedFile) return
      const paths = files
        .map((f) => window.directCut?.getPathForFile?.(f) || (f as File & { path?: string }).path || '')
        .filter(Boolean)
      if (paths.length === 0) return

      const positions = computeDropGridPositions({ x: worldX, y: worldY }, paths.length)
      const targetNode = prevTargetNodeId ? nodeMap.get(prevTargetNodeId) : undefined
      const addNodes: Array<Record<string, unknown>> = []
      const connectEdges: Array<Record<string, unknown>> = []

      for (let i = 0; i < paths.length; i += 1) {
        const fp = paths[i]
        const lower = fp.toLowerCase()
        const kindHint = AUDIO_EXT_RE.test(lower) ? 'audio' : 'scene'
        const assetId = await onImportDroppedFile(fp, kindHint)
        if (!assetId) continue
        if (targetNode) {
          await handleAutoBindAsset(targetNode, assetId)
          continue
        }
        const nodeKind = kindHint === 'audio' ? 'voice' : 'scene'
        const baseName = fp.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'Media'
        const layout = resolveMediaCardLayout(nodeKind, undefined)
        const nid = `node_${nodeKind}_${Date.now().toString(36)}_${i}`
        addNodes.push({
          id: nid,
          kind: nodeKind,
          refId: assetId,
          label: baseName,
          x: positions[i].x,
          y: positions[i].y,
          width: layout.width,
          height: layout.cardMinHeight,
          data: { filePath: fp }
        })
      }

      if (addNodes.length > 0) {
        await onMutateGraph({ addNodes, ...(connectEdges.length > 0 ? { connectEdges } : {}) }, graph?.revision)
      }
    },
    [assetMap, dropTargetNodeId, graph?.revision, handleAutoBindAsset, nodeMap, onImportDroppedFile, onMutateGraph]
  )

  const importClipboardImages = useCallback(async (sources: Array<{ file?: File; dataUrl?: string }>) => {
    const viewport = viewportRef.current
    if (!viewport || !onImportDroppedFile || sources.length === 0) return false
    const assetsByPath = new Map(assets.map((asset) => [normalizeClipboardImagePath(asset.filePath), asset]))
    const importedByPath = new Map<string, string>()
    const importedImages: ClipboardImageAsset[] = []

    for (const source of sources) {
      try {
        const file = source.file
        let filePath = ''
        if (file) {
          try {
            filePath = window.directCut?.getPathForFile?.(file) || (file as File & { path?: string }).path || ''
          } catch {
            filePath = (file as File & { path?: string }).path || ''
          }
        }
        let dataUrl = source.dataUrl || ''
        if (!filePath) {
          dataUrl = dataUrl || (file ? await readClipboardFile(file) : '')
          if (!dataUrl) continue
          const extension = clipboardImageExtension(dataUrl.slice(5, dataUrl.indexOf(';')), file?.name || '')
          if (!extension) continue
          const hash = await sha256ClipboardDataUrl(dataUrl)
          const saved = await window.directStudio?.saveDataUrlImage?.(dataUrl, clipboardImageFileName(hash, extension))
          if (!saved?.ok || !saved.filePath) {
            console.error('Clipboard image save failed', saved?.error || 'Unknown save error')
            continue
          }
          filePath = saved.filePath
        }

        const pathKey = normalizeClipboardImagePath(filePath)
        const existing = assetsByPath.get(pathKey)
        let assetId = existing?.id || importedByPath.get(pathKey) || ''
        if (!assetId) {
          assetId = await onImportDroppedFile(filePath, 'scene') || ''
          if (assetId) importedByPath.set(pathKey, assetId)
        }
        if (!assetId) {
          console.error('Clipboard image asset import failed', filePath)
          continue
        }
        const size = await readImageSize(dataUrl || buildMediaUrl(filePath))
        importedImages.push({
          assetId,
          filePath,
          label: existing?.name || file?.name?.replace(/\.[^.]+$/, '') || filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'Image',
          naturalWidth: existing?.width || size.width,
          naturalHeight: existing?.height || size.height
        })
      } catch (error) {
        console.error('Clipboard image import failed', error)
        continue
      }
    }
    if (importedImages.length === 0) return false

    const rect = viewport.getBoundingClientRect()
    const pointer = pointerClientRef.current
    const pointerInside = pointer && pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom
    const clientX = pointerInside ? pointer.x : rect.left + rect.width * 0.5
    const clientY = pointerInside ? pointer.y : rect.top + rect.height * 0.45
    const origin = {
      x: (clientX - rect.left - panLiveRef.current.x) / zoomLiveRef.current - 160,
      y: (clientY - rect.top - panLiveRef.current.y) / zoomLiveRef.current - 112
    }
    clipboardPasteSequenceRef.current += 1
    const operationId = `${Date.now().toString(36)}_${clipboardPasteSequenceRef.current}`
    const addNodes = buildClipboardImageNodes(importedImages, origin, operationId)
    const ok = await onMutateGraph({ addNodes }, graph?.revision)
    if (!ok) return false
    setSelectedNodeIds(addNodes.map((node) => node.id))
    setSelectedEdgeIds([])
    return true
  }, [assets, graph?.revision, onImportDroppedFile, onMutateGraph])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onPaste = (event: ClipboardEvent) => {
      if (busy || isTypingTarget(event.target)) return
      const target = event.target
      if (target instanceof Element && target.closest('[data-shortcut-surface="modal"], .modal-backdrop, .dc-canvas-lightbox-backdrop')) return
      if (target instanceof Node && target !== document.body && !viewport.contains(target)) return
      if (nodePasteShortcutTimerRef.current !== null) {
        window.clearTimeout(nodePasteShortcutTimerRef.current)
        nodePasteShortcutTimerRef.current = null
      }
      const files = Array.from(event.clipboardData?.files || [])
        .filter((file) => clipboardImageExtension(file.type, file.name))
      const plainText = (event.clipboardData?.getData('text/plain') || '').trim()
      if (files.length === 0 && plainText) {
        if (canvasClipboardRef.current) {
          event.preventDefault()
          event.stopPropagation()
          void handlePasteClipboard()
        }
        return
      }
      if (files.length === 0 && !window.directStudio?.readImage) {
        if (canvasClipboardRef.current) {
          event.preventDefault()
          event.stopPropagation()
          void handlePasteClipboard()
        }
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (clipboardPasteBusyRef.current) return
      clipboardPasteBusyRef.current = true
      void (async () => {
        if (files.length > 0) {
          await importClipboardImages(files.map((file) => ({ file })))
          return
        }
        const dataUrl = await window.directStudio.readImage()
        if (dataUrl) await importClipboardImages([{ dataUrl }])
        else if (canvasClipboardRef.current) await handlePasteClipboard()
      })().catch(() => false).finally(() => {
        clipboardPasteBusyRef.current = false
      })
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [busy, handlePasteClipboard, importClipboardImages])

  const handleSaveNodeInspect = useCallback(async () => {
    if (!drawerNode) return
    await handleSaveNodeFields(drawerNode.id, editLabel, editPrompt, false)
  }, [drawerNode, editLabel, editPrompt, handleSaveNodeFields])

  const portLabels = useMemo<Record<string, string>>(
    () => ({
      first_frame: t('canvasEdgeFirstFrame'),
      last_frame: t('canvasEdgeLastFrame'),
      ref: t('canvasEdgeRef'),
      audio: t('canvasEdgeAudio'),
      subtitle: t('canvasEdgeSubtitle'),
      motion: t('canvasEdgeMotion'),
      prompt: t('canvasEdgePrompt'),
      flow: t('canvasEdgeFlow')
    }),
    [t]
  )

  const richNodeLabels = useMemo<Record<string, string>>(
    () => ({
      nodeKindScript: t('canvasNodeScript'),
      nodeKindStage3d: t('canvasNodeStage3d'),
      nodeKindCharacter: t('canvasNodeCharacter'),
      nodeKindProp: t('canvasNodeProp'),
      nodeKindScene: t('canvasNodeScene'),
      nodeKindVoice: t('canvasNodeVoice'),
      nodeKindShot: t('canvasNodeShot'),
      nodeKindSubtitle: t('canvasNodeSubtitle'),
      nodeKindExport: t('canvasNodeExport'),
      actionPreview: t('canvasNodeActionPreview'),
      actionRun: t('canvasNodeActionRun'),
      actionBranchAb: t('canvasNodeActionBranch'),
      actionDuplicate: t('canvasNodeActionDuplicate'),
      actionDelete: t('canvasNodeActionDelete'),
      portInTitle: t('canvasPortInTitle'),
      portOutTitle: t('canvasPortOutTitle'),
      statusRunning: t('canvasBadgeRunning'),
      statusQueued: t('canvasBadgeQueued'),
      statusStale: t('canvasBadgeStale'),
      statusRendered: t('canvasStatusRendered'),
      statusPending: t('canvasStatusPending'),
      playVideo: t('canvasVideoPlay'),
      pauseVideo: t('canvasVideoPause'),
      muteVideo: t('canvasVideoMute'),
      unmuteVideo: t('canvasVideoUnmute'),
      badge3dGlb: t('canvasBadge3dGlb'),
      stage3dCamerasLabel: t('canvasStage3dCamerasLabel'),
      stage3dActorsLabel: t('canvasStage3dActorsLabel'),
      stage3dFanoutBtn: t('canvasNodeStage3dFanout'),
      timelineHubTitle: t('uxcpCanvasExportMasterLabel'),
      timelineReadyLabel: t('canvasTimelineReadyPrefix'),
      timelineOutdatedLabel: t('canvasTimelineOutdatedPrefix'),
      timelinePushBtn: t('canvasNodeExportPush'),
      timelineSyncOutdatedBtn: t('canvasNodeExportSyncOutdated'),
      takePrev: t('canvasTakePrev'),
      takeNext: t('canvasTakeNext'),
      extractFrame: t('canvasExtractFrame'),
      altBranchBadge: t('canvasAltBranchBadge')
    }),
    [t]
  )

  const floatingBarLabels = useMemo<Record<string, string>>(
    () => ({
      toolSelect: t('canvasBottomSelect'),
      toolPan: t('canvasBottomPan'),
      undo: t('canvasUndo'),
      redo: t('canvasRedo'),
      inputModeAuto: t('canvasInputModeAuto'),
      inputModeMouse: t('canvasInputModeMouse'),
      inputModeTrackpad: t('canvasInputModeTrackpad'),
      inputModeTitle: t('canvasInputModeTitle'),
      runScopeTitle: t('canvasRunScopeTitle'),
      runScopeActive: t('canvasRunScopeActive'),
      runScopeStale: t('canvasRunScopeStale'),
      runScopeAll: t('canvasRunScopeAll'),
      zoomOut: t('canvasBottomZoomOut'),
      zoomIn: t('canvasBottomZoomIn'),
      resetZoom: '100%',
      fitView: t('canvasBottomFit'),
      autoLayout: t('canvasBottomAutoLayout'),
      toggleMinimap: t('canvasBottomMinimap'),
      runWorkflow: t('canvasBottomRunWorkflow'),
      runningWorkflow: t('commonRunning'),
      multiSelectedCount: t('canvasMultiSelected', { count: selectedNodeIds.length }),
      alignLeft: t('canvasMultiAlignLeft'),
      alignTop: t('canvasMultiAlignTop'),
      alignCenterY: t('canvasMultiAlignCenterY'),
      distributeX: t('canvasMultiDistributeX'),
      batchRun: t('canvasMultiBatchRun'),
      duplicate: t('canvasMultiDuplicate'),
      delete: t('canvasMultiDelete'),
      clearSelection: t('canvasMultiClear'),
      zoomTitle: t('canvasBottomZoomTitle'),
      fitSelection: t('canvasBottomFitSelection'),
      helpTitle: t('canvasHelpTitle'),
      helpClose: t('canvasHelpClose'),
      helpNavigate: t('canvasHelpNavigate'),
      helpNavigateText: t('canvasHelpNavigateText'),
      helpGestures: t('canvasHelpGestures'),
      helpGesturesText: t('canvasHelpGesturesText'),
      helpEdit: t('canvasHelpEdit'),
      helpEditText: t('canvasHelpEditText'),
      helpSelection: t('canvasHelpSelection'),
      helpSelectionText: t('canvasHelpSelectionText'),
      lightboxClose: t('canvasLightboxClose'),
      lightboxHint: t('canvasLightboxHint')
    }),
    [selectedNodeIds.length, t]
  )

  const quickConnectLabels = useMemo<Record<string, string>>(
    () => ({
      titleDownstream: t('canvasQuickConnectDownstream'),
      titleUpstream: t('canvasQuickConnectUpstream'),
      emptyHint: t('canvasQuickConnectEmpty'),
      escHint: t('canvasQuickConnectHint')
    }),
    [t]
  )

  const quickConnectItems = useMemo(() => {
    if (!quickConnect) return []
    const anchor = nodeMap.get(quickConnect.anchorNodeId)
    if (!anchor) return []
    return getQuickSpawnCatalog(anchor.kind, quickConnect.direction)
  }, [nodeMap, quickConnect])

  const upstreamMentions = useMemo(() => {
    if (!primarySelectedNode || selectedNodeIds.length !== 1) return []
    return collectUpstreamMentions(primarySelectedNode.id, nodes, edges, assets)
  }, [assets, edges, nodes, primarySelectedNode, selectedNodeIds.length])

  const contextMenuItems = useMemo<CanvasContextMenuItem[]>(() => {
    if (!contextMenu) return []
    if (contextMenu.nodeId) {
      const node = nodeMap.get(contextMenu.nodeId)
      if (!node) return []
      const thumb = resolveNodeThumbnail(node)
      return [
        ...(thumb.mediaPath && (thumb.mediaType === 'image' || thumb.mediaType === 'video')
          ? [
              {
                id: 'preview',
                label: t('canvasCtxPreview'),
                icon: 'eye' as StudioIconName,
                onSelect: () => setLightbox({ title: node.label, mediaPath: thumb.mediaPath, mediaType: thumb.mediaType as 'image' | 'video' })
              }
            ]
          : []),
        ...(node.kind === 'shot' && node.refId
          ? [
              {
                id: 'run',
                label: t('canvasCtxRunNode'),
                icon: 'play' as StudioIconName,
                shortcut: 'Ctrl+Enter',
                onSelect: () => onRenderShotDraft?.(node.refId)
              },
              {
                id: 'open',
                label: t('canvasCtxOpenShot'),
                icon: 'clapper' as StudioIconName,
                onSelect: () => onOpenShot(node.refId)
              }
            ]
          : []),
        {
          id: 'copy',
          label: t('canvasCtxCopy'),
          icon: 'copy' as StudioIconName,
          shortcut: 'Ctrl+C',
          onSelect: () => handleCopyNodes([node.id])
        },
        {
          id: 'branch',
          label: t('canvasCtxBranchAb'),
          icon: 'gitBranch' as StudioIconName,
          onSelect: () => void handleBranchIds([node.id])
        },
        {
          id: 'dup',
          label: t('canvasCtxDuplicate'),
          icon: 'copy' as StudioIconName,
          shortcut: 'Ctrl+D',
          onSelect: () => void handleDuplicateIds([node.id])
        },
        ...(activePageId !== 'all'
          ? [
              {
                id: 'remove_page',
                label: t('canvasPagesRemoveFromPage'),
                icon: 'layers' as StudioIconName,
                onSelect: () => void handleAssignNodesToPage([node.id], 'all')
              }
            ]
          : canvasPages.slice(0, 3).map((pg) => ({
              id: `move_page_${pg.id}`,
              label: `${t('canvasPagesAssignBtn')}: ${pg.title}`,
              icon: 'layers' as StudioIconName,
              onSelect: () => void handleAssignNodesToPage([node.id], pg.id, pg.title)
            }))),
        ...(node.id !== 'node_export_master'
          ? [
              {
                id: 'del',
                label: t('canvasCtxDelete'),
                icon: 'trash' as StudioIconName,
                shortcut: 'Del',
                danger: true,
                separatorBefore: true,
                onSelect: () => void handleDeleteNodes([node.id])
              }
            ]
          : [])
      ]
    }
    return [
      ...(clipboardCount > 0
        ? [
            {
              id: 'paste',
              label: t('canvasCtxPaste'),
              icon: 'copy' as StudioIconName,
              shortcut: 'Ctrl+V',
              onSelect: () => void handlePasteClipboard({ worldX: contextMenu.worldX, worldY: contextMenu.worldY })
            }
          ]
        : []),
      {
        id: 'add_shot',
        label: t('canvasCtxAddNode'),
        icon: 'plus' as StudioIconName,
        onSelect: () => {
          const spec = QUICK_ADD_KINDS.find((k) => k.kind === 'shot') || QUICK_ADD_KINDS[0]
          void handleQuickAddNode(spec, { worldX: contextMenu.worldX, worldY: contextMenu.worldY })
        }
      },
      {
        id: 'select_all',
        label: t('canvasCtxSelectAll'),
        icon: 'cursor' as StudioIconName,
        shortcut: 'Ctrl+A',
        onSelect: () => setSelectedNodeIds(nodes.map((n) => n.id))
      },
      {
        id: 'layout',
        label: t('canvasCtxAutoLayout'),
        icon: 'layers' as StudioIconName,
        onSelect: () => void handleAutoLayout()
      },
      {
        id: 'fit',
        label: t('canvasCtxFit'),
        icon: 'fit' as StudioIconName,
        shortcut: 'F',
        onSelect: () => void handleFitViewLatest()
      }
    ]
  }, [
    activePageId,
    canvasPages,
    clipboardCount,
    contextMenu,
    handleAssignNodesToPage,
    handleAutoLayout,
    handleBranchIds,
    handleCopyNodes,
    handleDeleteNodes,
    handleDuplicateIds,
    handleFitView,
    handleFitViewLatest,
    handlePasteClipboard,
    handleQuickAddNode,
    nodeMap,
    nodes,
    onOpenShot,
    onRenderShotDraft,
    resolveNodeThumbnail,
    t
  ])

  const quickSpawnCandidates = useMemo(() => {
    const q = (quickSpawn?.query || '').trim().toLowerCase()
    const baseItems = QUICK_ADD_KINDS.map((k) => ({
      id: `kind_${k.kind}`,
      icon: k.icon,
      title: t(k.labelKey),
      subtitle: t('canvasNewBlankNode'),
      kindSpec: k,
      refId: '',
      customLabel: '',
      data: undefined as Record<string, unknown> | undefined
    }))
    const assetItems = assets.map((a) => {
      const mappedKind = a.kind === 'audio' ? 'voice' : a.kind === 'refmod' ? 'character' : a.kind
      const spec = QUICK_ADD_KINDS.find((k) => k.kind === mappedKind) || QUICK_ADD_KINDS[1]
      return {
        id: `asset_${a.id}`,
        icon: 'paperclip' as StudioIconName,
        title: a.name,
        subtitle: t('canvasProjectAssetMeta', { kind: a.kind }),
        kindSpec: spec,
        refId: a.id,
        customLabel: a.name,
        data: { filePath: a.filePath, prompt: a.prompt || '' }
      }
    })
    const all = [...baseItems, ...assetItems]
    if (!q) return all.slice(0, 12)
    return all
      .filter((item) => item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q))
      .slice(0, 12)
  }, [assets, quickSpawn?.query, t])

  const relatedEdges = useMemo(() => {
    if (!drawerNode) return []
    return edges.filter((e) => e.fromNodeId === drawerNode.id || e.toNodeId === drawerNode.id)
  }, [drawerNode, edges])

  const linkedShot = useMemo(
    () => (drawerNode?.refId ? shotMap.get(drawerNode.refId) : undefined),
    [drawerNode, shotMap]
  )

  const flowViewport = useMemo<Viewport>(() => ({ x: pan.x, y: pan.y, zoom }), [pan, zoom])
  const isEffectivePan = toolMode === 'pan'

  return (
    <div className="canvas-studio-shell" data-testid="view-canvas-studio">
      <StageToolbar
        testId="compose-stage-toolbar"
        className="uxcp-stage-toolbar"
        left={
          <>
            <span
              className="status-pill uxcp-toolbar-badge"
              data-testid="canvas-revision-badge"
              title={t('canvasBadgeStats', { rev: graph?.revision ?? 1, nodes: nodes.length, edges: edges.length })}
            >
              <StudioIcon name="graph" size={13} />
              <span className="uxcp-toolbar-badge-text">
                {t('uxcpCanvasBadgeStats', { rev: graph?.revision ?? 1, nodes: nodes.length, edges: edges.length })}
              </span>
            </span>

            <div className="canvas-add-dropdown-wrap">
              <button
                className={`btn btn-xs uxcp-toggle ${addMenuOpen ? 'is-selected' : ''}`}
                data-testid="btn-canvas-add-node"
                disabled={busy}
                aria-expanded={addMenuOpen}
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                + {t('canvasBtnAddNode')} ▾
              </button>
              {addMenuOpen && (
                <div className="canvas-add-menu" data-testid="canvas-add-node-menu">
                  {QUICK_ADD_KINDS.map((k) => (
                    <button
                      key={k.kind}
                      className="canvas-add-menu-item"
                      data-testid={`btn-add-node-${k.kind}`}
                      onClick={() => void handleQuickAddNode(k)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <StudioIcon name={k.icon} size={13} />
                      <span>{t(k.labelKey)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              className="btn btn-xs uxcp-icon-btn"
              data-testid="btn-canvas-autolayout"
              disabled={busy}
              onClick={() => void handleAutoLayout()}
              title={t('uxcpCanvasBtnSyncTitle')}
            >
              <StudioIcon name="refresh" size={12} />
              {t('uxcpCanvasBtnSync')}
            </button>
            <button
              className="btn btn-xs uxcp-icon-btn"
              data-testid="btn-canvas-fit"
              disabled={busy}
              onClick={() => void handleFitViewLatest()}
              title={t('canvasBtnFitTitle')}
            >
              <StudioIcon name="fit" size={12} />
              {t('canvasBtnFit')}
            </button>
          </>
        }
        right={
          <>
            <button
              className="btn btn-xs uxcp-icon-btn"
              data-testid="btn-canvas-auto-subtitles"
              disabled={busy}
              onClick={() => void onAutoSubtitles()}
            >
              <StudioIcon name="message" size={12} />
              {t('canvasBtnAutoSubtitles', { count: subtitles.length })}
            </button>
            <button
              className={`btn btn-xs uxcp-icon-btn uxcp-toggle ${drawerOpen ? 'is-selected' : ''}`}
              data-testid="btn-canvas-toggle-drawer"
              onClick={() => setDrawerOpen((v) => !v)}
              title={t('canvasBtnToggleDrawerTitle')}
            >
              <StudioIcon name="panelRight" size={12} />
              {t('canvasBtnToggleDrawer')}
            </button>
          </>
        }
      />
      {topBanner}

      <div className="canvas-body-split">
        <div
          ref={viewportRef}
          className={`canvas-viewport dc-canvas-viewport-v2 is-react-flow ${isEffectivePan ? 'is-pan-tool' : ''} ${isDragFileOver ? 'is-drop-active' : ''}`}
          onDoubleClick={(e) => {
            const target = e.target as Element
            if (target.closest('.react-flow__node, .react-flow__minimap, .dc-canvas-param-dock, .dc-canvas-bottom-bar, button, input, textarea, select')) return
            const rect = e.currentTarget.getBoundingClientRect()
            const sx = e.clientX - rect.left
            const sy = e.clientY - rect.top
            setQuickSpawn({
              screenX: Math.min(Math.max(16, sx), Math.max(240, rect.width - 260)),
              screenY: Math.min(Math.max(54, sy), Math.max(200, rect.height - 240)),
              worldX: Math.max(20, Math.round((sx - panLiveRef.current.x) / zoomLiveRef.current - 115)),
              worldY: Math.max(20, Math.round((sy - panLiveRef.current.y) / zoomLiveRef.current - 65)),
              query: ''
            })
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            const rect = e.currentTarget.getBoundingClientRect()
            const sx = e.clientX - rect.left
            const sy = e.clientY - rect.top
            setContextMenu({
              screenX: sx,
              screenY: sy,
              worldX: Math.max(20, Math.round((sx - panLiveRef.current.x) / zoomLiveRef.current)),
              worldY: Math.max(20, Math.round((sy - panLiveRef.current.y) / zoomLiveRef.current))
            })
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragFileOver(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setIsDragFileOver(false)
          }}
          onDrop={(e) => void handleViewportDrop(e)}
          onPointerMove={handleViewportMouseMove}
          onPointerUp={(e) => void handleViewportMouseUp(e)}
          onPointerLeave={(e) => void handleViewportMouseUp(e)}
          onPointerCancel={() => {
            wireDragRef.current = null
            setDraftConnection(null)
          }}
        >
          <ReactFlowCanvas
            nodes={visibleNodes}
            edges={visibleEdges}
            selectedNodeIds={selectedNodeIds}
            selectedEdgeIds={selectedEdgeIds}
            runningShotIds={runningShotIds}
            queuedShotIds={queuedShotIds}
            draftConnection={draftConnection}
            isZh={isZh}
            portLabels={portLabels}
            disconnectLabel={t('canvasEdgeDisconnect')}
            isEffectivePan={isEffectivePan}
            minimapVisible={minimapVisible}
            minimapTitle={t('canvasMinimapTitle')}
            viewport={flowViewport}
            onNodeChanges={handleFlowNodeChanges}
            onNodeDragStart={handleFlowNodeDragStart}
            onNodeDragStop={(updates) => void handleFlowNodeDragStop(updates)}
            onSelectionChange={handleFlowSelectionChange}
            onEdgeSelectionChange={handleFlowEdgeSelectionChange}
            onEdgeSelect={handleFlowEdgeSelect}
            onReconnectEdge={handleReconnectEdge}
            onDisconnectEdge={(id) => void handleDeleteEdge(id)}
            onPaneClick={handleFlowPaneClick}
            onViewportChange={handleFlowViewportChange}
            renderNode={(node) => {
              const shot = node.refId ? shotMap.get(node.refId) : undefined
              const asset = node.refId ? assetMap.get(node.refId) : undefined
              const thumb = resolveNodeThumbnail(node)
              const isSelected = selectedNodeIds.length === 1 && selectedNodeIds[0] === node.id
              const isMultiSelected = selectedNodeIds.length > 1 && selectedIdSet.has(node.id)
              const isRunning = Boolean(node.kind === 'shot' && node.refId && runningShotIds.has(node.refId))
              const isQueued = Boolean(node.kind === 'shot' && node.refId && queuedShotIds.has(node.refId))
              const isStale = Boolean(node.data?.stale)

              let compatState: 'none' | 'compatible' | 'incompatible' = 'none'
              if (draftConnection && draftConnection.fromNodeId !== node.id) {
                const anchor = nodeMap.get(draftConnection.fromNodeId)
                if (anchor) {
                  const ok = draftConnection.direction === 'downstream'
                    ? canCanvasNodesConnect(anchor.kind, node.kind)
                    : canCanvasNodesConnect(node.kind, anchor.kind)
                  compatState = ok ? 'compatible' : 'incompatible'
                }
              }

              return (
                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setDropTargetNodeId(node.id)
                  }}
                  onDragLeave={() => {
                    if (dropTargetNodeId === node.id) setDropTargetNodeId('')
                  }}
                >
                  <CanvasRichNodeCard
                    node={node}
                    shot={shot}
                    asset={asset}
                    isSelected={isSelected}
                    isMultiSelected={isMultiSelected}
                    isRunning={isRunning}
                    isQueued={isQueued}
                    isStale={isStale}
                    compatState={compatState}
                    thumbMediaPath={thumb.mediaPath}
                    thumbMediaType={thumb.mediaType}
                    timelineSummary={node.kind === 'export' ? timelineSummary : undefined}
                    isZh={isZh}
                    zoom={zoom}
                    flowLayout
                    labels={richNodeLabels}
                    onNodeMouseDown={handleFlowNodeDragStart}
                    onNodeDoubleClick={handleNodeDoubleClick}
                    onNodeContextMenu={handleNodeContextMenu}
                    onPortDragStart={handlePortDragStart}
                    onPortMouseEnter={handlePortMouseEnter}
                    onPortMouseLeave={handlePortMouseLeave}
                    onPreviewLightbox={(n, path, mediaType) =>
                      setLightbox({ title: n.label, mediaPath: path, mediaType })
                    }
                    onRunNode={(n) => {
                      if (n.kind === 'shot' && n.refId) onRenderShotDraft?.(n.refId)
                      else if (n.kind === 'export') void onPushToTimeline?.('all')
                      else if (n.kind === 'stage3d') void onFanoutStage3d?.()
                    }}
                    onBranchAbNode={(n, videoEngine) => void handleBranchIds([n.id], videoEngine)}
                    onDuplicateNode={(n) => void handleDuplicateIds([n.id])}
                    onDeleteNode={(n) => void handleDeleteNodes([n.id])}
                    onFanoutStage3d={onFanoutStage3d ? () => void onFanoutStage3d() : undefined}
                    onPushToTimeline={
                      onPushToTimeline
                        ? (mode) => void onPushToTimeline(mode === 'outdated' ? 'replace_outdated' : 'all')
                        : undefined
                    }
                    onSwitchActiveTake={
                      onSwitchActiveTake
                        ? (sid, tid) => void onSwitchActiveTake(sid, tid)
                        : undefined
                    }
                    onExtractFrameToNextShot={
                      onExtractFrameToNextShot
                        ? (srcNode, dataUrl, timeSec, videoPath) =>
                            void onExtractFrameToNextShot(srcNode, dataUrl, timeSec, videoPath)
                        : undefined
                    }
                  />
                </div>
              )
            }}
          />

          {isDragFileOver && (
            <div className="dc-canvas-drop-overlay">
              <div className="dc-canvas-drop-chip">
                <StudioIcon name="plus" size={14} />
                <span>{dropTargetNodeId ? t('canvasDropHintNode') : t('canvasDropHintCanvas')}</span>
              </div>
            </div>
          )}

          {/* In-place Floating NodeParamDock for single selected node */}
          {selectedNodeIds.length === 1 && primarySelectedNode && !quickConnect && (
            <NodeParamDock
              node={primarySelectedNode}
              shot={primarySelectedNode.refId ? shotMap.get(primarySelectedNode.refId) : undefined}
              upstreamMentions={upstreamMentions}
              assets={assets}
              pan={pan}
              zoom={zoom}
              viewportWidth={viewportSize.w}
              viewportHeight={viewportSize.h}
              isStale={Boolean(primarySelectedNode.data?.stale)}
              isRunning={Boolean(
                primarySelectedNode.kind === 'shot' &&
                  primarySelectedNode.refId &&
                  runningShotIds.has(primarySelectedNode.refId)
              )}
              isQueued={Boolean(
                primarySelectedNode.kind === 'shot' &&
                  primarySelectedNode.refId &&
                  queuedShotIds.has(primarySelectedNode.refId)
              )}
              busy={busy}
              lang={activeLang}
              onSaveNodeFields={handleSaveNodeFields}
              onPatchShot={onPatchShot}
              onRunShot={(sid) => onRenderShotDraft?.(sid)}
              onOpenShot={onOpenShot}
              onAutoBindAsset={handleAutoBindAsset}
              onLocateNode={locateNode}
              onFanoutStage3d={onFanoutStage3d ? () => void onFanoutStage3d() : undefined}
              onPushToTimeline={
                onPushToTimeline
                  ? (mode) => void onPushToTimeline(mode === 'outdated' ? 'replace_outdated' : 'all')
                  : undefined
              }
              onSynthesizeVoice={onSynthesizeAndLipSync}
            />
          )}

          {/* Floating MultiSelect Bar */}
          <MultiSelectBar
            selectedCount={selectedNodeIds.length}
            busy={busy}
            labels={floatingBarLabels}
            onAlign={(mode) => {
              if (onAlignNodes) void onAlignNodes(selectedNodeIds, mode)
              else void onMutateGraph({ alignNodes: { nodeIds: selectedNodeIds, mode } }, graph?.revision)
            }}
            onBatchRun={() => handleRunWorkflow(selectedIdSet)}
            onDuplicate={() => void handleDuplicateIds(selectedNodeIds)}
            onDelete={() => void handleDeleteNodes(selectedNodeIds)}
            onClear={() => setSelectedNodeIds([])}
          />

          {/* Lightweight Sub-Canvas Pages Bar (top-left floating inside viewport) */}
          <CanvasPagesBar
            pages={canvasPages}
            activePageId={activePageId}
            allLabel={t('canvasPagesAll')}
            addLabel={t('canvasPagesAdd')}
            onSelectPage={setActivePageId}
            onAddPage={handleAddCanvasPage}
            rightExtra={
              <>
                <CanvasDocumentsControl graphRevision={graph?.revision} onChanged={async () => { await onRefreshGraph(false) }} onOpenScriptBreakdown={() => setScriptBreakdownOpen(true)} />
                <CanvasConsistencyControl assets={assets} shots={shots} isZh={isZh} onChanged={async () => { await onRefreshGraph(false) }} />
              </>
            }
          />

          {/* Floating Bottom Control Bar */}
          <CanvasBottomBar
            toolMode={toolMode}
            inputMode={inputMode}
            zoom={zoom}
            minimapVisible={minimapVisible}
            canUndo={Boolean(graph?.canUndo)}
            canRedo={Boolean(graph?.canRedo)}
            busy={busy}
            isRunningWorkflow={runningShotIds.size > 0 || queuedShotIds.size > 0}
            labels={floatingBarLabels}
            onChangeToolMode={setToolMode}
            onCycleInputMode={handleCycleInputMode}
            onSetInputMode={handleSetInputMode}
            onUndo={() => void handleUndo()}
            onRedo={() => void handleRedo()}
            onZoomStep={(delta) => handleZoomAt(zoom + delta)}
            onSetZoom={(nextZoom) => handleZoomAt(nextZoom)}
            onFitView={() => void handleFitViewLatest()}
            onFitSelection={selectedNodeIds.length > 0
              ? () => handleFitView(1.2, nodes.filter((node) => selectedIdSet.has(node.id)))
              : undefined}
            onAutoLayout={() => void handleAutoLayout()}
            onToggleMinimap={() => setMinimapVisible((v) => !v)}
            onRunWorkflow={(scope) => handleRunWorkflow(scope)}
          />

          <CanvasRecoveryBar
            jobs={jobs}
            shots={shots}
            busy={busy}
            lang={activeLang}
            onLocateShot={(shotId) => {
              const node = nodes.find((item) => item.kind === 'shot' && item.refId === shotId)
              if (node) locateNode(node.id)
            }}
            onRetryShots={async (shotIds) => {
              if (onRunShotsBatch) await onRunShotsBatch(shotIds)
              else shotIds.forEach((shotId) => onRenderShotDraft?.(shotId))
            }}
          />

          {/* Empty state */}
          {nodes.length === 0 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                pointerEvents: 'none',
                zIndex: 12
              }}
            >
              <div
                className="dc-empty-state-card"
                data-testid="compose-canvas-empty-card"
                style={{ pointerEvents: 'auto' }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div className="dc-empty-state-icon" aria-hidden="true">
                  <StudioIcon name="graph" size={20} />
                </div>
                <div className="dc-empty-state-title">{t('canvasBtnAddNode')}</div>
                <div className="dc-empty-state-desc">{t('uxcpCanvasEmptyDesc')}</div>
                <div className="dc-empty-state-actions">
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    onClick={() => {
                      const shotSpec = QUICK_ADD_KINDS.find((k) => k.kind === 'shot') || QUICK_ADD_KINDS[0]
                      if (shotSpec) void handleQuickAddNode(shotSpec)
                    }}
                  >
                    <StudioIcon name="plus" size={12} />
                    <span>{t('canvasQuickAddShot')}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={busy}
                    onClick={() => void onRefreshGraph(false)}
                    title={t('uxcpCanvasBtnSyncTitle')}
                  >
                    <StudioIcon name="refresh" size={12} />
                    <span>{t('uxcpCanvasBtnSync')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* QuickConnect Menu */}
          {quickConnect && (
            <QuickConnectMenu
              screenX={quickConnect.screenX}
              screenY={quickConnect.screenY}
              viewportWidth={viewportSize.w}
              viewportHeight={viewportSize.h}
              direction={quickConnect.direction}
              anchorLabel={nodeMap.get(quickConnect.anchorNodeId)?.label || quickConnect.anchorNodeId}
              items={quickConnectItems}
              isZh={isZh}
              labels={quickConnectLabels}
              translateItem={(item) => ({
                label: t(item.labelKey as StudioTranslationKey) || item.labelEn,
                desc: t(item.descKey as StudioTranslationKey) || item.descEn
              })}
              onSelect={(item) => void handleQuickConnectSelect(item)}
              onClose={() => setQuickConnect(null)}
            />
          )}

          {/* Double-click QuickSpawn Search */}
          {quickSpawn && (
            <div
              className="canvas-quick-spawn"
              data-testid="canvas-quick-spawn"
              style={{ left: quickSpawn.screenX, top: quickSpawn.screenY }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                autoFocus
                className="input"
                data-testid="canvas-quick-spawn-search"
                value={quickSpawn.query}
                placeholder={t('canvasQuickSpawnPlaceholder')}
                onChange={(e) => setQuickSpawn((prev) => (prev ? { ...prev, query: e.target.value } : null))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && quickSpawnCandidates[0]) {
                    const top = quickSpawnCandidates[0]
                    void handleQuickAddNode(
                      top.kindSpec,
                      { worldX: quickSpawn.worldX, worldY: quickSpawn.worldY },
                      top.refId ? { refId: top.refId, label: top.customLabel, data: top.data } : undefined
                    )
                  } else if (e.key === 'Escape') {
                    setQuickSpawn(null)
                  }
                }}
              />
              <div className="canvas-quick-spawn-list">
                {quickSpawnCandidates.length === 0 ? (
                  <div style={{ padding: 8, fontSize: 11, color: 'var(--text-faint)' }}>{t('canvasQuickSpawnEmpty')}</div>
                ) : (
                  quickSpawnCandidates.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="canvas-quick-spawn-item"
                      onClick={() =>
                        void handleQuickAddNode(
                          item.kindSpec,
                          { worldX: quickSpawn.worldX, worldY: quickSpawn.worldY },
                          item.refId ? { refId: item.refId, label: item.customLabel, data: item.data } : undefined
                        )
                      }
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <StudioIcon name={item.icon} size={12} />
                        {item.title}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-faint)' }}>{item.subtitle}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Context Menu */}
          {contextMenu && (
            <CanvasContextMenu
              screenX={contextMenu.screenX}
              screenY={contextMenu.screenY}
              viewportWidth={viewportSize.w}
              viewportHeight={viewportSize.h}
              items={contextMenuItems}
              onClose={() => setContextMenu(null)}
            />
          )}

        </div>

        {/* Collapsible Right Outline & Legacy Inspector Drawer */}
        <aside className={`canvas-side-panel ${drawerOpen ? '' : 'is-collapsed'}`}>
          <div className="panel-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="panel-title">{t('canvasDrawerTitle')}</span>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => setDrawerOpen(false)}
              title={t('canvasDrawerCollapse')}
            >
              ×
            </button>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              <button
                className="btn btn-xs uxcp-icon-btn"
                data-testid="btn-canvas-save-template"
                disabled={busy}
                onClick={() => void onSaveTemplate?.()}
                title={t('canvasBtnSaveTemplateTitle')}
              >
                <StudioIcon name="save" size={12} />
                {t('canvasBtnSaveTemplate')}
              </button>
              <button
                className="btn btn-xs uxcp-icon-btn"
                data-testid="btn-canvas-export-subtitled"
                disabled={busy}
                onClick={() => void onExportSubtitledCut()}
                title={t('uxcpCanvasExportSubtitledTitle')}
              >
                <StudioIcon name="clapper" size={12} />
                {t('canvasBtnExportSubtitled')}
              </button>
            </div>

            {drawerNode ? (
              <>
                <div className="uxcp-canvas-node-card" data-testid="canvas-node-param-dock">
                  <div className="uxcp-canvas-node-card-title">{drawerNode.label}</div>
                  <div className="uxcp-canvas-node-card-meta">
                    ID: <code>{drawerNode.id}</code> · {t('canvasMetaType')}: {drawerNode.kind} · ({Math.round(drawerNode.x)}, {Math.round(drawerNode.y)})
                  </div>
                  <div className="field">
                    <label className="field-label">{t('canvasFieldNodeLabel')}</label>
                    <input
                      ref={labelInputRef}
                      className="input"
                      data-testid="canvas-inspector-label"
                      value={editLabel}
                      placeholder={t('canvasNodeLabelPlaceholder')}
                      onChange={(e) => setEditLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSaveNodeInspect()
                      }}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('canvasFieldPrompt')}</label>
                    <PromptTextarea
                      className="textarea"
                      data-testid="canvas-inspector-prompt"
                      style={{ minHeight: 56 }}
                      value={editPrompt}
                      lang={activeLang}
                      placeholder={t('canvasFieldPromptPlaceholder')}
                      onChange={setEditPrompt}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-xs"
                      data-testid="btn-canvas-save-node"
                      disabled={busy}
                      onClick={() => void handleSaveNodeInspect()}
                    >
                      {t('canvasBtnSaveNode')}
                    </button>
                    <button
                      className="btn btn-xs"
                      style={{ marginLeft: 'auto', color: 'var(--red)' }}
                      disabled={busy || drawerNode.id === 'node_export_master'}
                      onClick={() => void handleDeleteNodes([drawerNode.id])}
                    >
                      {t('canvasBtnDelete')}
                    </button>
                  </div>
                </div>

                {linkedShot && (
                  <div className="uxcp-canvas-shot-section">
                    <div className="uxcp-canvas-section-title">
                      <StudioIcon name="clapper" size={12} />
                      {t('uxcpCanvasShotSection')}
                    </div>
                    <ShotInspectorHeader
                      compact
                      shot={linkedShot}
                      hwStatus={hwStatus}
                      busy={busy}
                      lang={activeLang}
                      onPatchShot={async (shotId, patch) => {
                        await onPatchShot?.(shotId, patch)
                      }}
                    />
                    <ShotRenderFooter
                      compact
                      shot={linkedShot}
                      busy={busy}
                      lang={activeLang}
                      onRenderDraft={(shotId) => onRenderShotDraft?.(shotId)}
                      onRefineShot={onRefineShot}
                      onPatchShot={onPatchShot}
                    />
                  </div>
                )}

                {relatedEdges.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--stroke)', paddingTop: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <StudioIcon name="plug" size={12} />
                      {t('canvasRelatedEdgesTitle', { count: relatedEdges.length })}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {relatedEdges.map((ed) => {
                        const fn = nodeMap.get(ed.fromNodeId)
                        const tn = nodeMap.get(ed.toNodeId)
                        return (
                          <div key={ed.id} className="canvas-edge-row">
                            <span style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <b style={{ color: PORT_SEMANTIC_COLORS[ed.port] || '#9ca3af' }}>{ed.port}</b> · {fn?.label || ed.fromNodeId} → {tn?.label || ed.toNodeId}
                            </span>
                            <button
                              className="btn btn-xs"
                              style={{ color: 'var(--red)' }}
                              disabled={busy}
                              onClick={() => void handleDeleteEdge(ed.id)}
                            >
                              ×
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {onOpenMusicStudio && (drawerNode.kind === 'voice' || drawerNode.kind === 'shot') && (
                  <div style={{ borderTop: '1px solid var(--stroke)', paddingTop: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <StudioIcon name="music" size={12} />
                      {t('musicCanvasVoiceSection')}
                    </div>
                    <button
                      type="button"
                      className="btn"
                      data-testid="canvas-btn-open-music-studio"
                      style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
                      onClick={onOpenMusicStudio}
                    >
                      <StudioIcon name="music" size={12} />
                      {t('musicCanvasOpenBtn')}
                    </button>
                  </div>
                )}

                {drawerNode.kind === 'shot' && drawerNode.refId && (
                  <div style={{ borderTop: '1px solid var(--stroke)', paddingTop: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <StudioIcon name="mic" size={12} />
                      {t('canvasVoSectionTitle')}
                    </div>
                    <div className="field">
                      <label className="field-label">{t('canvasVoSpeakerLabel')}</label>
                      <input
                        className="input"
                        value={voSpeaker}
                        placeholder={t('canvasVoSpeakerPlaceholder')}
                        onChange={(e) => setVoSpeaker(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label">{t('canvasVoDialogueLabel')}</label>
                      <textarea
                        className="textarea"
                        style={{ minHeight: 54 }}
                        value={voText}
                        placeholder={t('canvasVoDialoguePlaceholder')}
                        onChange={(e) => setVoText(e.target.value)}
                      />
                    </div>
                    <button
                      className="btn"
                      style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
                      disabled={busy || !voText.trim()}
                      onClick={() => void onSynthesizeAndLipSync(drawerNode.refId, voText, voSpeaker)}
                    >
                      <StudioIcon name="mic" size={12} />
                      {t('canvasVoSynthesizeBtn')}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>{t('uxcpCanvasEmptySelection')}</div>
            )}

            <div style={{ borderTop: '1px solid var(--stroke)', paddingTop: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <StudioIcon name="message" size={12} />
                {t('canvasSubtitlesTitle', { count: subtitles.length })}
              </div>
              {subtitles.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('canvasSubtitlesEmpty')}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                  {subtitles.map((c, idx) => (
                    <div key={c.id || idx} style={{ padding: '5px 7px', borderRadius: 6, border: '1px solid var(--stroke)', fontSize: 11 }}>
                      <div style={{ color: 'var(--text-faint)', fontSize: 10 }}>
                        #{idx + 1} · {c.startSec.toFixed(2)}s → {c.endSec.toFixed(2)}s {c.speaker ? `· ${c.speaker}` : ''}
                      </div>
                      <div>{c.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {lightbox && (
        <CanvasMediaLightbox
          title={lightbox.title}
          mediaPath={lightbox.mediaPath}
          mediaType={lightbox.mediaType}
          labels={floatingBarLabels}
          onClose={() => setLightbox(null)}
        />
      )}

      <ScriptBreakdownModal
        open={scriptBreakdownOpen}
        lang={activeLang}
        onClose={() => setScriptBreakdownOpen(false)}
        onApplied={handleScriptBreakdownApplied}
      />

      {runReviewRows && (
        <CanvasRunReviewModal
          rows={runReviewRows}
          shots={runReviewShotsRef.current}
          audit={runReviewAudit}
          auditFailed={runReviewAuditFailed}
          lang={activeLang}
          onCancel={() => {
            ++runReviewRequestRef.current
            setRunReviewRows(null)
            setRunReviewAudit(null)
          }}
          onConfirm={(payload) => void handleConfirmRunReview(payload)}
          onLocateNode={locateNode}
          onFixAudit={(finding) => void handleFixRunReviewAudit(finding)}
        />
      )}
    </div>
  )
}

export const CanvasStudioView: React.FC<CanvasStudioViewProps> = CanvasStudioViewContent
