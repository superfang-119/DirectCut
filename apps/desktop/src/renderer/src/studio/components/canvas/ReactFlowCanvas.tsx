// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  SelectionMode,
  ViewportPortal,
  getBezierPath,
  useKeyPress,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type EdgeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type Viewport
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { StudioCanvasEdge, StudioCanvasNode } from '../../studioTypes'
import { getPortDisplayLabel, NODE_KIND_COLORS } from './canvasPortsAndLayout'
import { getEdgeColor, SemanticEdgesLayer, type DraftConnectionState } from './SemanticEdgesLayer'

export interface CanvasNodePositionUpdate {
  id: string
  x: number
  y: number
  width?: number
  height?: number
}

export type DirectCutFlowNode = Node<{ node: StudioCanvasNode }, 'directcut'>
export type DirectCutFlowNodeChanges = NodeChangeset<DirectCutFlowNode>
export type DirectCutFlowEdge = Edge<{
  edge: StudioCanvasEdge
  flowing: boolean
}, 'semantic'>

interface FlowEdgeController {
  isZh: boolean
  portLabels: Record<string, string>
  disconnectLabel: string
  onSelect: (edgeId: string, additive: boolean) => void
  onDisconnect: (edgeId: string) => void
}

const NodeRendererContext = createContext<(node: StudioCanvasNode) => React.ReactNode>(() => null)
const EdgeControllerContext = createContext<FlowEdgeController | null>(null)

const DirectCutNode = memo(({ data }: NodeProps<DirectCutFlowNode>) => {
  const renderNode = useContext(NodeRendererContext)
  return (
    <>
      <Handle
        id="flow-in"
        type="target"
        position={Position.Left}
        className="dc-flow-handle-anchor"
        isConnectableStart={false}
      />
      <Handle
        id="flow-out"
        type="source"
        position={Position.Right}
        className="dc-flow-handle-anchor"
        isConnectableStart={false}
      />
      {renderNode(data.node)}
    </>
  )
})
DirectCutNode.displayName = 'DirectCutNode'

const SemanticFlowEdge = memo((props: EdgeProps<DirectCutFlowEdge>) => {
  const controller = useContext(EdgeControllerContext)
  const edge = props.data?.edge
  if (!edge || !controller) return null
  const [path, labelX, labelY] = getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: Position.Right,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: Position.Left,
    curvature: 0.48
  })
  const color = getEdgeColor(edge.port)
  const selected = Boolean(props.selected)
  const label = getPortDisplayLabel(edge.port, controller.isZh, controller.portLabels)
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        interactionWidth={16}
        style={{
          stroke: selected ? 'var(--accent)' : color,
          strokeWidth: selected ? 3 : 2.1,
          strokeOpacity: selected ? 0.96 : 0.72,
          strokeLinecap: 'round'
        }}
      />
      {props.data?.flowing && (
        <path
          d={path}
          fill="none"
          stroke={selected ? 'var(--accent)' : color}
          strokeWidth={selected ? 3.2 : 2.6}
          strokeDasharray="7 7"
          strokeLinecap="round"
          className="dc-canvas-edge-flow"
          pointerEvents="none"
        />
      )}
      <circle
        cx={props.targetX}
        cy={props.targetY}
        r={selected ? 4.8 : 3.6}
        fill={selected ? 'var(--accent)' : color}
        pointerEvents="none"
      />
      <EdgeLabelRenderer>
        <div
          className={`dc-canvas-edge-pill ${selected ? 'is-selected' : ''}`}
          data-testid={`canvas-flow-edge-label-${edge.id}`}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            borderColor: selected ? 'var(--accent)' : color,
            pointerEvents: 'all'
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            controller.onSelect(edge.id, event.shiftKey || event.ctrlKey || event.metaKey)
          }}
        >
          <span
            className="dc-canvas-edge-pill-dot"
            style={{ background: selected ? 'var(--accent)' : color }}
          />
          <span className="dc-canvas-edge-pill-label">{label}</span>
          <button
            type="button"
            className="dc-canvas-edge-pill-close nodrag"
            data-testid={`btn-edge-disconnect-${edge.id}`}
            title={controller.disconnectLabel}
            aria-label={controller.disconnectLabel}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              controller.onDisconnect(edge.id)
            }}
          >
            ×
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  )
})
SemanticFlowEdge.displayName = 'SemanticFlowEdge'

