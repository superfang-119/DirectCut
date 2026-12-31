// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import {
  getCaseLibraryBridge,
  pickLocalizedCaseText,
  type CaseLibraryCategory,
  type CaseLibraryItem
} from '../types/caseLibrary'
import { SparkIcon } from './Icons'
import { ModalShell } from './ui/ModalShell'

interface CaseLibraryModalProps {
  language: AppLanguage
  loadingCaseId: string | null
  loadingMode: 'direct' | 'animated' | null
  onLoadCase: (item: CaseLibraryItem, mode: 'direct' | 'animated') => void
  onImportDemoPack: () => void
  onClose: () => void
}

function formatDurationBadge(sec: number, fps: number): string {
  const s = Math.max(0, sec)
  const label = s >= 60
    ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
    : `${s.toFixed(1)}s`
  return `${label} · ${Math.round(fps || 30)}fps`
}

export const CaseLibraryModal: React.FC<CaseLibraryModalProps> = ({
  language,
  loadingCaseId,
  loadingMode,
  onLoadCase,
  onImportDemoPack,
  onClose
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const [items, setItems] = useState<CaseLibraryItem[]>([])
  const [fetching, setFetching] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | CaseLibraryCategory>('all')
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({})

  useEffect(() => {
    let alive = true
    const bridge = getCaseLibraryBridge()
    if (!bridge?.listCaseLibrary) {
      setFetching(false)
      setErrorMsg(ex.casesEmpty)
      return
    }
    setFetching(true)
    setErrorMsg('')
    void bridge
      .listCaseLibrary()
      .then((list) => {
        if (!alive) return
        setItems(Array.isArray(list) ? list : [])
        setFetching(false)
      })
      .catch((err) => {
        if (!alive) return
        setErrorMsg(err instanceof Error ? err.message : ex.casesLoadFailed)
        setFetching(false)
      })
    return () => {
      alive = false
    }
  }, [ex.casesEmpty, ex.casesLoadFailed])

  const isBusy = Boolean(loadingCaseId)

  const categoryLabels = useMemo<Record<'all' | CaseLibraryCategory, string>>(
    () => ({
      all: ex.casesAllFilter,
      shorts: ex.casesCategoryShorts,
      cinema: ex.casesCategoryCinema,
      montage: ex.casesCategoryMontage,
      podcast: ex.casesCategoryPodcast,
      hdr: ex.casesCategoryHdr
    }),
    [
      ex.casesAllFilter,
      ex.casesCategoryCinema,
      ex.casesCategoryHdr,
      ex.casesCategoryMontage,
      ex.casesCategoryPodcast,
      ex.casesCategoryShorts
    ]
  )

  const availableCategories = useMemo<Array<'all' | CaseLibraryCategory>>(() => {
    const present = new Set<CaseLibraryCategory>(items.map((i) => i.category))
    const order: CaseLibraryCategory[] = ['shorts', 'cinema', 'montage', 'podcast', 'hdr']
    return ['all', ...order.filter((c) => present.has(c))]
  }, [items])

  const filteredItems = useMemo(() => {
    if (categoryFilter === 'all') return items
    return items.filter((item) => item.category === categoryFilter)
  }, [items, categoryFilter])

  return (
    <ModalShell
      onClose={onClose}
      busy={isBusy}
      ariaLabel={ex.casesModalTitle}
      data-testid="case-library-modal"
      sheetClassName="modal-sheet case-library-modal"
    >
        <div className="case-library-header">
          <div className="case-library-heading">
            <div className="case-library-title-row">
              <SparkIcon />
              <h2 className="case-library-title">{ex.casesModalTitle}</h2>
              {items.length > 0 && (
                <span className="case-count-pill mono">{items.length}</span>
              )}
            </div>
            <p className="case-library-subtitle">{ex.casesModalSubtitle}</p>
          </div>
          <button
            type="button"
            className="tool-btn"
            onClick={onClose}
            title="Esc"
            style={{ padding: '0 8px', height: 26 }}
          >
            ✕
          </button>
        </div>

        {items.length > 0 && (
          <div className="case-filter-row">
            {availableCategories.map((cat) => {
              const count = cat === 'all' ? items.length : items.filter((i) => i.category === cat).length
              return (
                <button
                  key={cat}
                  type="button"
                  className={`case-filter-pill ${categoryFilter === cat ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  <span>{categoryLabels[cat]}</span>
                  <span className="mono case-filter-count">{count}</span>
                </button>
              )
            })}
          </div>
        )}

        <div className="case-library-body">
          {fetching ? (
            <div className="case-library-empty">{ex.casesLoading}</div>
          ) : errorMsg ? (
            <div className="case-library-empty">{errorMsg}</div>
          ) : filteredItems.length === 0 ? (
            <div className="case-library-empty">{ex.casesEmpty}</div>
          ) : (
            <div className="case-grid">
              {filteredItems.map((item) => {
                const title = pickLocalizedCaseText(item.title, language, item.id)
                const subtitle = pickLocalizedCaseText(item.subtitle, language, '')
                const isCardLoading = loadingCaseId === item.id
                const isHdr = item.category === 'hdr' || /hdr|10-bit|hlg|pq/i.test(item.recommendedExport)
                const selectedVariantId = selectedVariants[item.id] || item.variants?.[0]?.id || ''

                return (
                  <article key={item.id} className="case-card" title={item.prompt || title}>
                    <div className="case-thumb-wrap">
                      {item.thumbDataUrl ? (
                        <img
                          className="case-thumb-img"
                          src={item.thumbDataUrl}
                          alt={title}
                          draggable={false}
                        />
                      ) : (
                        <div className="case-thumb-fallback" />
                      )}
                      <div className="case-badges-tl">
                        <span className="case-badge mono">{item.aspect}</span>
                        {isHdr && <span className="case-badge case-badge-hdr mono">HDR</span>}
                      </div>
                      <span className="case-badge case-badge-tr mono">
                        {formatDurationBadge(item.durationSec, item.fps)}
                      </span>
                    </div>

                    <div className="case-card-content">
                      <div className="case-card-head">
                        <h3 className="case-card-title">{title}</h3>
                        <span className="case-author-pill mono" title={item.author}>
                          {item.author}
                        </span>
                      </div>

                      <p className="case-card-desc">{subtitle}</p>

                      {item.highlights && item.highlights.length > 0 && (
                        <div className="case-highlights">
                          {item.highlights.slice(0, 5).map((tag) => (
                            <span key={tag} className="case-highlight-tag mono">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="case-meta-line mono">
                        <span>
                          {item.clipCount} {ex.casesClipsLabel} · {item.assetCount} {ex.casesAssetsLabel}
                        </span>
                        <span className="case-export-spec" title={item.recommendedExport}>
                          {ex.casesExportHint}: {item.recommendedExport}
                        </span>
                      </div>

                      {item.variants && item.variants.length > 0 && (
                        <select
                          className="select case-variant-select"
                          data-testid="case-variant-select"
                          data-case-id={item.id}
                          aria-label={language === 'zh-CN' ? '选择输出变体' : 'Output variant'}
                          value={selectedVariantId}
                          disabled={isBusy}
                          onChange={(event) => setSelectedVariants((prev) => ({ ...prev, [item.id]: event.target.value }))}
                        >
                          {item.variants.map((variant) => (
                            <option key={variant.id} value={variant.id}>{variant.label}</option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="case-card-actions">
                      <button
                        type="button"
                        className="pill-btn case-action-btn"
                        disabled={isBusy}
                        onClick={() => onLoadCase({ ...item, selectedVariantId }, 'direct')}
                      >
                        {isCardLoading && loadingMode === 'direct' ? '...' : ex.casesOpenDirect}
                      </button>
                      {item.source !== 'tela' && (
                        <button
                          type="button"
                          className="pill-btn prominent case-action-btn case-action-magic"
                          disabled={isBusy}
                          onClick={() => onLoadCase({ ...item, selectedVariantId }, 'animated')}
                        >
                          <SparkIcon />
                          <span>
                            {isCardLoading && loadingMode === 'animated' ? '...' : ex.casesPlayMagicShow}
                          </span>
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>

        <div className="case-library-footer">
          <span className="case-footer-hint mono">{ex.casesFooterHint}</span>
          <div className="case-footer-actions">
            <button
              type="button"
              className="tool-btn"
              disabled={isBusy}
              onClick={() => {
                onClose()
                onImportDemoPack()
              }}
            >
              {ex.casesImportBasicDemo}
            </button>
            <button type="button" className="pill-btn" onClick={onClose}>
              {tr.close}
            </button>
          </div>
        </div>
    </ModalShell>
  )
}
