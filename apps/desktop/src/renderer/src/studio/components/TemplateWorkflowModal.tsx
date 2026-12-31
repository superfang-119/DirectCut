// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useState } from 'react'
import type { StudioTemplateInfo } from '../studioTypes'
import { ModalShell } from '../../components/ui/ModalShell'
import { PromptTextarea, PromptTextInput } from '../../components/PromptInput'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { historyExampleBible } from '../../../../shared/historyFilmModel'

interface ValidationFinding { code: string; inputId?: string }

export const TemplateWorkflowModal: React.FC<{
  template: StudioTemplateInfo
  lang?: UILanguage
  onClose: () => void
  onConfirm: (inputs: Record<string, unknown>) => Promise<boolean | void>
}> = ({ template, lang, onClose, onConfirm }) => {
  const { t } = useStudioI18n(lang)
  const recipe = template.workflowRecipe!
  const [inputs, setInputs] = useState<Record<string, unknown>>({})
  const [errors, setErrors] = useState<ValidationFinding[]>([])
  const [warnings, setWarnings] = useState<ValidationFinding[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const defaults: Record<string, unknown> = { aspectRatio: template.aspectRatio }
    if (recipe.kind === 'ugc_15s') defaults.durationSec = 15
    if (recipe.kind === 'music_mv') Object.assign(defaults, { bpm: 120, durationSec: 32 })
    if (recipe.kind === 'product_hero') defaults.geometryLock = true
    if (recipe.kind === 'action_choreography') defaults.screenDirection = 'left_to_right'
    if (recipe.kind === 'anime_25d') defaults.lineStyleLock = 'Consistent cel-shaded linework, controlled flat color palette, no photorealistic drift'
    if (recipe.kind === 'history_film') Object.assign(defaults, {
      bibleJson: JSON.stringify(historyExampleBible(), null, 2),
      targetDurationSec: 60,
      musicCulture: 'minang',
      requirePilotApproval: true
    })
    setInputs(defaults)
    setErrors([])
    setWarnings([])
  }, [template.id, recipe.kind, template.aspectRatio])

  const validate = async () => {
    const result = await window.directStudio.callTool<{ ok?: boolean; errors?: ValidationFinding[]; warnings?: ValidationFinding[] }>('manage_templates', {
      action: 'validate_workflow', templateId: template.id, workflowInputs: inputs
    })
    const data = result.data || {}
    setErrors(data.errors || [])
    setWarnings(data.warnings || [])
    return result.ok && data.ok === true
  }

  const handleConfirm = async () => {
    setBusy(true)
    try {
      if (await validate()) await onConfirm(inputs)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalShell onClose={onClose} busy={busy} ariaLabel={t('workflowModalTitle')} data-testid="modal-template-workflow" sheetClassName="modal-card" sheetStyle={{ width: 'min(680px, 92vw)', maxHeight: '84vh', overflowY: 'auto' }}>
      <div className="panel-header">
        <span className="panel-title">{t('workflowModalTitle')} · {recipe.kind}</span>
        <button type="button" className="btn btn-xs" onClick={onClose}>{t('commonClose')}</button>
      </div>
      <div style={{ padding: 14, display: 'grid', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{recipe.steps.join(' → ')}</div>
        {recipe.requiredInputs.map((input) => (
          <label key={input.id} style={{ display: 'grid', gap: 5 }}>
            <span style={{ fontSize: 11 }}>{input.id}{input.required ? ' *' : ''} · {input.type}</span>
            {input.type === 'boolean' ? (
              <input type="checkbox" checked={Boolean(inputs[input.id])} onChange={(event) => setInputs((current) => ({ ...current, [input.id]: event.target.checked }))} data-testid={`workflow-input-${input.id}`} />
            ) : input.id === 'musicCulture' && recipe.kind === 'history_film' ? (
              <select className="select" value={String(inputs[input.id] || 'minang')} onChange={(event) => setInputs((current) => ({ ...current, [input.id]: event.target.value }))} data-testid={`workflow-input-${input.id}`}>
                <option value="jawa">Jawa</option><option value="sunda">Sunda</option><option value="minang">Minang</option>
              </select>
            ) : input.id === 'bibleJson' && recipe.kind === 'history_film' ? (
              <PromptTextarea rows={16} value={String(inputs[input.id] || '')} onChange={(value) => setInputs((current) => ({ ...current, [input.id]: value }))} lang={lang} data-testid={`workflow-input-${input.id}`} />
            ) : input.type === 'text' ? (
              <PromptTextInput value={String(inputs[input.id] || '')} onChange={(value) => setInputs((current) => ({ ...current, [input.id]: value }))} lang={lang} data-testid={`workflow-input-${input.id}`} />
            ) : (
              <input className="input" type={input.type === 'number' ? 'number' : 'text'} value={String(inputs[input.id] ?? '')} onChange={(event) => setInputs((current) => ({ ...current, [input.id]: input.type === 'number' ? Number(event.target.value) : event.target.value }))} data-testid={`workflow-input-${input.id}`} />
            )}
          </label>
        ))}
        {errors.map((finding, index) => <div key={`${finding.code}-${index}`} role="alert" style={{ color: 'var(--red)' }}>{finding.code}{finding.inputId ? ` · ${finding.inputId}` : ''}</div>)}
        {warnings.map((finding, index) => <div key={`${finding.code}-${index}`} style={{ color: 'var(--amber)' }}>{finding.code}</div>)}
        <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('workflowDeliveryLabel')}: {recipe.deliveryPresets.join(' · ')}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-xs" disabled={busy} data-testid="btn-workflow-validate" onClick={() => void validate()}>{t('workflowValidate')}</button>
          <button type="button" className="btn btn-xs dc-canvas-hub-btn" disabled={busy} data-testid="btn-workflow-confirm" onClick={() => void handleConfirm()}>{t('workflowConfirm')}</button>
        </div>
      </div>
    </ModalShell>
  )
}