const nodeTypes = { directcut: DirectCutNode }
const edgeTypes = { semantic: SemanticFlowEdge }

export interface ReactFlowCanvasProps {
  nodes: StudioCanvasNode[]
  edges: StudioCanvasEdge[]
  selectedNodeIds: string[]
  selectedEdgeIds: string[]
  runningShotIds: Set<string>
  queuedShotIds: Set<string>
  draftConnection: DraftConnectionState | null
  isZh: boolean
  portLabels: Record<string, string>
  disconnectLabel: string
  isEffectivePan: boolean
  minimapVisible: boolean
  minimapTitle: string
  viewport: Viewport
  renderNode: (node: StudioCanvasNode) => React.ReactNode
  onNodeChanges: (changes: DirectCutFlowNodeChanges) => void
  onNodeDragStart: () => void
  onNodeDragStop: (updates: CanvasNodePositionUpdate[]) => void
  onSelectionChange: (nodeIds: string[], additive: boolean) => void
  onEdgeSelectionChange: (edgeIds: string[], additive: boolean) => void
  onEdgeSelect: (edgeId: string, additive: boolean) => void
  onReconnectEdge: (oldEdge: DirectCutFlowEdge, connection: Connection) => void
  onDisconnectEdge: (edgeId: string) => void
  onPaneClick: () => void
  onViewportChange: (viewport: Viewport) => void
}

