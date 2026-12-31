// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useState } from 'react'
import {
  buildTelaCudaRecommendation,
  type EngineStatusSnapshot,
  type TelaCudaVariant,
  type TelaVersionEntry,
  type TelaVersionListItem
} from '../../../../shared/telaEngineTypes'
import type { TelaInstallVersionRequest } from '../../../../shared/telaIpcTypes'
import { StudioIcon } from '../Icons'
import { formatBytesHuman, formatDateShort, sourceLabel } from './telaSettingsHelpers'
import { TelaResidencyCard } from './TelaResidencyCard'
import { TelaSettingsDisclosure } from './TelaSettingsDisclosure'

export interface TelaVersionsSubTabProps {
  isZh: boolean
  status: EngineStatusSnapshot | null
  versions: TelaVersionListItem[]
  loading: boolean
  refreshingRemote: boolean
  versionBusyKey: string | null
  licenseConfirmNode: React.ReactNode
  onRefreshLocal: () => void
  onRefreshCatalog: () => void
  onAdoptExe: () => void
  onInstallVersion: (req: TelaInstallVersionRequest) => void
  onActivateVersion: (idOrTag: string) => void
  onUninstallVersion: (entry: TelaVersionEntry) => Promise<boolean>
}

export const TelaVersionsSubTab: React.FC<TelaVersionsSubTabProps> = React.memo(({
  isZh,
  status,
  versions,
  loading,
  refreshingRemote,
  versionBusyKey,
  licenseConfirmNode,
  onRefreshLocal,
  onRefreshCatalog,
  onAdoptExe,
  onInstallVersion,
  onActivateVersion,
  onUninstallVersion
}) => {
  const [cudaVariant, setCudaVariant] = useState<TelaCudaVariant>('auto')
  const [includeW4a4, setIncludeW4a4] = useState(false)
  const [uninstallConfirmId, setUninstallConfirmId] = useState<string | null>(null)

  const handleConfirmUninstall = useCallback(
    async (entry: TelaVersionEntry) => {
      const ok = await onUninstallVersion(entry)
      if (ok) setUninstallConfirmId(null)
    },
    [onUninstallVersion]
  )

  const installedList = status?.installedVersions ?? []
  const activeId = status?.activeVersion?.id ?? null
  const hostCudaRec =
    status?.cudaRecommendation ?? buildTelaCudaRecommendation({})
  const mergedIds = new Set(
    versions.map((v) => v.installedEntry?.id).filter((id): id is string => Boolean(id))
  )
  const rows: Array<{ key: string; release: TelaVersionListItem | null; entry: TelaVersionEntry | null }> = [
    ...versions.map((ver) => ({ key: `rel:${ver.version}`, release: ver, entry: ver.installedEntry ?? null })),
    ...installedList
      .filter((entry) => !mergedIds.has(entry.id))
      .map((entry) => ({ key: `inst:${entry.id}`, release: null, entry }))
  ]

  const badgeStyle = (tone: 'green' | 'neutral' | 'accent' | 'amber'): React.CSSProperties => ({
    fontSize: 11,
    padding: '1px 7px',
    borderRadius: 999,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    ...(tone === 'green'
      ? { background: 'var(--green-soft, var(--accent-soft))', color: 'var(--green)' }
      : tone === 'accent'
        ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
        : tone === 'amber'
          ? { background: 'var(--raised)', border: '1px solid var(--amber)', color: 'var(--amber)' }
          : { background: 'var(--raised)', border: '1px solid var(--stroke)', color: 'var(--text-dim)' })
  })
  const metaStyle: React.CSSProperties = {
    fontSize: 11,
    padding: '1px 6px',
    borderRadius: 4,
    background: 'var(--raised)',
    border: '1px solid var(--stroke)',
    color: 'var(--text-dim)'
  }

  return (
    <>
      {/* 当前状态总览 */}
      <div className="settings-section" style={{ gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                background: status?.configured
                  ? status.meetsMinVersion
                    ? 'var(--green)'
                    : 'var(--amber)'
                  : 'var(--text-faint)'
              }}
            />
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {status?.configured
                ? isZh
                  ? `Tela 已配置 (${status.activeVersion ? `v${status.activeVersion.version}` : 'External'})`
                  : `Tela Configured (${status.activeVersion ? `v${status.activeVersion.version}` : 'External'})`
                : isZh
                  ? '尚未配置 Tela 引擎'
                  : 'Tela Engine Not Configured'}
            </span>
            {status?.configured && !status.meetsMinVersion && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: '1px 7px',
                  borderRadius: 999,
                  background: 'var(--amber-soft, var(--accent-soft))',
                  color: 'var(--amber)',
                  border: '1px solid var(--amber)'
                }}
              >
                {isZh ? `低于最低要求 v${status.minTelaVersion}` : `Below Min v${status.minTelaVersion}`}
              </span>
            )}
            {status?.updateAvailable && (
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  padding: '1px 7px',
                  borderRadius: 999,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  border: '1px solid var(--accent)'
                }}
              >
                {isZh ? `有新版本 v${status.latestVersion}` : `Update v${status.latestVersion}`}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="tool-btn"
              disabled={loading}
              onClick={onRefreshLocal}
              style={{ height: 26, padding: '0 9px', gap: 5 }}
            >
              <StudioIcon name="refresh" size={12} />
              <span>{isZh ? '刷新检测' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              className="tool-btn"
              disabled={refreshingRemote}
              onClick={onRefreshCatalog}
              style={{ height: 26, padding: '0 9px', gap: 5 }}
            >
              <StudioIcon name="globe" size={12} />
              <span>
                {refreshingRemote
                  ? isZh
                    ? '正在联网刷新...'
                    : 'Refreshing...'
                  : isZh
                    ? '联网刷新清单'
                    : 'Refresh Catalog Online'}
              </span>
            </button>
            <button
              type="button"
              className="pill-btn"
              disabled={versionBusyKey === 'adopt'}
              onClick={onAdoptExe}
            >
              <StudioIcon name="folder" size={12} />
              <span>{isZh ? '接管已有 tela.exe' : 'Adopt tela.exe'}</span>
            </button>
          </div>
        </div>

        {status && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 8
            }}
          >
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '当前激活版本 / 最低要求' : 'Active / Minimum Version'}
              </div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 600, marginTop: 2 }}>
                {status.activeVersion ? `v${status.activeVersion.version}` : '--'}
                <span style={{ color: 'var(--text-faint)', fontWeight: 400 }}>
                  {' '}
                  / ≥ v{status.minTelaVersion}
                </span>
              </div>
            </div>
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '解析来源' : 'Resolved Source'}
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, marginTop: 2 }}>
                {sourceLabel(status.telaExeSource, isZh)}
              </div>
            </div>
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '显卡推荐量化变体' : 'Recommended Quant Variant'}
              </div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', marginTop: 2 }}>
                {status.recommendedQuant}
              </div>
            </div>
          </div>
        )}

        {status?.telaExeResolved && (
          <div
            className="mono"
            style={{
              fontSize: 11,
              color: 'var(--text-dim)',
              padding: '6px 9px',
              borderRadius: 6,
              background: 'var(--field)',
              border: '1px solid var(--hairline)',
              wordBreak: 'break-all'
            }}
          >
            {status.telaExeResolved}
          </div>
        )}
      </div>

      {licenseConfirmNode}

      {/* Tela 版本：「已安装版本」与「可安装发行版」合并为单一列表 */}
      <div className="settings-section" style={{ gap: 9 }} data-testid="tela-version-list">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh ? `Tela 版本 (${rows.length})` : `Tela Versions (${rows.length})`}
          </div>
        </div>

        <TelaSettingsDisclosure
            isZh={isZh}
            testId="tela-install-options"
            title={isZh ? '安装选项' : 'Install Options'}
            meta={`CUDA ${cudaVariant === 'auto' ? `auto · ${hostCudaRec.variant}` : cudaVariant}${includeW4a4 ? ' · W4A4' : ''}`}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-dim)' }}>
              <span>CUDA</span>
              <select
                className="inspector-select mono"
                data-testid="tela-cuda-variant-select"
                value={cudaVariant}
                onChange={(e) => setCudaVariant(e.target.value as TelaCudaVariant)}
              >
                <option value="auto">
                  auto ({isZh ? `推荐 ${hostCudaRec.variant}` : `rec ${hostCudaRec.variant}`})
                </option>
                <option value="cu128">cu128 (R570+)</option>
                <option value="cu134">cu134 (R580+ L2)</option>
              </select>
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 12,
                color: 'var(--text-dim)',
                cursor: 'pointer'
              }}
            >
              <input
                type="checkbox"
                checked={includeW4a4}
                onChange={(e) => setIncludeW4a4(e.target.checked)}
                style={{ accentColor: 'var(--accent)' }}
              />
              <span>{isZh ? '包含 W4A4 DLL' : 'Include W4A4 DLL'}</span>
            </label>
          </div>

        <div
          data-testid="tela-cuda-recommendation"
          style={{
            padding: '8px 11px',
            borderRadius: 7,
            background: 'var(--field)',
            border: `1px solid ${hostCudaRec.driverTooOldForCu128 ? 'var(--amber)' : 'var(--stroke)'}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 4
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
            <span style={{ fontWeight: 600 }}>
              {isZh ? '显卡驱动与 CUDA 构建推荐' : 'Driver-based CUDA Build Recommendation'}
            </span>
            <span className="mono" style={metaStyle}>
              {hostCudaRec.driverVersion
                ? isZh
                  ? `驱动 ${hostCudaRec.driverVersion}`
                  : `Driver ${hostCudaRec.driverVersion}`
                : isZh
                  ? '驱动未识别'
                  : 'Driver unknown'}
            </span>
            {hostCudaRec.maxCudaVersion && (
              <span className="mono" style={metaStyle}>
                {isZh ? `最高 CUDA ${hostCudaRec.maxCudaVersion}` : `Max CUDA ${hostCudaRec.maxCudaVersion}`}
              </span>
            )}
            <span style={badgeStyle('accent')}>
              {isZh ? `推荐 ${hostCudaRec.variant}` : `Recommended ${hostCudaRec.variant}`}
            </span>
            {hostCudaRec.variant === 'cu134' && <span className="mono" style={metaStyle}>L2</span>}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.45 }}>
            {isZh ? hostCudaRec.reasonZh : hostCudaRec.reasonEn}
          </div>
          {cudaVariant !== 'auto' && cudaVariant !== hostCudaRec.variant && (
            <div style={{ fontSize: 11, color: 'var(--amber)', lineHeight: 1.4 }}>
              {cudaVariant === 'cu134'
                ? isZh
                  ? `已手动指定 cu134：需要驱动 R580+ / CUDA 13.0+，当前${hostCudaRec.driverVersion ? `驱动为 ${hostCudaRec.driverVersion}` : '驱动未识别'}，请确认兼容性。`
                  : `Manually pinned to cu134 (requires R580+ / CUDA 13.0+). Current ${hostCudaRec.driverVersion ? `driver is ${hostCudaRec.driverVersion}` : 'driver is unknown'}; verify compatibility.`
                : isZh
                  ? '已手动固定 cu128：可兼容运行，但不会使用 cu134 的 L2 缓存提示加速。'
                  : 'Manually pinned to cu128: compatible, but skips cu134 L2 cache hint acceleration.'}
            </div>
          )}
        </div>
        </TelaSettingsDisclosure>

        {rows.length === 0 ? (
          <div className="settings-hint">
            {isZh
              ? '暂无可用版本。点击右上角「联网刷新清单」获取发行版，或「接管已有 tela.exe」。'
              : 'No versions yet. Click "Refresh Catalog Online" above, or adopt an existing local tela.exe.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {rows.map(({ key, release, entry }) => {
              const installed = Boolean(entry) || Boolean(release?.installed)
              const isActive = entry ? entry.id === activeId : Boolean(release?.active)
              const versionLabel = release ? release.tag || `v${release.version}` : `v${entry?.version ?? ''}`
              const rowCudaRec = release
                ? buildTelaCudaRecommendation({
                    driverVersion: hostCudaRec.driverVersion,
                    maxCudaVersion: hostCudaRec.maxCudaVersion,
                    fallbackVariant: hostCudaRec.hostPreferredVariant,
                    availableVariants: {
                      cu128: Boolean(release.assets.cu128),
                      cu134: Boolean(release.assets.cu134)
                    }
                  })
                : hostCudaRec
              const effectiveCuda: 'cu128' | 'cu134' =
                cudaVariant === 'auto' ? rowCudaRec.variant : cudaVariant
              const asset = release
                ? release.assets[effectiveCuda] || release.assets.cu128 || release.assets.cu134
                : undefined
              const approxTotal =
                (asset?.approxBytes || 0) + (includeW4a4 ? asset?.w4a4ApproxBytes || 0 : 0)
              const installing = release ? versionBusyKey === `install:${release.version}` : false
              const confirmingUninstall = Boolean(entry) && uninstallConfirmId === entry?.id
              const busy =
                installing ||
                (entry
                  ? versionBusyKey === `activate:${entry.id}` || versionBusyKey === `uninstall:${entry.id}`
                  : false)

              return (
                <div
                  key={key}
                  data-testid={`tela-version-row-${release?.version ?? entry?.id ?? key}`}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--field)',
                    border: `1px solid ${isActive ? 'var(--green)' : 'var(--stroke)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {versionLabel}
                      </span>
                      {isActive && <span style={badgeStyle('green')}>{isZh ? '当前' : 'Active'}</span>}
                      {installed && !isActive && (
                        <span style={badgeStyle('neutral')}>{isZh ? '已安装' : 'Installed'}</span>
                      )}
                      {release?.recommended && <span style={badgeStyle('accent')}>{isZh ? '推荐' : 'Recommended'}</span>}
                      {release && !release.meetsMinVersion && (
                        <span style={badgeStyle('amber')}>{isZh ? '低于最低版本' : 'Below Minimum'}</span>
                      )}
                      {entry && (
                        <span className="mono" style={metaStyle}>
                          {entry.source === 'managed'
                            ? isZh
                              ? '托管安装'
                              : 'managed'
                            : isZh
                              ? '外部接管'
                              : 'adopted'}
                        </span>
                      )}
                      {entry && <span className="mono" style={metaStyle}>{entry.cudaVariant}</span>}
                      {release && asset && (
                        <span className="mono" style={metaStyle} title={isZh ? `安装目标包：${effectiveCuda}` : `Install target: ${effectiveCuda}`}>
                          {isZh ? `目标 ${effectiveCuda}` : `Target ${effectiveCuda}`}
                        </span>
                      )}
                      {entry &&
                        (entry.cudaVariant === 'cu128' || entry.cudaVariant === 'cu134') &&
                        entry.cudaVariant !== hostCudaRec.variant &&
                        Boolean(release?.assets?.[hostCudaRec.variant]) && (
                          <span
                            style={badgeStyle('amber')}
                            title={isZh ? hostCudaRec.reasonZh : hostCudaRec.reasonEn}
                          >
                            {isZh ? `可升级 ${hostCudaRec.variant}` : `Upgrade to ${hostCudaRec.variant}`}
                          </span>
                        )}
                      {entry?.hasW4a4 && <span className="mono" style={metaStyle}>W4A4</span>}
                      {release?.publishedAt && (
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                          {formatDateShort(release.publishedAt)}
                        </span>
                      )}
                      {approxTotal > 0 && (
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                          ~{formatBytesHuman(approxTotal)}
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {release?.releaseUrl && (
                        <a
                          href={release.releaseUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="tool-btn"
                          style={{
                            height: 24,
                            padding: '0 8px',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <span>Release</span>
                          <StudioIcon name="external" size={11} />
                        </a>
                      )}
                      {installed && !isActive && entry && (
                        <button
                          type="button"
                          className="pill-btn"
                          disabled={busy}
                          onClick={() => onActivateVersion(entry.id)}
                        >
                          {isZh ? '设为当前' : 'Set Active'}
                        </button>
                      )}
                      {release && (
                        <button
                          type="button"
                          className={`pill-btn ${release.recommended && !installed ? 'prominent' : ''}`}
                          disabled={busy}
                          onClick={() =>
                            onInstallVersion({
                              version: release.version,
                              cudaVariant,
                              includeW4a4,
                              activate: true
                            })
                          }
                        >
                          <StudioIcon name="rocket" size={11} />
                          <span>
                            {installing
                              ? isZh
                                ? '安装中...'
                                : 'Installing...'
                              : installed
                                ? isZh
                                  ? '重新安装'
                                  : 'Reinstall'
                                : isZh
                                  ? '安装'
                                  : 'Install'}
                          </span>
                        </button>
                      )}
                      {entry &&
                        (!confirmingUninstall ? (
                          <button
                            type="button"
                            className="pill-btn danger"
                            disabled={busy}
                            onClick={() => setUninstallConfirmId(entry.id)}
                          >
                            <StudioIcon name="trash" size={11} />
                            <span>{isZh ? '卸载' : 'Uninstall'}</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="pill-btn danger"
                              disabled={busy}
                              onClick={() => void handleConfirmUninstall(entry)}
                            >
                              {isZh ? '确认卸载' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              className="tool-btn"
                              disabled={busy}
                              onClick={() => setUninstallConfirmId(null)}
                              style={{ height: 24, padding: '0 8px' }}
                            >
                              {isZh ? '取消' : 'Cancel'}
                            </button>
                          </>
                        ))}
                    </div>
                  </div>

                  {(entry || release) && (
                    <details
                      className="tela-version-details"
                      data-testid={`tela-version-details-${release?.version ?? entry?.id ?? key}`}
                      open={isActive}
                    >
                      <summary>{isZh ? '版本详情与发行说明' : 'Version Details & Release Notes'}</summary>
                      {entry && (
                        <div className="mono settings-hint" style={{ wordBreak: 'break-all', marginTop: 6 }}>
                          {entry.exePath}
                        </div>
                      )}
                      {release && (isZh ? release.releaseNotesZh : release.releaseNotesEn) && (
                        <div className="settings-hint" style={{ marginTop: 6 }}>{isZh ? release.releaseNotesZh : release.releaseNotesEn}</div>
                      )}
                    </details>
                  )}
                  {entry && confirmingUninstall && (
                    <div className="settings-hint" style={{ color: 'var(--amber)' }}>
                      {entry.source === 'managed'
                        ? isZh
                          ? '将永久删除该托管版本安装目录中的文件。'
                          : 'This will remove the managed installation directory from disk.'
                        : isZh
                          ? '仅从 DirectCut 移除接管记录，不会删除您磁盘上的原 tela.exe 文件。'
                          : 'Only removes the adopted record; original files on disk remain untouched.'}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <TelaResidencyCard />
    </>
  )
})
TelaVersionsSubTab.displayName = 'TelaVersionsSubTab'
