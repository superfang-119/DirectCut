// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import type { StudioTemplateInfo } from '../studioTypes'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { PromptTextInput } from '../../components/PromptInput'
import { ModalShell } from '../../components/ui/ModalShell'
import { TemplateWorkflowModal } from './TemplateWorkflowModal'
import '../styles/studio-workbenches-a.css'

export interface TemplateDetailModalProps {
  lang?: UILanguage
  template: StudioTemplateInfo | null
  allTemplates?: StudioTemplateInfo[]
  busy: boolean
  onClose: () => void
  onSelectTemplate?: (tpl: StudioTemplateInfo) => void
  onRemix: (template: StudioTemplateInfo, projectName: string, targetMode: 'canvas' | 'video', remixPremise?: string, workflowInputs?: Record<string, unknown>) => Promise<boolean>
  onExportJson: (template: StudioTemplateInfo) => Promise<void>
  onDeleteCustom?: (template: StudioTemplateInfo) => Promise<void>
}

const CATEGORY_LABEL_KEYS: Record<string, StudioTranslationKey> = {
  'short-drama': 'homeCatShortDrama',
  'comic-drama': 'homeCatComicDrama',
  'music-mv': 'homeCatMusicMv',
  commercial: 'homeCatCommercial',
  'motion-ref': 'homeCatMotionRef',
  director3d: 'homeCatDirector3d',
  'ab-test': 'homeCatAbTest',
  custom: 'homeCatCustom'
}

