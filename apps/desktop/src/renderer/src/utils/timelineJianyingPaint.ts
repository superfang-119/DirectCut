// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { Clip, Track } from '../types/project'

export function isJianyingDomTheme(domTheme: string): boolean {
  return domTheme === 'jianying'
}

/**
 * 绘制时间线轨道背景带；剪映主题下突出主视频轨（V1）槽底与青蓝底边。
 */
export function drawTrackLanesStyled(
  ctx: CanvasRenderingContext2D,
  domTheme: string,
  orderedTracks: ReadonlyArray<Track>,
  tracksTop: number,
  rowHeight: number,
  w: number,
  bg: string,
  lane: string,
  stroke: string
): void {
  const isJy = isJianyingDomTheme(domTheme)
  let mainVideoIdx = -1
  if (isJy) {
    for (let i = 0; i < orderedTracks.length; i++) {
      if (orderedTracks[i].kind === 'video') mainVideoIdx = i
    }
  }
  for (let i = 0; i < orderedTracks.length; i++) {
    const y = tracksTop + i * rowHeight
    const isMain = isJy && i === mainVideoIdx
    ctx.fillStyle = isMain ? '#171b22' : i % 2 === 0 ? lane : bg
    ctx.fillRect(0, y, w, rowHeight)
    if (isMain) {
      ctx.fillStyle = 'rgba(0, 202, 224, 0.045)'
      ctx.fillRect(0, y, w, rowHeight)
    }
    if (orderedTracks[i].locked) {
      ctx.fillStyle = 'rgba(255, 74, 28, 0.05)'
      ctx.fillRect(0, y, w, rowHeight)
    }
    ctx.strokeStyle = isMain ? 'rgba(0, 202, 224, 0.22)' : stroke
    ctx.beginPath()
    ctx.moveTo(0, y + rowHeight - 0.5)
    ctx.lineTo(w, y + rowHeight - 0.5)
    ctx.stroke()
  }
}

/**
 * 剪映专业版标准片段底色：视频深青蓝 / 音频翡翠青绿 / 文本暖琥珀棕 / 形状紫蓝。
 */
export function getClipBaseFillStyled(
  domTheme: string,
  stripMode: boolean,
  kind: Clip['kind'],
  clipVideo: string,
  clipAudio: string,
  clipText: string
): string {
  if (isJianyingDomTheme(domTheme)) {
    switch (kind) {
      case 'video':
      case 'image':
        return '#1b4757'
      case 'audio':
        return '#124c43'
      case 'text':
        return '#6a3e25'
      case 'shape':
        return '#3a2c61'
      default:
        return '#223240'
    }
  }
  if (!stripMode) {
    return kind === 'video' || kind === 'image'
      ? '#244162'
      : kind === 'audio'
        ? '#1B493E'
        : kind === 'text'
          ? '#5B3427'
          : kind === 'shape'
            ? '#392B5C'
            : '#464C5C'
  }
  if (kind === 'shape') return '#392B5C'
  return kind === 'video' || kind === 'image' ? clipVideo : kind === 'audio' ? clipAudio : clipText
}

/**
 * 绘制片段外框与选中态；剪映主题下采用 2px 纯白高亮圆角框 + 左右 6px 白色圆角裁切把手。
 */
export function drawClipSelectionFrameStyled(
  ctx: CanvasRenderingContext2D,
  domTheme: string,
  x: number,
  y: number,
  cw: number,
  ch: number,
  isPrimarySel: boolean,
  isSel: boolean,
  accent: string,
  clipStroke: string,
  trackLocked: boolean
): void {
  if (!isJianyingDomTheme(domTheme) || !isSel) {
    ctx.strokeStyle = isPrimarySel ? '#FFFFFF' : isSel ? accent : clipStroke
    ctx.lineWidth = isSel ? 1.7 : 1
    ctx.beginPath()
    ctx.roundRect(x + 0.5, y + 0.5, cw - 1, ch - 1, isJianyingDomTheme(domTheme) ? 5 : 6)
    ctx.stroke()
    return
  }

  ctx.save()
  ctx.strokeStyle = isPrimarySel ? '#FFFFFF' : accent
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(x + 1, y + 1, Math.max(2, cw - 2), Math.max(2, ch - 2), 5)
  ctx.stroke()

  if (!trackLocked && cw >= 28) {
    const hw = 6
    const hh = Math.max(12, ch - 2)
    const hy = y + 1
    ctx.fillStyle = isPrimarySel ? '#FFFFFF' : accent
    ctx.beginPath()
    ctx.roundRect(x + 0.5, hy, hw, hh, [5, 1.5, 1.5, 5])
    ctx.fill()
    ctx.beginPath()
    ctx.roundRect(x + cw - hw - 0.5, hy, hw, hh, [1.5, 5, 5, 1.5])
    ctx.fill()

    ctx.strokeStyle = 'rgba(10, 12, 16, 0.72)'
    ctx.lineWidth = 1.1
    const gripTop = y + Math.max(5, ch * 0.3)
    const gripBot = y + ch - Math.max(5, ch * 0.3)
    ctx.beginPath()
    ctx.moveTo(x + 3.5, gripTop)
    ctx.lineTo(x + 3.5, gripBot)
    ctx.moveTo(x + cw - 3.5, gripTop)
    ctx.lineTo(x + cw - 3.5, gripBot)
    ctx.stroke()
  }
  ctx.restore()
}

/**
 * 绘制时间线播放头；剪映主题采用标志性纯白护盾手柄 + 1.5px 纯白竖线（带细微暗描边防浅色失效）。
 */
export function drawPlayheadStyled(
  ctx: CanvasRenderingContext2D,
  domTheme: string,
  px: number,
  stY: number,
  h: number,
  accent: string
): void {
  if (!isJianyingDomTheme(domTheme)) {
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.moveTo(px - 6, stY + 4)
    ctx.lineTo(px + 6, stY + 4)
    ctx.lineTo(px + 6, stY + 14)
    ctx.lineTo(px, stY + 21)
    ctx.lineTo(px - 6, stY + 14)
    ctx.closePath()
    ctx.fill()

    ctx.strokeStyle = accent
    ctx.lineWidth = 1.25
    ctx.beginPath()
    ctx.moveTo(px, stY + 21)
    ctx.lineTo(px, h)
    ctx.stroke()
    return
  }

  ctx.save()
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)'
  ctx.lineWidth = 3.2
  ctx.beginPath()
  ctx.moveTo(px, stY + 17)
  ctx.lineTo(px, h)
  ctx.stroke()

  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(px, stY + 16)
  ctx.lineTo(px, h)
  ctx.stroke()

  ctx.fillStyle = '#FFFFFF'
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(px - 5.5, stY + 3)
  ctx.quadraticCurveTo(px - 5.5, stY + 1.5, px - 4, stY + 1.5)
  ctx.lineTo(px + 4, stY + 1.5)
  ctx.quadraticCurveTo(px + 5.5, stY + 1.5, px + 5.5, stY + 3)
  ctx.lineTo(px + 5.5, stY + 11.5)
  ctx.lineTo(px, stY + 17)
  ctx.lineTo(px - 5.5, stY + 11.5)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
