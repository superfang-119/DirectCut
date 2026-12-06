import React, { useEffect, useRef, useState } from 'react'
import type { SwarmEvent, SwarmZone } from '../../../preload/index.d'

interface ActiveCursor {
  agent: string
  color: string
  x: number
  y: number
  label: string
  tool: string
  zone: SwarmZone
  draft: boolean
  pulseKey: number
  expiresAt: number
}

function colorForAgent(agent: string): string {
  const s = agent.toLowerCase()
  if (s.includes('magic')) return '#ff5b2e'
  if (s.includes('claude')) return '#e59a54'
  if (s.includes('codex') || s.includes('openai') || s.includes('chatgpt')) return '#2fd189'
  if (s.includes('antigravity') || s.includes('gemini')) return '#4ea1ff'
  return '#b68cff'
}

function hashFraction(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 1000) / 1000
}

function resolveZonePoint(zone: SwarmZone, agent: string, eventId: string): { x: number; y: number } {
  const el = document.querySelector(`[data-swarm-zone="${zone}"]`) as HTMLElement | null
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (!el) {
    return { x: vw * 0.5, y: vh * 0.45 }
  }
  const rect = el.getBoundingClientRect()
  if (rect.width < 10 || rect.height < 10) {
    return { x: vw * 0.5, y: vh * 0.45 }
  }
  const jx = (hashFraction(`${agent}:${eventId}:x`) - 0.5) * 0.34
  const jy = (hashFraction(`${agent}:${eventId}:y`) - 0.5) * 0.3
  const cx = rect.left + rect.width * (0.5 + jx)
  const cy = rect.top + rect.height * (0.5 + jy)
  return {
    x: Math.max(24, Math.min(vw - 180, cx)),
    y: Math.max(48, Math.min(vh - 44, cy))
  }
}

interface SwarmOverlayProps {
  enabled: boolean
}

export const SwarmOverlay: React.FC<SwarmOverlayProps> = ({ enabled }) => {
  const [cursors, setCursors] = useState<ActiveCursor[]>([])
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  useEffect(() => {
    if (!enabled) {
      setCursors([])
      return
    }
    const off = window.openEditroom?.onSwarmEvent?.((ev: SwarmEvent) => {
      if (!enabledRef.current) return
      const agent = ev.agent || 'Agent'
      const pos = resolveZonePoint(ev.zone || 'timeline', agent, ev.id || String(ev.timestamp))
      const now = Date.now()
      setCursors((prev) => {
        const existing = prev.find((c) => c.agent === agent)
        const next: ActiveCursor = {
          agent,
          color: colorForAgent(agent),
          x: pos.x,
          y: pos.y,
          label: ev.label || ev.tool || 'Editing',
          tool: ev.tool || '',
          zone: ev.zone || 'timeline',
          draft: Boolean(ev.draft),
          pulseKey: (existing?.pulseKey ?? 0) + 1,
          expiresAt: now + 2900
        }
        return [...prev.filter((c) => c.agent !== agent), next]
      })
    })

    const gc = window.setInterval(() => {
      const now = Date.now()
      setCursors((prev) => {
        const alive = prev.filter((c) => c.expiresAt > now)
        return alive.length === prev.length ? prev : alive
      })
    }, 350)

    return () => {
      off?.()
      window.clearInterval(gc)
    }
  }, [enabled])

  if (!enabled || cursors.length === 0) return null

  return (
    <div className="swarm-overlay" aria-hidden="true">
      {cursors.map((c) => (
        <div
          key={c.agent}
          className="swarm-cursor"
          style={{
            transform: `translate3d(${Math.round(c.x)}px, ${Math.round(c.y)}px, 0)`,
            ['--swarm-color' as string]: c.color
          }}
        >
          <span key={c.pulseKey} className="swarm-ripple" />
          <svg
            className="swarm-pointer-svg"
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
          >
            <path
              d="M2.2 1.8L15.4 7.4L9.4 9.5L7.1 15.6L2.2 1.8Z"
              fill={c.color}
              stroke="#0a0a0a"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <div className="swarm-badge mono">
            <span className="swarm-badge-agent">{c.agent}</span>
            <span className="swarm-badge-sep">·</span>
            <span className="swarm-badge-label">{c.label}</span>
            {c.draft && <span className="swarm-badge-draft">DRAFT</span>}
          </div>
        </div>
      ))}
    </div>
  )
}
