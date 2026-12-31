// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { stepCompareZoom } from './mediaCompareZoomModel'

export type GuideOverlayMode = 'off' | 'thirds' | 'safe916' | 'crosshair'

export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number]

/** Maximum allowed A/B drift (seconds) before automatic frame-lock correction. */
export const AB_SYNC_DRIFT_THRESHOLD_SEC = 0.04
const AB_SYNC_FIX_COOLDOWN_MS = 120

interface VideoFrameCallbackMetadata {
  presentationTime: number
  expectedDisplayTime: number
  width: number
  height: number
  mediaTime: number
  presentedFrames: number
  processingDuration?: number
}

type HTMLVideoElementWithVfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: DOMHighResTimeStamp, meta: VideoFrameCallbackMetadata) => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export interface ComparePlayerConfig {
  leftUrl: string
  leftLabel: string
  leftIsVideo: boolean
  rightUrl: string
  rightLabel: string
  rightIsVideo: boolean
  aspectRatio?: string
  splitCompareTestId?: string
  splitPct: number
  onSplitPctChange: (pct: number) => void
}

export interface StudioPrecisionPlayerProps {
  /** Single-video media URL (used when compare is null/undefined). */
  src?: string
  /** Optional A/B split-compare config when at least one side is video. */
  compare?: ComparePlayerConfig | null
  /** Target frame rate (default 24). */
  fps?: number
  /** Optional frame count hint from shot/take metadata. */
  totalFramesHint?: number
  /** Director framing guide overlay mode. */
  guideMode?: GuideOverlayMode
  compareZoomPct?: number
  onCompareZoomChange?: (pct: number) => void
  /** Active UI language. */
  lang?: UILanguage
  /** Media title for accessibility attributes. */
  title?: string
  /** Optional HUD rendered inside the monitor viewport (e.g. Kitty Live HUD). */
  overlayHud?: React.ReactNode
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0')
}

export function parseAspectRatioValue(ratio?: string): number {
  if (!ratio) return 16 / 9
  const cleaned = ratio.trim()
  const parts = cleaned.split(/[/:x×]/i).map((p) => Number(p.trim()))
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && parts[0] > 0 && parts[1] > 0) {
    return parts[0] / parts[1]
  }
  const single = Number(cleaned)
  if (Number.isFinite(single) && single > 0) return single
  return 16 / 9
}

export function normalizeFps(fps?: number): number {
  if (typeof fps === 'number' && Number.isFinite(fps) && fps >= 1 && fps <= 240) {
    return fps
  }
  return 24
}

export function formatFpsLabel(fps: number): string {
  const safe = normalizeFps(fps)
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(2).replace(/\.?0+$/, '')
}