export const TemplateDetailModal: React.FC<TemplateDetailModalProps> = ({
  lang,
  template,
  allTemplates = [],
  busy,
  onClose,
  onSelectTemplate,
  onRemix,
  onExportJson,
  onDeleteCustom
}) => {
  const { lang: activeLang, t } = useStudioI18n(lang)
  const [projectName, setProjectName] = useState('')
  const [remixPremise, setRemixPremise] = useState('')
  const [targetMode, setTargetMode] = useState<'canvas' | 'video'>('canvas')
  const [detailTab, setDetailTab] = useState<'workflow' | 'premise'>('workflow')
  const [workflowOpen, setWorkflowOpen] = useState(false)

  useEffect(() => {
    if (!template) return
    setProjectName(t('tplModalDefaultProjectName', { name: template.name }))
    setRemixPremise('')
    setTargetMode(template.category === 'director3d' ? 'canvas' : 'canvas')
    setDetailTab('workflow')
    setWorkflowOpen(false)
  }, [template?.id, activeLang])

  const relatedTemplates = useMemo(() => {
    if (!template) return []
    return allTemplates
      .filter((item) => item.id !== template.id && (item.category === template.category || item.aspectRatio === template.aspectRatio))
      .slice(0, 4)
  }, [allTemplates, template])

  if (!template) return null

  const categoryLabel = CATEGORY_LABEL_KEYS[template.category]
    ? t(CATEGORY_LABEL_KEYS[template.category])
    : template.category

  const gradient = template.posterGradient || 'linear-gradient(135deg, #1b2838 0%, #3a4f6d 55%, #ff4a1c 100%)'
  const accent = template.posterAccent || '#ff4a1c'
  const isPortrait = template.aspectRatio === '9:16' || template.aspectRatio === '3:4' || template.aspectRatio === '2:3'
  const isCustom = template.builtin === false || template.category === 'custom'
  const highlights = template.workflowHighlights && template.workflowHighlights.length > 0
    ? template.workflowHighlights
    : [
        t('tplModalDefaultWf1'),
        t('tplModalDefaultWf2', { count: template.shotCount }),
        t('tplModalDefaultWf3')
      ]

  return (
    <ModalShell
      onClose={onClose}
      busy={busy}
      ariaLabel={template.name}
      data-testid="modal-template-detail"
      sheetClassName="modal-card tpl-modal-card"
    >
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span className="panel-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <StudioIcon name="clapper" size={14} /> {template.name}
            </span>
            {template.badge && (
              <span className="wb-pill accent">{template.badge}</span>
            )}
            {isCustom && (
              <span className="wb-pill purple">{t('tplModalCustomBadge')}</span>
            )}
          </div>
          <button
            className="btn btn-xs"
            onClick={onClose}
            data-testid="btn-template-detail-close"
            title={t('tplModalCloseTitle')}
          >
            {t('commonClose')}
          </button>
        </div>

        <div className="modal-body">
          <div className="tpl-modal-split">
            <div className="tpl-modal-stage">
              <div className="tpl-modal-stage-backdrop" style={{ background: gradient }} />
              <div
                className={`tpl-modal-poster ${isPortrait ? 'portrait' : ''}`}
                style={{ background: gradient }}
              >
                <div className="tpl-poster-top">
                  <span className="tpl-poster-badge" style={{ borderColor: accent }}>
                    {template.posterTag || categoryLabel}
                  </span>
                  <span className="tpl-poster-badge">
                    {template.aspectRatio} · {template.resolution}
                  </span>
                </div>
                <div style={{ margin: '12px 0' }}>
                  <div style={{ fontSize: 11, opacity: 0.85, marginBottom: 4 }}>
                    {template.author || t('tplModalAuthorFallback')}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, lineHeight: 1.3 }}>
                    {template.name}
                  </div>
                </div>
                <div className="tpl-poster-bottom">
                  <span className="tpl-poster-badge">{t('tplModalShotScriptCount', { count: template.shotCount })}</span>
                  <span className="tpl-poster-badge">{template.estTimeHint || t('tplModalEstTimeFallback')}</span>
                </div>
              </div>
            </div>

            <div className="tpl-modal-inspector">
              <div className="tpl-modal-meta-grid">
                <div className="tpl-modal-meta-item">
                  <div className="tpl-modal-meta-k">{t('tplModalMetaRatioRes')}</div>
                  <div className="tpl-modal-meta-v">{template.aspectRatio} · {template.resolution}</div>
                </div>
                <div className="tpl-modal-meta-item">
                  <div className="tpl-modal-meta-k">{t('tplModalMetaStructure')}</div>
                  <div className="tpl-modal-meta-v">{t('tplModalShotProjectCount', { count: template.shotCount })}</div>
                </div>
                <div className="tpl-modal-meta-item">
                  <div className="tpl-modal-meta-k">{t('tplModalMetaEstRender')}</div>
                  <div className="tpl-modal-meta-v">{template.estTimeHint || t('tplModalEstShortFallback')}</div>
                </div>
                <div className="tpl-modal-meta-item">
                  <div className="tpl-modal-meta-k">{t('tplModalMetaCategory')}</div>
                  <div className="tpl-modal-meta-v">{categoryLabel}</div>
                </div>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.6 }}>
                {template.description}
              </div>

              {template.tags.length > 0 && (
                <div className="tpl-tag-row" data-testid="template-detail-tags" aria-label={t('uxsaTplModalTags')}>
                  {template.tags.map((tag) => (
                    <span key={tag} className="tpl-tag">#{tag}</span>
                  ))}
                </div>
              )}

              <div className="field" style={{ marginBottom: 4 }}>
                <label className="field-label">{t('tplModalFieldProjectName')}</label>
                <input
                  className="input"
                  data-testid="input-template-project-name"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={t('tplModalFieldProjectNamePh')}
                />
              </div>

              <div className="field" style={{ marginBottom: 6 }}>
                <label className="field-label">{t('tplModalFieldTargetWorkspace')}</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`tab-chip ${targetMode === 'canvas' ? 'active' : ''}`}
                    onClick={() => setTargetMode('canvas')}
                  >
                    <StudioIcon name="graph" size={12} /> {t('tplModalTargetCanvas')}
                  </button>
                  <button
                    type="button"
                    className={`tab-chip ${targetMode === 'video' ? 'active' : ''}`}
                    onClick={() => setTargetMode('video')}
                  >
                    <StudioIcon name="clapper" size={12} /> {t('tplModalTargetVideo')}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 600 }}>
                  {t('tplModalRemixPremiseLabel')}
                </label>
                <PromptTextInput
                  className="input"
                  data-testid="input-template-remix-premise"
                  value={remixPremise}
                  lang={lang}
                  onChange={setRemixPremise}
                  placeholder={t('tplModalRemixPremisePlaceholder')}
                />
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                <button
                  className="btn btn-accent"
                  style={{ flex: 1 }}
                  data-testid="btn-template-remix"
                  disabled={busy}
                  onClick={() => {
                    if (template.workflowRecipe) setWorkflowOpen(true)
                    else void onRemix(template, projectName.trim() || template.name, targetMode)
                  }}
                >
                  <StudioIcon name="bolt" size={13} /> {t('tplModalBtnRemix')}
                </button>
                {remixPremise.trim().length > 0 && (
                  <button
                    className="btn"
                    data-testid="btn-template-remix-apply"
                    disabled={busy}
                    onClick={() => void onRemix(template, projectName.trim() || template.name, targetMode, remixPremise.trim())}
                  >
                    <StudioIcon name="spark" size={13} /> {t('tplModalBtnRemixApply')}
                  </button>
                )}
                <button
                  className="btn"
                  data-testid="btn-template-export-json"
                  disabled={busy}
                  onClick={() => void onExportJson(template)}
                >
                  {t('tplModalBtnExportJson')}
                </button>
                {isCustom && onDeleteCustom && (
                  <button
                    className="btn"
                    style={{ borderColor: 'rgba(239, 68, 68, 0.5)', color: 'var(--red)' }}
                    data-testid="btn-template-delete"
                    disabled={busy}
                    onClick={() => void onDeleteCustom(template)}
                  >
                    {t('tplModalBtnDelete')}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="tab-row" style={{ paddingLeft: 0, paddingRight: 0, marginBottom: 10 }}>
            <button
              className={`tab-chip ${detailTab === 'workflow' ? 'active' : ''}`}
              onClick={() => setDetailTab('workflow')}
            >
              {t('tplModalTabWorkflow', { count: highlights.length })}
            </button>
            <button
              className={`tab-chip ${detailTab === 'premise' ? 'active' : ''}`}
              onClick={() => setDetailTab('premise')}
            >
              {t('uxsaTplModalTabPremise')}
            </button>
          </div>

          {detailTab === 'workflow' ? (
            <div className="tpl-workflow-strip" style={{ padding: '10px 12px', marginBottom: 12 }}>
              {highlights.map((step, idx) => (
                <React.Fragment key={idx}>
                  <span className="tpl-wf-step" style={{ padding: '4px 9px', fontSize: 11 }}>
                    {idx + 1}. {step}
                  </span>
                  {idx < highlights.length - 1 && <span className="tpl-wf-arrow">→</span>}
                </React.Fragment>
              ))}
            </div>
          ) : (
            <div className="tpl-modal-premise">
              <div style={{ fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
                {t('tplModalPremiseHeading')}
              </div>
              <div>{template.samplePremise || template.description}</div>
            </div>
          )}

          {relatedTemplates.length > 0 && onSelectTemplate && (
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 8 }}>
                {t('tplModalRelatedHeading')}
              </div>
              <div className="tpl-related-grid">
                {relatedTemplates.map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    className="tpl-related-card"
                    onClick={() => onSelectTemplate(rel)}
                  >
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                      {rel.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                      {t('tplModalRelatedMeta', { ratio: rel.aspectRatio, res: rel.resolution, count: rel.shotCount })}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {workflowOpen && template.workflowRecipe && (
          <TemplateWorkflowModal
            template={template}
            lang={lang}
            onClose={() => setWorkflowOpen(false)}
            onConfirm={async (workflowInputs) => {
              const accepted = await onRemix(template, projectName.trim() || template.name, targetMode, undefined, workflowInputs)
              if (accepted) setWorkflowOpen(false)
            }}
          />
        )}
    </ModalShell>
  )
}
