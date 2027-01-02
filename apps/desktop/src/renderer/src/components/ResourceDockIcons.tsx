// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import { StudioIcon } from './Icons'

export type DockIconTabId = 'media' | 'audio' | 'text' | 'fx' | 'transitions' | 'looks' | 'shapes' | 'generated'

const common = {
  width: 15,
  height: 15,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.45,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
}

/** 剪映专业版统一细线矢量资源坞页签图标 */
export const ResourceDockTabIcon: React.FC<{ id: DockIconTabId }> = ({ id }) => {
  switch (id) {
    case 'media':
      return (
        <svg {...common}>
          <rect x="2" y="2.6" width="12" height="10.8" rx="2" />
          <path d="M6.4 6L10.4 8L6.4 10V6Z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'audio':
      return (
        <svg {...common}>
          <path d="M6.5 11.8V4.2L13 3V10.6" />
          <circle cx="4.8" cy="11.8" r="1.7" />
          <circle cx="11.3" cy="10.6" r="1.7" />
        </svg>
      )
    case 'text':
      return (
        <svg {...common}>
          <path d="M3 3.5H13" />
          <path d="M8 3.5V12.8" />
          <path d="M5.8 12.8H10.2" />
        </svg>
      )
    case 'fx':
      return (
        <svg {...common}>
          <path d="M8 1.8L9.6 6.4L14.2 8L9.6 9.6L8 14.2L6.4 9.6L1.8 8L6.4 6.4L8 1.8Z" />
        </svg>
      )
    case 'transitions':
      return (
        <svg {...common}>
          <rect x="2" y="3.5" width="5.2" height="9" rx="1.2" />
          <rect x="8.8" y="3.5" width="5.2" height="9" rx="1.2" />
          <path d="M6 8H10" />
        </svg>
      )
    case 'looks':
      return (
        <svg {...common}>
          <circle cx="8" cy="5.6" r="3" />
          <circle cx="5.5" cy="10.2" r="3" />
          <circle cx="10.5" cy="10.2" r="3" />
        </svg>
      )
    case 'shapes':
      return (
        <svg {...common}>
          <circle cx="6.2" cy="6.2" r="3.2" />
          <rect x="7.5" y="7.5" width="6" height="6" rx="1.3" />
        </svg>
      )
    case 'generated':
      return <StudioIcon name="clapper" size={14} />
  }
}