export function formatSmpteTimecode(seconds: number, fps = 24): string {
  const safeFps = normalizeFps(fps)
  const fpsInt = Math.max(1, Math.round(safeFps))
  const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const totalFrames = Math.max(0, Math.floor(safeSec * safeFps + 0.15))
  const ff = totalFrames % fpsInt
  const wholeSec = Math.floor(totalFrames / fpsInt)
  const ss = wholeSec % 60
  const mm = Math.floor(wholeSec / 60) % 60
  const hh = Math.floor(wholeSec / 3600)
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`
}

export function computeFrameNumbers(
  currentTime: number,
  duration: number,
  fps = 24,
  totalFramesHint?: number
): { currentFrame: number; totalFrames: number; paddedCurrent: string; paddedTotal: string } {
  const safeFps = normalizeFps(fps)
  const hint = typeof totalFramesHint === 'number' && Number.isFinite(totalFramesHint) && totalFramesHint > 0
    ? Math.round(totalFramesHint)
    : 0

  let totalFrames = 0
  let currentFrame = 0

  if (Number.isFinite(duration) && duration > 0) {
    const derived = Math.max(1, Math.round(duration * safeFps))
    totalFrames = hint > 0 && Math.abs(hint / safeFps - duration) <= 0.35 ? hint : derived
    const frameIdx0 = Math.max(0, Math.floor(Math.max(0, currentTime) * safeFps + 0.15))
    currentFrame = Math.min(totalFrames, Math.max(1, frameIdx0 + 1))
  } else if (hint > 0) {
    totalFrames = hint
    currentFrame = 1
  }

  const digits = Math.max(3, String(totalFrames).length)
  return {
    currentFrame,
    totalFrames,
    paddedCurrent: String(currentFrame).padStart(digits, '0'),
    paddedTotal: String(totalFrames).padStart(digits, '0')
  }
}

export function getLastFrameTime(duration: number, fps = 24): number {
  const safeFps = normalizeFps(fps)
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const maxIdx = Math.max(0, Math.floor(duration * safeFps - 1e-4))
  return Math.min(Math.max(0, duration - 0.001), maxIdx / safeFps)
}

export function snapTimeToFrame(seconds: number, fps = 24, duration = 0): number {
  const safeFps = normalizeFps(fps)
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const clamped = Math.max(0, Math.min(duration, Number.isFinite(seconds) ? seconds : 0))
  const maxIdx = Math.max(0, Math.floor(duration * safeFps - 1e-4))
  const idx = Math.min(maxIdx, Math.max(0, Math.round(clamped * safeFps)))
  return Math.min(Math.max(0, duration - 0.001), idx / safeFps)
}

export function stepTimeByFrames(currentTime: number, deltaFrames: number, fps = 24, duration = 0): number {
  const safeFps = normalizeFps(fps)
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const maxIdx = Math.max(0, Math.floor(duration * safeFps - 1e-4))
  // Align frame-index rounding tolerance (+0.15) with computeFrameNumbers/formatSmpteTimecode
  // so media timebase micro-jitter (e.g. 0.12499s at 24fps) never steps backward by 2 frames.
  const curIdx = Math.max(0, Math.min(maxIdx, Math.floor(Math.max(0, currentTime) * safeFps + 0.15)))
  const targetIdx = Math.max(0, Math.min(maxIdx, curIdx + deltaFrames))
  return Math.min(Math.max(0, duration - 0.001), targetIdx / safeFps)
}

export function stepPlaybackSpeed(current: number, direction: -1 | 1): PlaybackSpeed {
  let idx = PLAYBACK_SPEEDS.findIndex((s) => Math.abs(s - current) < 1e-3)
  if (idx < 0) {
    idx = PLAYBACK_SPEEDS.indexOf(1)
  }
  const nextIdx = Math.max(0, Math.min(PLAYBACK_SPEEDS.length - 1, idx + direction))
  return PLAYBACK_SPEEDS[nextIdx]
}

function isTextEditableElement(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return type !== 'range' && type !== 'button' && type !== 'checkbox' && type !== 'radio'
  }
  if ((el as HTMLElement).isContentEditable) return true
  return false
}

function isRangeInput(el: Element | null): boolean {
  return Boolean(el && el.tagName === 'INPUT' && ((el as HTMLInputElement).type || '').toLowerCase() === 'range')
}

export const FramingGuidesOverlay: React.FC<{
  mode: GuideOverlayMode
  lang?: UILanguage
}> = ({ mode, lang }) => {
  const { t } = useStudioI18n(lang)
  if (mode === 'off') return null

  return (
    <div
      className="mv-guides-overlay"
      data-testid="mv-guides-overlay"
      data-guide-mode={mode}
      aria-hidden="true"
    >
      <svg className="mv-guides-svg" width="100%" height="100%">
        {mode === 'thirds' && (
          <g className="mv-guide-thirds">
            <rect
              x="5%"
              y="5%"
              width="90%"
              height="90%"
              fill="none"
              className="mv-guide-line-soft"
              strokeDasharray="4 4"
            />
            <line x1="33.333%" y1="0%" x2="33.333%" y2="100%" className="mv-guide-line-main" />
            <line x1="66.667%" y1="0%" x2="66.667%" y2="100%" className="mv-guide-line-main" />
            <line x1="0%" y1="33.333%" x2="100%" y2="33.333%" className="mv-guide-line-main" />
            <line x1="0%" y1="66.667%" x2="100%" y2="66.667%" className="mv-guide-line-main" />
            <circle cx="33.333%" cy="33.333%" r="3.5" className="mv-guide-anchor" />
            <circle cx="66.667%" cy="33.333%" r="3.5" className="mv-guide-anchor" />
            <circle cx="33.333%" cy="66.667%" r="3.5" className="mv-guide-anchor" />
            <circle cx="66.667%" cy="66.667%" r="3.5" className="mv-guide-anchor" />
          </g>
        )}

        {mode === 'safe916' && (
          <g className="mv-guide-safe916">
            {/* Title & vertical platform outer safe frame */}
            <rect
              x="6%"
              y="10%"
              width="80%"
              height="68%"
              fill="none"
              className="mv-guide-safe-outer"
              strokeDasharray="5 3"
            />
            {/* 9:16 center crop reference lines for widescreen framing */}
            <line x1="34.18%" y1="0%" x2="34.18%" y2="100%" className="mv-guide-line-soft" strokeDasharray="3 4" />
            <line x1="65.82%" y1="0%" x2="65.82%" y2="100%" className="mv-guide-line-soft" strokeDasharray="3 4" />
            {/* Face-safe upper focal band */}
            <rect
              x="24%"
              y="14%"
              width="52%"
              height="34%"
              rx="6"
              className="mv-guide-face-zone"
            />
            {/* Right social interaction icons exclusion rail */}
            <rect
              x="86%"
              y="44%"
              width="14%"
              height="34%"
              className="mv-guide-excl-zone"
            />
            {/* Bottom caption & HUD avoidance band */}
            <rect
              x="0%"
              y="78%"
              width="100%"
              height="22%"
              className="mv-guide-sub-zone"
            />
            <line x1="0%" y1="78%" x2="100%" y2="78%" className="mv-guide-sub-line" strokeDasharray="6 3" />
          </g>
        )}

        {mode === 'crosshair' && (
          <g className="mv-guide-crosshair">
            <line x1="50%" y1="0%" x2="50%" y2="100%" className="mv-guide-line-soft" strokeDasharray="4 4" />
            <line x1="0%" y1="50%" x2="100%" y2="50%" className="mv-guide-line-soft" strokeDasharray="4 4" />
            <line x1="46%" y1="50%" x2="54%" y2="50%" className="mv-guide-reticle" />
            <line x1="50%" y1="44%" x2="50%" y2="56%" className="mv-guide-reticle" />
            <circle cx="50%" cy="50%" r="12" fill="none" className="mv-guide-reticle" />
            <circle cx="50%" cy="50%" r="2" className="mv-guide-reticle-dot" />
          </g>
        )}
      </svg>

      {mode === 'safe916' && (
        <>
          <span className="mv-guide-tag mv-guide-tag-face mono">{t('mvGuideSafeFaceLabel')}</span>
          <span className="mv-guide-tag mv-guide-tag-sub mono">{t('mvGuideSafeSubLabel')}</span>
        </>
      )}
    </div>
  )
}

export const StudioPrecisionPlayer: React.FC<StudioPrecisionPlayerProps> = ({
  src,
  compare,
  fps = 24,
  totalFramesHint,
  guideMode = 'off',
  compareZoomPct = 100,
  onCompareZoomChange,
  lang,
  title,
  overlayHud
}) => {
  const { t } = useStudioI18n(lang)
  const safeFps = normalizeFps(fps)
  const fpsLabel = formatFpsLabel(safeFps)

  const isCompareMode = Boolean(compare)
  const isDualVideo = Boolean(compare && compare.leftIsVideo && compare.rightIsVideo)
  const primaryUrl = compare
    ? compare.leftIsVideo
      ? compare.leftUrl
      : compare.rightIsVideo
        ? compare.rightUrl
        : ''
    : src || ''
  const secondaryUrl = isDualVideo && compare ? compare.rightUrl : ''

  const rootRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLVideoElementWithVfc>(null)
  const secondaryRef = useRef<HTMLVideoElementWithVfc>(null)
  const scrubRef = useRef<HTMLDivElement>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState<PlaybackSpeed>(1)
  const [loop, setLoop] = useState(true)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [hoverScrub, setHoverScrub] = useState<{ pct: number; time: number } | null>(null)
  const [isScrubbing, setIsScrubbing] = useState(false)

  const currentTimeRef = useRef(0)
  const durationRef = useRef(0)
  const playbackRateRef = useRef<PlaybackSpeed>(1)
  const loopRef = useRef(true)
  const mutedRef = useRef(false)
  const volumeRef = useRef(1)
  const lastNonZeroVolumeRef = useRef(1)
  const scrubbingRef = useRef(false)
  const wasPlayingBeforeScrubRef = useRef(false)
  const lastDriftFixRef = useRef(0)
  const lastFrameIdxRef = useRef(-1)

  useEffect(() => {
    currentTimeRef.current = currentTime
  }, [currentTime])
  useEffect(() => {
    durationRef.current = duration
  }, [duration])
  useEffect(() => {
    playbackRateRef.current = playbackRate
  }, [playbackRate])
  useEffect(() => {
    loopRef.current = loop
  }, [loop])
  useEffect(() => {
    mutedRef.current = muted
  }, [muted])
  useEffect(() => {
    volumeRef.current = volume
  }, [volume])

  // Reset timeline readouts cleanly when the active media source changes
  useEffect(() => {
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    currentTimeRef.current = 0
    durationRef.current = 0
    lastFrameIdxRef.current = -1
    lastDriftFixRef.current = 0
  }, [primaryUrl, secondaryUrl, isCompareMode])

  const syncSecondaryTime = useCallback(
    (targetTime: number, force = false) => {
      if (!isDualVideo) return
      const sec = secondaryRef.current
      if (!sec) return
      const secDur = Number.isFinite(sec.duration) && sec.duration > 0 ? sec.duration : 0
      const clamped = secDur > 0 ? Math.max(0, Math.min(secDur - 0.001, targetTime)) : Math.max(0, targetTime)
      const drift = Math.abs(sec.currentTime - clamped)
      if (force) {
        if (drift > 0.002 && sec.readyState >= 1) {
          try {
            sec.currentTime = clamped
          } catch {
            // ignore seek before metadata ready
          }
        }
        return
      }
      const now = performance.now()
      if (
        drift > AB_SYNC_DRIFT_THRESHOLD_SEC &&
        !sec.seeking &&
        sec.readyState >= 2 &&
        now - lastDriftFixRef.current >= AB_SYNC_FIX_COOLDOWN_MS
      ) {
        lastDriftFixRef.current = now
        try {
          sec.currentTime = clamped
        } catch {
          // ignore
        }
      }
    },
    [isDualVideo]
  )

  const syncPrimaryProps = useCallback(() => {
    const prim = primaryRef.current
    if (prim) {
      prim.playbackRate = playbackRateRef.current
      prim.muted = mutedRef.current
      prim.volume = volumeRef.current
    }
    const sec = secondaryRef.current
    if (sec && isDualVideo) {
      sec.playbackRate = playbackRateRef.current
      sec.muted = true
    }
  }, [isDualVideo])

  const seekBoth = useCallback(
    (targetSec: number) => {
      const prim = primaryRef.current
      const dur = durationRef.current || (prim && Number.isFinite(prim.duration) ? prim.duration : 0)
      const clamped = dur > 0 ? Math.max(0, Math.min(dur - 0.001, targetSec)) : Math.max(0, targetSec)
      if (prim && prim.readyState >= 1) {
        try {
          prim.currentTime = clamped
        } catch {
          // ignore
        }
      }
      syncSecondaryTime(clamped, true)
      currentTimeRef.current = clamped
      lastFrameIdxRef.current = Math.floor(Math.max(0, clamped) * safeFps + 0.15)
      setCurrentTime(clamped)
    },
    [safeFps, syncSecondaryTime]
  )

  const pauseBoth = useCallback(() => {
    const prim = primaryRef.current
    const sec = secondaryRef.current
    if (prim && !prim.paused) prim.pause()
    if (sec && isDualVideo && !sec.paused) sec.pause()
    if (prim && !prim.seeking) {
      const tNow = Number.isFinite(prim.currentTime) ? prim.currentTime : currentTimeRef.current
      currentTimeRef.current = tNow
      setCurrentTime(tNow)
      if (sec && isDualVideo && Math.abs(sec.currentTime - tNow) > 0.015) {
        syncSecondaryTime(tNow, true)
      }
    }
    setIsPlaying(false)
  }, [isDualVideo, syncSecondaryTime])

  const playBoth = useCallback(
    (overrideRate?: PlaybackSpeed) => {
      const prim = primaryRef.current
      if (!prim) return
      const rate = overrideRate ?? playbackRateRef.current
      prim.playbackRate = rate
      prim.muted = mutedRef.current
      prim.volume = volumeRef.current

      const dur = Number.isFinite(prim.duration) && prim.duration > 0 ? prim.duration : durationRef.current
      if (dur > 0 && prim.currentTime >= dur - 0.025) {
        try {
          prim.currentTime = 0
        } catch {
          // ignore
        }
        currentTimeRef.current = 0
        setCurrentTime(0)
      }

      const sec = secondaryRef.current
      if (sec && isDualVideo) {
        sec.playbackRate = rate
        sec.muted = true
        syncSecondaryTime(prim.currentTime, true)
        void sec.play().catch(() => {
          // ignore autoplay/readyState rejection
        })
      }

      void prim.play().catch(() => {
        // ignore autoplay rejection in headless tests
      })
      setIsPlaying(true)
    },
    [isDualVideo, syncSecondaryTime]
  )

  const togglePlay = useCallback(() => {
    const prim = primaryRef.current
    if (!prim) return
    if (prim.paused) {
      playBoth()
    } else {
      pauseBoth()
    }
  }, [pauseBoth, playBoth])

  const stepFrame = useCallback(
    (delta: -1 | 1) => {
      pauseBoth()
      const prim = primaryRef.current
      const dur = durationRef.current || (prim && Number.isFinite(prim.duration) ? prim.duration : 0)
      if (dur <= 0) return
      const refT = currentTimeRef.current
      const domT = prim && Number.isFinite(prim.currentTime) ? prim.currentTime : refT
      // While a previous frame-step seek is still settling in Chromium, trust the synchronous ref time
      const base = prim?.seeking ? refT : domT
      const next = stepTimeByFrames(base, delta, safeFps, dur)
      seekBoth(next)
    },
    [pauseBoth, safeFps, seekBoth]
  )

  const jumpStart = useCallback(() => {
    seekBoth(0)
    const prim = primaryRef.current
    const sec = secondaryRef.current
    if (prim && !prim.paused && sec && isDualVideo) {
      void sec.play().catch(() => {})
    }
  }, [isDualVideo, seekBoth])

  const jumpEnd = useCallback(() => {
    pauseBoth()
    const prim = primaryRef.current
    const dur = durationRef.current || (prim && Number.isFinite(prim.duration) ? prim.duration : 0)
    if (dur <= 0) return
    seekBoth(getLastFrameTime(dur, safeFps))
  }, [pauseBoth, safeFps, seekBoth])

  const applyPlaybackRate = useCallback(
    (rate: number) => {
      const resolved = (PLAYBACK_SPEEDS.find((s) => Math.abs(s - rate) < 1e-3) ?? 1) as PlaybackSpeed
      playbackRateRef.current = resolved
      setPlaybackRate(resolved)
      const prim = primaryRef.current
      if (prim) prim.playbackRate = resolved
      const sec = secondaryRef.current
      if (sec && isDualVideo) sec.playbackRate = resolved
    },
    [isDualVideo]
  )

  const shuttleSlower = useCallback(() => {
    const prim = primaryRef.current
    if (!prim) return
    const cur = playbackRateRef.current
    if (prim.paused) {
      const target = cur > 0.5 ? stepPlaybackSpeed(cur, -1) : (0.5 as PlaybackSpeed)
      applyPlaybackRate(target)
      playBoth(target)
      return
    }
    const next = stepPlaybackSpeed(cur, -1)
    applyPlaybackRate(next)
  }, [applyPlaybackRate, playBoth])

  const shuttleFaster = useCallback(() => {
    const prim = primaryRef.current
    if (!prim) return
    if (prim.paused) {
      const startRate: PlaybackSpeed = playbackRateRef.current < 1 ? 1 : playbackRateRef.current
      applyPlaybackRate(startRate)
      playBoth(startRate)
      return
    }
    const next = stepPlaybackSpeed(playbackRateRef.current, 1)
    applyPlaybackRate(next)
  }, [applyPlaybackRate, playBoth])

  const toggleLoop = useCallback(() => {
    setLoop((prev) => {
      const next = !prev
      loopRef.current = next
      return next
    })
  }, [])

  const toggleMute = useCallback(() => {
    const prim = primaryRef.current
    if (mutedRef.current || volumeRef.current === 0) {
      const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 0.8
      mutedRef.current = false
      volumeRef.current = restored
      setMuted(false)
      setVolume(restored)
      if (prim) {
        prim.muted = false
        prim.volume = restored
      }
    } else {
      if (volumeRef.current > 0) lastNonZeroVolumeRef.current = volumeRef.current
      mutedRef.current = true
      setMuted(true)
      if (prim) prim.muted = true
    }
  }, [])

  const handleVolumeChange = useCallback((nextVal: number) => {
    const clamped = Math.max(0, Math.min(1, nextVal))
    volumeRef.current = clamped
    if (clamped > 0) lastNonZeroVolumeRef.current = clamped
    const nextMuted = clamped === 0
    mutedRef.current = nextMuted
    setVolume(clamped)
    setMuted(nextMuted)
    const prim = primaryRef.current
    if (prim) {
      prim.volume = clamped
      prim.muted = nextMuted
    }
  }, [])

  // Frame-locked progress callback: prefer requestVideoFrameCallback, fallback to rAF + timeupdate
  useEffect(() => {
    const prim = primaryRef.current
    if (!prim || !primaryUrl) return

    let cancelled = false
    let vfcHandle: number | null = null
    let rafHandle: number | null = null

    const publishMediaTime = (mediaTime: number) => {
      if (scrubbingRef.current) return
      const frameIdx = Math.floor(Math.max(0, mediaTime) * safeFps + 0.15)
      if (frameIdx !== lastFrameIdxRef.current || Math.abs(mediaTime - currentTimeRef.current) >= 0.012) {
        lastFrameIdxRef.current = frameIdx
        currentTimeRef.current = mediaTime
        setCurrentTime(mediaTime)
      }
      if (isDualVideo && !prim.paused) {
        const sec = secondaryRef.current
        if (sec) {
          syncSecondaryTime(mediaTime, false)
          if (sec.paused && sec.readyState >= 2 && (!Number.isFinite(sec.duration) || mediaTime < sec.duration - 0.05)) {
            sec.muted = true
            sec.playbackRate = playbackRateRef.current
            void sec.play().catch(() => {})
          }
        }
      }
    }

    // Only run continuous rVFC/rAF progress callbacks while actively playing.
    // While paused (frame stepping / scrubbing), decoded container PTS (e.g. 30fps 0.0667s)
    // must never overwrite the director's exact stepped timeline position (e.g. 24fps 0.0833s / F003).
    if (isPlaying) {
      if (typeof prim.requestVideoFrameCallback === 'function') {
        const onVfc = (_now: DOMHighResTimeStamp, meta: VideoFrameCallbackMetadata) => {
          if (cancelled) return
          if (!prim.paused && !prim.seeking) {
            const tVal = Number.isFinite(meta?.mediaTime) ? meta.mediaTime : prim.currentTime
            publishMediaTime(tVal)
          }
          vfcHandle = prim.requestVideoFrameCallback?.(onVfc) ?? null
        }
        vfcHandle = prim.requestVideoFrameCallback(onVfc)
      } else {
        const onRaf = () => {
          if (cancelled) return
          if (!prim.paused && !prim.seeking) {
            publishMediaTime(prim.currentTime)
          }
          rafHandle = window.requestAnimationFrame(onRaf)
        }
        rafHandle = window.requestAnimationFrame(onRaf)
      }
    }

    return () => {
      cancelled = true
      if (vfcHandle !== null && typeof prim.cancelVideoFrameCallback === 'function') {
        try {
          prim.cancelVideoFrameCallback(vfcHandle)
        } catch {
          // ignore
        }
      }
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle)
      }
    }
  }, [primaryUrl, secondaryUrl, isPlaying, isDualVideo, safeFps, syncSecondaryTime])

  // Scoped keyboard shortcuts — NEVER intercepts ArrowLeft / ArrowRight (reserved for Produce shot switch / M03)
  useEffect(() => {
    if (!primaryUrl) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return

      // Ensure this monitor player is visibly mounted in the active stage
      const root = rootRef.current
      if (!root) return
      const rect = root.getBoundingClientRect()
      if (rect.width < 20 || rect.height < 20) return

      // Yield when any modal, command palette, drawer, or wizard overlay is open
      if (
        document.querySelector(
          '.modal-backdrop, .dc-command-palette, .dc-cmd-backdrop, .dc-tela-wizard-overlay, .ud-backdrop'
        )
      ) {
        return
      }

      const activeEl = document.activeElement
      if (isTextEditableElement(e.target as Element | null) || isTextEditableElement(activeEl)) {
        return
      }
      const focusedRange = isRangeInput(e.target as Element | null) || isRangeInput(activeEl)

      const key = e.key
      const lower = key.toLowerCase()

      if (key === ' ') {
        // Do not hijack Space when user explicitly focused a button/link outside this player
        if (activeEl && (activeEl.tagName === 'BUTTON' || activeEl.tagName === 'A') && !root.contains(activeEl)) {
          return
        }
        e.preventDefault()
        if (!e.repeat) togglePlay()
        return
      }

      if (key === ',') {
        e.preventDefault()
        stepFrame(-1)
        return
      }

      if (key === '.') {
        e.preventDefault()
        stepFrame(1)
        return
      }

      if (lower === 'k') {
        e.preventDefault()
        pauseBoth()
        return
      }

      if (lower === 'j') {
        e.preventDefault()
        if (!e.repeat) shuttleSlower()
        return
      }

      if (lower === 'l') {
        e.preventDefault()
        if (!e.repeat) shuttleFaster()
        return
      }

      if (key === 'Home' && !focusedRange) {
        e.preventDefault()
        jumpStart()
        return
      }

      if (key === 'End' && !focusedRange) {
        e.preventDefault()
        jumpEnd()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [primaryUrl, jumpEnd, jumpStart, pauseBoth, shuttleFaster, shuttleSlower, stepFrame, togglePlay])

  const computeScrubAtClientX = useCallback(
    (clientX: number): { pct: number; time: number } => {
      const el = scrubRef.current
      const dur = durationRef.current
      if (!el || dur <= 0) return { pct: 0, time: 0 }
      const rect = el.getBoundingClientRect()
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0
      const snapped = snapTimeToFrame(ratio * dur, safeFps, dur)
      const pct = dur > 0 ? Math.max(0, Math.min(100, (snapped / dur) * 100)) : ratio * 100
      return { pct, time: snapped }
    },
    [safeFps]
  )

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || durationRef.current <= 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const prim = primaryRef.current
    wasPlayingBeforeScrubRef.current = Boolean(prim && !prim.paused)
    scrubbingRef.current = true
    setIsScrubbing(true)
    if (wasPlayingBeforeScrubRef.current) {
      pauseBoth()
    }
    const target = computeScrubAtClientX(e.clientX)
    setHoverScrub(target)
    seekBoth(target.time)
  }

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (durationRef.current <= 0) return
    const target = computeScrubAtClientX(e.clientX)
    setHoverScrub(target)
    if (scrubbingRef.current) {
      seekBoth(target.time)
    }
  }

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // ignore
    }
    scrubbingRef.current = false
    setIsScrubbing(false)
    if (wasPlayingBeforeScrubRef.current) {
      wasPlayingBeforeScrubRef.current = false
      playBoth()
    }
  }

  const handlePrimaryLoadedMetadata = () => {
    const prim = primaryRef.current
    if (!prim) return
    const d = Number.isFinite(prim.duration) && prim.duration > 0 ? prim.duration : 0
    durationRef.current = d
    setDuration(d)
    syncPrimaryProps()
    if (isDualVideo) {
      syncSecondaryTime(prim.currentTime, true)
    }
  }

  const handlePrimaryDurationChange = () => {
    const prim = primaryRef.current
    if (!prim) return
    const d = Number.isFinite(prim.duration) && prim.duration > 0 ? prim.duration : 0
    if (d > 0) {
      durationRef.current = d
      setDuration(d)
    }
  }

  const handlePrimaryTimeUpdate = () => {
    const prim = primaryRef.current
    if (!prim || scrubbingRef.current || prim.seeking) return
    const tVal = Number.isFinite(prim.currentTime) ? prim.currentTime : 0
    currentTimeRef.current = tVal
    lastFrameIdxRef.current = Math.floor(Math.max(0, tVal) * safeFps + 0.15)
    setCurrentTime(tVal)
  }

  const handlePrimarySeeked = () => {
    const prim = primaryRef.current
    if (!prim || prim.seeking) return
    const tVal = Number.isFinite(prim.currentTime) ? prim.currentTime : 0
    currentTimeRef.current = tVal
    lastFrameIdxRef.current = Math.floor(Math.max(0, tVal) * safeFps + 0.15)
    setCurrentTime(tVal)
    if (isDualVideo) {
      syncSecondaryTime(tVal, true)
    }
  }

  const handlePrimaryPlay = () => {
    setIsPlaying(true)
    const prim = primaryRef.current
    const sec = secondaryRef.current
    if (prim && sec && isDualVideo) {
      sec.muted = true
      sec.playbackRate = playbackRateRef.current
      syncSecondaryTime(prim.currentTime, true)
      if (sec.paused) {
        void sec.play().catch(() => {})
      }
    }
  }

  const handlePrimaryPause = () => {
    setIsPlaying(false)
    const sec = secondaryRef.current
    if (sec && isDualVideo && !sec.paused) {
      sec.pause()
    }
  }

  const handlePrimaryEnded = () => {
    if (loopRef.current) {
      seekBoth(0)
      playBoth()
    } else {
      pauseBoth()
    }
  }

  const handleSecondaryLoadedMetadata = () => {
    const sec = secondaryRef.current
    const prim = primaryRef.current
    if (!sec || !isDualVideo) return
    sec.muted = true
    sec.playbackRate = playbackRateRef.current
    if (prim) {
      syncSecondaryTime(prim.currentTime, true)
      if (!prim.paused && sec.paused) {
        void sec.play().catch(() => {})
      }
    }
  }

  const curTc = useMemo(() => formatSmpteTimecode(currentTime, safeFps), [currentTime, safeFps])
  const durTc = useMemo(() => formatSmpteTimecode(duration, safeFps), [duration, safeFps])
  const frameInfo = useMemo(
    () => computeFrameNumbers(currentTime, duration, safeFps, totalFramesHint),
    [currentTime, duration, safeFps, totalFramesHint]
  )
  const hoverInfo = useMemo(() => {
    if (!hoverScrub) return null
    const f = computeFrameNumbers(hoverScrub.time, duration, safeFps, totalFramesHint)
    return {
      pct: hoverScrub.pct,
      label: `${formatSmpteTimecode(hoverScrub.time, safeFps)} · F${f.paddedCurrent}`
    }
  }, [hoverScrub, duration, safeFps, totalFramesHint])

  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0
  const effectiveVolume = muted ? 0 : volume
  const compareArNum = useMemo(() => parseAspectRatioValue(compare?.aspectRatio), [compare?.aspectRatio])
  const compareLayerStyle = useMemo(
    () =>
      ({
        aspectRatio: compare?.aspectRatio || '16 / 9',
        '--mv-ar': String(compareArNum)
      }) as React.CSSProperties,
    [compare?.aspectRatio, compareArNum]
  )

  return (
    <div ref={rootRef} className="mv-player-root" tabIndex={-1}>
      <div className="monitor-viewport">
        <div
        className={`mv-viewport-inner ${compare ? 'mv-compare-scroll' : ''}`}
        style={compare ? {
          overflow: compareZoomPct > 100 ? 'auto' : 'hidden',
          alignItems: compareZoomPct > 100 ? 'flex-start' : 'center',
          justifyContent: compareZoomPct > 100 ? 'flex-start' : 'center'
        } : undefined}
        onWheel={compare && onCompareZoomChange ? (event) => {
          if (!event.ctrlKey) return
          event.preventDefault()
          onCompareZoomChange(stepCompareZoom(compareZoomPct, event.deltaY < 0 ? 1 : -1))
        } : undefined}
        title={compare ? t('mvCompareZoomHint') : undefined}
      >
          {compare ? (
            <div
              className="mv-compare-zoom-space"
              style={{ width: `${compareZoomPct}%`, height: `${compareZoomPct}%` }}
            >
            <div
              className="split-compare"
              data-testid={compare.splitCompareTestId}
              style={{
                width: `${10000 / compareZoomPct}%`,
                height: `${10000 / compareZoomPct}%`,
                transform: `scale(${compareZoomPct / 100})`
              }}
            >
              <div className="split-layer mv-compare-layer" style={compareLayerStyle}>
                {/* Right layer (underneath) */}
                {compare.rightIsVideo ? (
                  <video
                    ref={compare.leftIsVideo ? secondaryRef : primaryRef}
                    key={`r:${compare.rightUrl}`}
                    src={compare.rightUrl}
                    muted={compare.leftIsVideo ? true : muted}
                    loop={!isDualVideo && loop}
                    playsInline
                    onLoadedMetadata={compare.leftIsVideo ? handleSecondaryLoadedMetadata : handlePrimaryLoadedMetadata}
                    onDurationChange={compare.leftIsVideo ? undefined : handlePrimaryDurationChange}
                    onTimeUpdate={compare.leftIsVideo ? undefined : handlePrimaryTimeUpdate}
                    onSeeked={compare.leftIsVideo ? undefined : handlePrimarySeeked}
                    onPlay={compare.leftIsVideo ? undefined : handlePrimaryPlay}
                    onPause={compare.leftIsVideo ? undefined : handlePrimaryPause}
                    onEnded={compare.leftIsVideo ? undefined : handlePrimaryEnded}
                  />
                ) : (
                  <img src={compare.rightUrl} alt={compare.rightLabel} decoding="async" draggable={false} />
                )}

                {/* Left layer (clipped to splitPct) */}
                <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - compare.splitPct}% 0 0)` }}>
                  {compare.leftIsVideo ? (
                    <video
                      ref={primaryRef}
                      key={`l:${compare.leftUrl}`}
                      src={compare.leftUrl}
                      muted={muted}
                      loop={!isDualVideo && loop}
                      playsInline
                      onLoadedMetadata={handlePrimaryLoadedMetadata}
                      onDurationChange={handlePrimaryDurationChange}
                      onTimeUpdate={handlePrimaryTimeUpdate}
                      onSeeked={handlePrimarySeeked}
                      onPlay={handlePrimaryPlay}
                      onPause={handlePrimaryPause}
                      onEnded={handlePrimaryEnded}
                    />
                  ) : (
                    <img src={compare.leftUrl} alt={compare.leftLabel} decoding="async" draggable={false} />
                  )}
                </div>

                <FramingGuidesOverlay mode={guideMode} lang={lang} />

                <div className="split-divider" style={{ left: `${compare.splitPct}%` }} />
                <span className="split-tag" style={{ left: 8 }}>{compare.leftLabel}</span>
                {isDualVideo && (
                  <span
                    className="mv-ab-sync-badge"
                    data-testid="mv-ab-sync-badge"
                    title={t('mvAbSyncTitle')}
                  >
                    <span className="mv-ab-sync-dot" aria-hidden="true" />
                    <StudioIcon name="link" size={11} />
                    <span>{t('mvAbSyncBadge')}</span>
                  </span>
                )}
                <span className="split-tag" style={{ right: 8 }}>{compare.rightLabel}</span>

                <input
                  type="range"
                  min={5}
                  max={95}
                  value={compare.splitPct}
                  onChange={(e) => compare.onSplitPctChange(Number(e.target.value))}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    opacity: 0,
                    cursor: 'ew-resize',
                    width: '100%',
                    height: '100%',
                    zIndex: 5
                  }}
                  aria-label={t('mvCompareSliderAria')}
                />
              </div>
            </div>
            </div>
          ) : (
            <div className="mv-media-frame">
              <video
                ref={primaryRef}
                key={primaryUrl}
                className="monitor-media"
                src={primaryUrl}
                loop={loop}
                muted={muted}
                playsInline
                aria-label={title || 'Video Preview'}
                onClick={togglePlay}
                onLoadedMetadata={handlePrimaryLoadedMetadata}
                onDurationChange={handlePrimaryDurationChange}
                onTimeUpdate={handlePrimaryTimeUpdate}
                onSeeked={handlePrimarySeeked}
                onPlay={handlePrimaryPlay}
                onPause={handlePrimaryPause}
                onEnded={handlePrimaryEnded}
              />
              <FramingGuidesOverlay mode={guideMode} lang={lang} />
            </div>
          )}
        </div>
        {overlayHud}
      </div>

      {/* Unified DirectCut Editroom-style Precision Transport Bar */}
      <div className="mv-transport-bar" data-testid="mv-player-bar">
        {/* Row 1: Frame-aligned interactive scrub rail */}
        <div
          ref={scrubRef}
          className={`mv-scrub-bar ${isScrubbing ? 'scrubbing' : ''}`}
          data-testid="mv-scrub-bar"
          role="slider"
          tabIndex={0}
          aria-label={t('mvPlayerScrubAria')}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, frameInfo.totalFrames)}
          aria-valuenow={frameInfo.currentFrame}
          aria-valuetext={`${curTc} / ${durTc}`}
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={finishScrub}
          onPointerCancel={finishScrub}
          onPointerLeave={() => {
            if (!scrubbingRef.current) setHoverScrub(null)
          }}
        >
          <div className="mv-scrub-track">
            <div className="mv-scrub-fill" style={{ width: `${progressPct}%` }} />
            <div className="mv-scrub-thumb" style={{ left: `${progressPct}%` }} />
          </div>
          {hoverInfo && (
            <div
              className="mv-scrub-tooltip mono"
              data-testid="mv-scrub-tooltip"
              style={{ left: `${Math.max(8, Math.min(92, hoverInfo.pct))}%` }}
            >
              {hoverInfo.label}
            </div>
          )}
        </div>

        {/* Row 2: Timecode & Frame Readout | Transport Buttons | Speed / Loop / Volume */}
        <div className="mv-transport-row">
          <div className="mv-timecode mono" data-testid="mv-timecode" title={t('mvPlayerShortcutsHint')}>
            <span className="mv-tc-smpte">
              <span className="mv-tc-cur">{curTc}</span>
              <span className="mv-tc-sep">/</span>
              <span className="mv-tc-dur">{durTc}</span>
            </span>
            <span className="mv-tc-frame">
              {t('mvPlayerFrameReadout', {
                current: frameInfo.paddedCurrent,
                total: frameInfo.paddedTotal,
                fps: fpsLabel
              })}
            </span>
          </div>

          <div className="mv-transport-center">
            <button
              type="button"
              className="mv-ctrl-btn"
              data-testid="mv-btn-start"
              title={t('mvPlayerStart')}
              aria-label={t('mvPlayerStart')}
              onClick={jumpStart}
            >
              <StudioIcon name="skipStart" size={13} />
            </button>
            <button
              type="button"
              className="mv-ctrl-btn"
              data-testid="mv-btn-prev-frame"
              title={t('mvPlayerPrevFrame')}
              aria-label={t('mvPlayerPrevFrame')}
              onClick={() => stepFrame(-1)}
            >
              <StudioIcon name="stepPrev" size={13} />
            </button>
            <button
              type="button"
              className="mv-play-btn"
              data-testid="mv-btn-play-pause"
              title={isPlaying ? t('mvPlayerPause') : t('mvPlayerPlay')}
              aria-label={isPlaying ? t('mvPlayerPause') : t('mvPlayerPlay')}
              aria-pressed={isPlaying}
              onClick={togglePlay}
            >
              <StudioIcon
                name={isPlaying ? 'pause' : 'play'}
                size={14}
                style={isPlaying ? undefined : { marginLeft: 1 }}
              />
            </button>
            <button
              type="button"
              className="mv-ctrl-btn"
              data-testid="mv-btn-next-frame"
              title={t('mvPlayerNextFrame')}
              aria-label={t('mvPlayerNextFrame')}
              onClick={() => stepFrame(1)}
            >
              <StudioIcon name="stepNext" size={13} />
            </button>
            <button
              type="button"
              className="mv-ctrl-btn"
              data-testid="mv-btn-end"
              title={t('mvPlayerEnd')}
              aria-label={t('mvPlayerEnd')}
              onClick={jumpEnd}
            >
              <StudioIcon name="skipEnd" size={13} />
            </button>
          </div>

          <div className="mv-transport-right">
            <select
              className="mv-speed-select mono"
              data-testid="mv-speed-select"
              title={t('mvPlayerSpeed')}
              aria-label={t('mvPlayerSpeed')}
              value={String(playbackRate)}
              onChange={(e) => applyPlaybackRate(Number(e.target.value))}
            >
              {PLAYBACK_SPEEDS.map((rate) => (
                <option key={rate} value={String(rate)}>
                  {rate}×
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`mv-ctrl-btn ${loop ? 'active' : ''}`}
              data-testid="mv-btn-loop"
              title={loop ? t('mvPlayerLoopOn') : t('mvPlayerLoopOff')}
              aria-label={loop ? t('mvPlayerLoopOn') : t('mvPlayerLoopOff')}
              aria-pressed={loop}
              onClick={toggleLoop}
            >
              <StudioIcon name="refresh" size={13} />
            </button>

            <div className="mv-volume-group">
              <button
                type="button"
                className={`mv-ctrl-btn ${effectiveVolume === 0 ? 'muted' : ''}`}
                data-testid="mv-btn-mute"
                title={effectiveVolume === 0 ? t('mvPlayerUnmute') : t('mvPlayerMute')}
                aria-label={effectiveVolume === 0 ? t('mvPlayerUnmute') : t('mvPlayerMute')}
                aria-pressed={effectiveVolume === 0}
                onClick={toggleMute}
              >
                <StudioIcon name={effectiveVolume === 0 ? 'volumeMute' : 'volume'} size={13} />
              </button>
              <input
                type="range"
                className="mv-volume-slider"
                data-testid="mv-volume-slider"
                min={0}
                max={1}
                step={0.05}
                value={effectiveVolume}
                aria-label={t('mvPlayerVolumeAria')}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
