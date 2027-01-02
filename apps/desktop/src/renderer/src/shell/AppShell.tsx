// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useState } from 'react'
import { readBrandStorage, writeBrandStorage } from '../../../shared/brand'
import { StudioIcon } from '../components/Icons'
import { NotificationCenter, type NotificationCenterProps } from './NotificationCenter'
import { StageRail, type StageRailProps } from './StageRail'
import { StatusBar, type StatusBarProps } from './StatusBar'
import { TitleBar, type TitleBarProps } from './TitleBar'

export interface ShellActionToast {
  id: string
  message: string
  actionLabel: string
  actionTestId?: string
  onAction: () => void
  onDismiss: () => void
}

export interface AppShellProps {
  titleBar: TitleBarProps
  stageRail: StageRailProps
  statusBar: StatusBarProps
  notificationCenter: NotificationCenterProps
  actionToast?: ShellActionToast | null
  onDragOver?: React.DragEventHandler<HTMLDivElement>
  onDragLeave?: React.DragEventHandler<HTMLDivElement>
  onDrop?: React.DragEventHandler<HTMLDivElement>
  children: React.ReactNode
}

export const AppShell: React.FC<AppShellProps> = ({
  titleBar,
  stageRail,
  statusBar,
  notificationCenter,
  actionToast,
  onDragOver,
  onDragLeave,
  onDrop,
  children
}) => {
  const stageToken = `${titleBar.activeStage}:${titleBar.activeSubMode}`
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => readBrandStorage('directcut.stageRailCollapsed.v1') === '1')
  const toggleRailCollapsed = (): void => {
    setRailCollapsed((prev) => {
      const next = !prev
      writeBrandStorage('directcut.stageRailCollapsed.v1', next ? '1' : '0')
      return next
    })
  }
  const [stageTransition, setStageTransition] = useState<{ token: string; phase: number }>({
    token: stageToken,
    phase: 0
  })

  if (stageTransition.token !== stageToken) {
    setStageTransition({ token: stageToken, phase: stageTransition.phase + 1 })
  }

  const stageAnimClass =
    stageTransition.phase === 0
      ? ''
      : stageTransition.phase % 2 === 1
        ? ' dc-stage-enter-a'
        : ' dc-stage-enter-b'

  return (
    <div
      className={`dc-app-shell${railCollapsed ? ' is-rail-collapsed' : ''}`}
      data-testid="dc-app-shell"
      data-rail-collapsed={railCollapsed ? '1' : '0'}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <TitleBar {...titleBar} railCollapsed={railCollapsed} onToggleRailCollapsed={toggleRailCollapsed} />
      <div className="dc-shell-body">
        <StageRail {...stageRail} />
        <main className="dc-stage-workspace" data-testid="shell-stage-workspace">
          <div
            className={`dc-stage-transition-host${stageAnimClass}`}
            data-active-stage={titleBar.activeStage}
            data-active-submode={titleBar.activeSubMode}
          >
            {children}
          </div>
        </main>
      </div>
      <StatusBar {...statusBar} />
      <NotificationCenter {...notificationCenter} />
      {actionToast && (
        <div
          className="dc-shell-action-toast"
          role="status"
          aria-live="polite"
          data-testid="shell-action-toast"
        >
          <span className="dc-shell-toast-icon" aria-hidden="true">
            <StudioIcon name="scissors" size={12} />
          </span>
          <span className="dc-shell-toast-msg" title={actionToast.message}>
            {actionToast.message}
          </span>
          <button
            type="button"
            className="pill-btn prominent dc-shell-action-toast-btn"
            data-testid={actionToast.actionTestId || 'btn-toast-action'}
            onClick={() => {
              actionToast.onAction()
              actionToast.onDismiss()
            }}
          >
            {actionToast.actionLabel}
          </button>
          <button
            type="button"
            className="dc-shell-toast-close"
            onClick={actionToast.onDismiss}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}
    </div>
  )
}
