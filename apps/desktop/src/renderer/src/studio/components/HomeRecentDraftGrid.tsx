// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import { StudioIcon } from '../../components/Icons'
import type { StudioTranslationKey } from '../../i18nStudio'
import type { RecentProjectEntry } from '../studioTypes'

export interface HomeRecentDraftGridProps {
  recentProjects: RecentProjectEntry[]
  effectiveBusy: boolean
  recentRowRef: React.RefObject<HTMLDivElement | null>
  t: (key: StudioTranslationKey, vars?: Record<string, string | number>) => string
  onOpenRecentProject: (projectPath: string) => Promise<void>
}

export const HomeRecentDraftGrid: React.FC<HomeRecentDraftGridProps> = ({
  recentProjects,
  effectiveBusy,
  recentRowRef,
  t,
  onOpenRecentProject
}) => (
  <div className="home-recent-track-wrap">
    <div className="home-recent-row" ref={recentRowRef}>
      {recentProjects.map((entry) => (
        <div
          key={entry.id || entry.projectPath || entry.name}
          className="home-recent-card"
          data-testid={`recent-project-${entry.id}`}
        >
          <div
            className="dc-jy-draft-thumb"
            onClick={() => entry.projectPath && !effectiveBusy && void onOpenRecentProject(entry.projectPath)}
            style={{ cursor: entry.projectPath ? 'pointer' : 'default' }}
          >
            <StudioIcon name="clapper" size={24} />
            <span className="dc-jy-draft-thumb-badge mono">{entry.aspectRatio || '16:9'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="home-recent-name" title={entry.name}>{entry.name}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-dim)' }}>
            <span>{t('homeShotsCount', { count: entry.shotCount })}</span>
            <span>·</span>
            <span>{entry.updatedAt ? entry.updatedAt.slice(0, 16).replace('T', ' ') : t('homeJustNow')}</span>
          </div>
          <div className="home-recent-path" title={entry.projectPath || t('homeUnsavedHint')}>
            {entry.projectPath || t('homeUnsavedDraft')}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
            <button
              className="btn btn-xs"
              disabled={effectiveBusy || !entry.projectPath}
              onClick={() => entry.projectPath && void onOpenRecentProject(entry.projectPath)}
            >
              {entry.projectPath ? t('homeOpenArrow') : t('homeUnsavedTag')}
            </button>
          </div>
        </div>
      ))}
    </div>
  </div>
)
