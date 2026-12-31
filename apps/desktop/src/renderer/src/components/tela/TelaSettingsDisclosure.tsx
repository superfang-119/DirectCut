// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import React, { useEffect, useState } from 'react'

export interface TelaSettingsDisclosureProps {
  isZh: boolean
  testId: string
  title: string
  meta?: string
  defaultOpen?: boolean
  forceOpen?: boolean
  children: React.ReactNode
}

export const TelaSettingsDisclosure: React.FC<TelaSettingsDisclosureProps> = React.memo(({
  isZh,
  testId,
  title,
  meta,
  defaultOpen = false,
  forceOpen = false,
  children
}) => {
  const [open, setOpen] = useState(defaultOpen)

  useEffect(() => {
    if (forceOpen) setOpen(true)
  }, [forceOpen])

  return (
    <details
      className="settings-section tela-settings-disclosure"
      data-testid={testId}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="tela-settings-summary" data-testid={`${testId}-summary`}>
        <span className="section-label">{title}</span>
        {meta && <span className="tela-settings-summary-meta">{meta}</span>}
        <span className="tela-settings-summary-action">{open ? (isZh ? '收起' : 'Collapse') : isZh ? '展开' : 'Expand'}</span>
      </summary>
      <div className="tela-settings-disclosure-body">{children}</div>
    </details>
  )
})

TelaSettingsDisclosure.displayName = 'TelaSettingsDisclosure'
