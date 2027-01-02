// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import { THEME_SWATCHES, type ThemePreference } from '../utils/jianyingUiModel'

export { THEME_SWATCHES }
export type { ThemePreference }

export const ThemePreviewThumb: React.FC<{ id: ThemePreference }> = ({ id }) => {
  const sw = THEME_SWATCHES[id] ?? THEME_SWATCHES.jianying
  return (
    <div
      className={`theme-preview-thumb ${sw.split ? 'is-system' : ''}`}
      style={{ background: sw.bg, borderColor: 'rgba(128,128,128,0.28)' }}
      aria-hidden="true"
    >
      <div className="theme-prev-bar" style={{ background: sw.panel }}>
        <span style={{ background: sw.accent }} />
        <span style={{ background: 'rgba(128,128,128,0.45)' }} />
        <span style={{ background: 'rgba(128,128,128,0.3)' }} />
      </div>
      <div className="theme-prev-body">
        <div className="theme-prev-side" style={{ background: sw.panel }} />
        <div className="theme-prev-stage" style={{ background: sw.stage }}>
          <div className="theme-prev-frame" style={{ borderColor: sw.accent }} />
        </div>
        <div className="theme-prev-side" style={{ background: sw.panel }} />
      </div>
      <div className="theme-prev-tl" style={{ background: sw.panel }}>
        <span style={{ width: '44%', background: sw.clipA }} />
        <span style={{ width: '34%', background: sw.clipB }} />
        <span style={{ width: '16%', background: sw.accent }} />
      </div>
      {sw.split && <div className="theme-prev-system-half" />}
    </div>
  )
}