export const ReactFlowCanvas: React.FC<ReactFlowCanvasProps> = ({
  nodes,
  edges,
  selectedNodeIds,
  selectedEdgeIds,
  runningShotIds,
  queuedShotIds,
  draftConnection,
  isZh,
  portLabels,
  disconnectLabel,
  isEffectivePan,
  minimapVisible,
  minimapTitle,
  viewport,
  renderNode,
  onNodeChanges,
  onNodeDragStart,
  onNodeDragStop,
  onSelectionChange,
  onEdgeSelectionChange,
  onEdgeSelect,
  onReconnectEdge,
  onDisconnectEdge,
  onPaneClick,
  onViewportChange
}) => {
  const selectedIdSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])
  const selectedEdgeIdSet = useMemo(() => new Set(selectedEdgeIds), [selectedEdgeIds])
  const nodeMap = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const measuredRef = useRef(new Map<string, { width: number; height: number }>())
  const flowNodes = useMemo<DirectCutFlowNode[]>(() => nodes.map((node) => ({
    id: node.id,
    type: 'directcut',
    position: { x: node.x, y: node.y },
    data: { node },
    initialWidth: node.width || 280,
    initialHeight: node.height || 180,
    measured: measuredRef.current.get(node.id),
    selected: selectedIdSet.has(node.id),
    dragHandle: '.dc-canvas-card-head'
  })), [nodes, selectedIdSet])
  const flowEdges = useMemo<DirectCutFlowEdge[]>(() => edges.map((edge) => {
    const target = nodeMap.get(edge.toNodeId)
    const targetShotId = target?.kind === 'shot' ? target.refId : ''
    return {
      id: edge.id,
      type: 'semantic',
      source: edge.fromNodeId,
      target: edge.toNodeId,
      sourceHandle: 'flow-out',
      targetHandle: 'flow-in',
      selected: selectedEdgeIdSet.has(edge.id),
      data: {
        edge,
        flowing: selectedEdgeIdSet.has(edge.id) || Boolean(
          targetShotId && (runningShotIds.has(targetShotId) || queuedShotIds.has(targetShotId))
        )
      }
    }
  }), [edges, nodeMap, queuedShotIds, runningShotIds, selectedEdgeIdSet])
  const edgeController = useMemo<FlowEdgeController>(() => ({
    isZh,
    portLabels,
    disconnectLabel,
    onSelect: onEdgeSelect,
    onDisconnect: onDisconnectEdge
  }), [disconnectLabel, isZh, onDisconnectEdge, onEdgeSelect, portLabels])

  useEffect(() => {
    const activeIds = new Set(nodes.map((node) => node.id))
    for (const id of measuredRef.current.keys()) {
      if (!activeIds.has(id)) measuredRef.current.delete(id)
    }
  }, [nodes])

  const spacePanning = useKeyPress('Space')
  const multiSelectionActive = useKeyPress(['Shift', 'Meta', 'Control'])
  const [moving, setMoving] = useState(false)
  const effectivePan = isEffectivePan || spacePanning

  const handleNodesChange = useCallback((changes: DirectCutFlowNodeChanges) => {
    for (const change of changes) {
      if (change.type === 'dimensions' && change.dimensions) {
        measuredRef.current.set(change.id, { width: change.dimensions.width, height: change.dimensions.height })
      }
    }
    onNodeChanges(changes)
    let nextSelection: Set<string> | null = null
    const finalPositions: CanvasNodePositionUpdate[] = []
    for (const change of changes) {
      if (change.type === 'position' && change.dragging === false && change.position) {
        finalPositions.push({ id: change.id, x: Math.round(change.position.x), y: Math.round(change.position.y) })
      }
      if (change.type !== 'select') continue
      nextSelection ||= new Set(selectedNodeIds)
      if (change.selected) nextSelection.add(change.id)
      else nextSelection.delete(change.id)
    }
    if (nextSelection) onSelectionChange(Array.from(nextSelection), multiSelectionActive)
    if (finalPositions.length > 0) onNodeDragStop(finalPositions)
  }, [multiSelectionActive, onNodeChanges, onNodeDragStop, onSelectionChange, selectedNodeIds])

  const handleEdgesChange = useCallback((changes: EdgeChangeset<DirectCutFlowEdge>) => {
    let nextSelection: Set<string> | null = null
    for (const change of changes) {
      if (change.type !== 'select') continue
      nextSelection ||= new Set(selectedEdgeIds)
      if (change.selected) nextSelection.add(change.id)
      else nextSelection.delete(change.id)
    }
    if (nextSelection) onEdgeSelectionChange(Array.from(nextSelection), multiSelectionActive)
  }, [multiSelectionActive, onEdgeSelectionChange, selectedEdgeIds])

  return (
    <NodeRendererContext.Provider value={renderNode}>
      <EdgeControllerContext.Provider value={edgeController}>
        <ReactFlow
          className={`dc-react-flow ${effectivePan ? 'is-pan-tool' : ''} ${moving && effectivePan ? 'is-panning' : ''}`}
          data-testid="react-flow-canvas"
          data-flow-node-count={nodes.length}
          data-flow-edge-count={edges.length}
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          viewport={viewport}
          minZoom={0.08}
          maxZoom={3}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeDragStart={onNodeDragStart}
          onReconnect={onReconnectEdge}
          edgesReconnectable={!effectivePan}
          onPaneClick={onPaneClick}
          onViewportChange={onViewportChange}
          onMoveStart={() => setMoving(true)}
          onMove={(event) => {
            if (event?.type === 'mousemove' || event?.type === 'touchmove') onNodeDragStart()
          }}
          onMoveEnd={() => setMoving(false)}
          panActivationKeyCode={null}
          panOnDrag={effectivePan ? true : [1]}
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          selectionOnDrag={!effectivePan}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          deleteKeyCode={null}
          nodesDraggable={!effectivePan}
          nodesConnectable={!effectivePan}
          elementsSelectable={!effectivePan}
          onlyRenderVisibleElements
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="var(--canvas-dot, var(--control))" />
          <ViewportPortal>
            <SemanticEdgesLayer
              edges={[]}
              nodeMap={nodeMap}
              selectedEdgeId=""
              draftConnection={draftConnection}
              isZh={isZh}
              portLabels={portLabels}
              onSelectEdge={() => {}}
              onDisconnectEdge={() => {}}
            />
          </ViewportPortal>
          {minimapVisible && (
            <MiniMap<DirectCutFlowNode>
              className="canvas-minimap dc-react-flow-minimap"
              data-testid="canvas-minimap"
              aria-label={minimapTitle}
              pannable
              zoomable
              position="bottom-right"
              nodeColor={(node) => NODE_KIND_COLORS[node.data.node.kind]?.border || '#94a3b8'}
              nodeStrokeColor={(node) => selectedIdSet.has(node.id) ? 'var(--accent)' : 'transparent'}
              nodeStrokeWidth={1.5}
              bgColor="var(--panel)"
              maskColor="var(--canvas-minimap-mask, rgba(0, 0, 0, 0.18))"
              maskStrokeColor="var(--accent)"
              maskStrokeWidth={1.25}
            />
          )}
        </ReactFlow>
      </EdgeControllerContext.Provider>
    </NodeRendererContext.Provider>
  )
}
