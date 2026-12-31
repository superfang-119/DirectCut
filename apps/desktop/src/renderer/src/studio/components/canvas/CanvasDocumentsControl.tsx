// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useState } from 'react'
import { StudioIcon } from '../../../components/Icons'
import { useStudioI18n } from '../../../i18nStudio'

interface DocSummary {
  id: string
  name: string
  nodeCount?: number
}

export interface CanvasDocumentsControlProps {
  graphRevision?: number
  onChanged?: () => Promise<void> | void
  onOpenScriptBreakdown?: () => void
}

export const CanvasDocumentsControl: React.FC<CanvasDocumentsControlProps> = ({ graphRevision, onChanged, onOpenScriptBreakdown }) => {
  const { t } = useStudioI18n()
  const [docs, setDocs] = useState<DocSummary[]>([])
  const [activeDocId, setActiveDocId] = useState('')
  const [busy, setBusy] = useState(false)

  const reloadList = useCallback(async () => {
    try {
      const r = await window.directStudio?.callTool('manage_canvas_documents', { action: 'list' })
      const data = (r as { data?: { docs?: DocSummary[]; activeDocId?: string } } | null)?.data
      if (data && Array.isArray(data.docs)) {
        setDocs(data.docs)
        if (data.activeDocId) setActiveDocId(data.activeDocId)
      }
    } catch {
      // Ignore transient bridge errors.
    }
  }, [])

  useEffect(() => {
    void reloadList()
  }, [reloadList, graphRevision])

  const handleSwitch = async (docId: string) => {
    if (!docId || docId === activeDocId || busy) return
    setBusy(true)
    try {
      await window.directStudio?.callTool('manage_canvas_documents', { action: 'switch', docId })
      setActiveDocId(docId)
      await onChanged?.()
      await reloadList()
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = async () => {
    if (busy) return
    setBusy(true)
    try {
      const nextIdx = docs.length + 1
      await window.directStudio?.callTool('manage_canvas_documents', {
        action: 'create',
        name: `${t('cvDocLabel')} ${nextIdx}`,
        cloneCurrent: false,
        switchTo: true
      })
      await onChanged?.()
      await reloadList()
    } finally {
      setBusy(false)
    }
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <select
        className="select"
        data-testid="canvas-doc-select"
        aria-label={t('cvDocLabel')}
        title={t('cvDocLabel')}
        style={{ height: 24, fontSize: 10.5, padding: '1px 5px', width: 'auto', maxWidth: 132 }}
        value={activeDocId}
        disabled={busy}
        onChange={(e) => void handleSwitch(e.target.value)}
      >
        {docs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        {docs.length === 0 && activeDocId && <option value={activeDocId}>{activeDocId}</option>}
      </select>
      {onOpenScriptBreakdown && (
        <button type="button" className="tool-btn" data-testid="btn-canvas-script-breakdown" title={t('scriptBreakdownTitle')} onClick={onOpenScriptBreakdown}>
          <StudioIcon name="layers" size={11} />
        </button>
      )}
      <button
        type="button"
        className="tool-btn"
        data-testid="btn-canvas-doc-create"
        title={t('cvDocCreateBtn')}
        disabled={busy}
        onClick={() => void handleCreate()}
      >
        <StudioIcon name="plus" size={11} />
      </button>
    </span>
  )
}
