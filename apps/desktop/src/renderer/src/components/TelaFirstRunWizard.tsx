// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AdoptScanResult,
  EngineStatusSnapshot,
  LicenseSpec,
  ModelCatalog,
  ModelPresetId,
  ModelQuantVariant,
  TelaCudaVariant,
  TelaVersionListItem
} from '../../../shared/telaEngineTypes'
import type { AppLanguage } from '../i18n'
import { StudioIcon } from './Icons'

export interface TelaFirstRunWizardProps {
  language: AppLanguage
  status: EngineStatusSnapshot | null
  onDismiss: () => void
  onConfigured: (status: EngineStatusSnapshot) => void
  onOpenSettings: () => void
  onToast?: (msg: string, ms?: number) => void
}

type WizardStep = 1 | 2 | 3 | 4
type TelaStepMode = 'install' | 'adopt' | 'keep'
type PresetChoice = ModelPresetId | 'skip'

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const gib = 1024 * 1024 * 1024
  const mib = 1024 * 1024
  if (bytes >= gib) return `${(bytes / gib).toFixed(2)} GB`
  if (bytes >= mib) return `${(bytes / mib).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${Math.round(bytes)} B`
}

function quantLabel(q: ModelQuantVariant, isZh: boolean): string {
  switch (q) {
    case 'auto':
      return isZh ? '按显卡自动推荐' : 'Auto (GPU Recommended)'
    case 'nvfp4':
      return 'NVFP4 (Blackwell)'
    case 'int8_convrot':
      return 'INT8 ConvRot'
    case 'int4':
      return isZh ? 'INT4 (低显存)' : 'INT4 (Low VRAM)'
    case 'bf16':
      return 'BF16'
    case 'fp8':
      return 'FP8'
    case 'int8_full_te':
      return 'INT8 Full TE'
    default:
      return isZh ? '默认' : 'Default'
  }
}

export const TelaFirstRunWizard: React.FC<TelaFirstRunWizardProps> = ({
  language,
  status,
  onDismiss,
  onConfigured,
  onOpenSettings,
  onToast
}) => {
  const isZh = language === 'zh-CN'
  const [step, setStep] = useState<WizardStep>(1)
  const [localStatus, setLocalStatus] = useState<EngineStatusSnapshot | null>(status)
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [versions, setVersions] = useState<TelaVersionListItem[]>([])
  const [loadingInit, setLoadingInit] = useState(false)

  // Step 1 state
  const [telaMode, setTelaMode] = useState<TelaStepMode>(() =>
    status?.configured && status.meetsMinVersion ? 'keep' : 'install'
  )
  const [selectedVersion, setSelectedVersion] = useState<string>(
    status?.recommendedTelaVersion || '0.6.1'
  )
  const [cudaVariant, setCudaVariant] = useState<TelaCudaVariant>('auto')
  const recommendedCuda = status?.cudaRecommendation?.variant ?? 'cu128'
  const effectiveCudaLabel = cudaVariant === 'auto' ? recommendedCuda : cudaVariant
  const [includeW4a4, setIncludeW4a4] = useState(false)
  const [adoptingExe, setAdoptingExe] = useState(false)

  // Step 2 state
  const [modelsDir, setModelsDir] = useState<string>(status?.modelsDir || '')
  const [storageBusy, setStorageBusy] = useState(false)
  const [adoptScan, setAdoptScan] = useState<AdoptScanResult | null>(null)

  // Step 3 state
  const [selectedPreset, setSelectedPreset] = useState<PresetChoice>('standard')
  const [quantVariant, setQuantVariant] = useState<ModelQuantVariant>('auto')

  // Step 4 state
  const [extraRequiredLicenses, setExtraRequiredLicenses] = useState<LicenseSpec[]>([])
  const [checkedLicenses, setCheckedLicenses] = useState<Record<string, boolean>>({})
  const [submitting, setSubmitting] = useState(false)
  const [submitProgressText, setSubmitProgressText] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [doneSummary, setDoneSummary] = useState<{
    installedVersion?: string
    enqueuedCount: number
    skippedCount: number
    localOnlyCount: number
  } | null>(null)

  useEffect(() => {
    if (!status) return
    setLocalStatus(status)
    if (status.modelsDir && !modelsDir) {
      setModelsDir(status.modelsDir)
    }
    if (status.recommendedTelaVersion) {
      setSelectedVersion((prev) => prev || status.recommendedTelaVersion)
    }
  }, [status, modelsDir])

  const refreshStatus = useCallback(async (): Promise<EngineStatusSnapshot | null> => {
    const telaApi = window.directCut?.tela
    if (!telaApi || typeof telaApi.getStatus !== 'function') return null
    try {
      const next = await telaApi.getStatus()
      setLocalStatus(next)
      if (next.modelsDir) setModelsDir(next.modelsDir)
      return next
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const telaApi = window.directCut?.tela
    if (!telaApi) return
    setLoadingInit(true)
    Promise.all([
      typeof telaApi.getCatalog === 'function' ? telaApi.getCatalog().catch(() => null) : Promise.resolve(null),
      typeof telaApi.listVersions === 'function' ? telaApi.listVersions().catch(() => []) : Promise.resolve([]),
      !status && typeof telaApi.getStatus === 'function'
        ? telaApi.getStatus().catch(() => null)
        : Promise.resolve(null)
    ])
      .then(([cat, vers, st]) => {
        if (cancelled) return
        if (cat) {
          setCatalog(cat)
          if (cat.recommendedTelaVersion) {
            setSelectedVersion(cat.recommendedTelaVersion)
          }
        }
        if (Array.isArray(vers) && vers.length > 0) {
          setVersions(vers)
          const rec = vers.find((v) => v.recommended) || vers[0]
          if (rec && !cat?.recommendedTelaVersion) {
            setSelectedVersion(rec.version)
          }
        }
        if (st) {
          setLocalStatus(st)
          if (st.modelsDir) setModelsDir(st.modelsDir)
          if (st.configured && st.meetsMinVersion) {
            setTelaMode('keep')
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInit(false)
      })
    return () => {
      cancelled = true
    }
  }, [status])

  const activeStatus = localStatus ?? status
  const recommendedQuant = activeStatus?.recommendedQuant || 'int8_convrot'
  const acceptedLicensesMap = activeStatus?.acceptedLicenses ?? {}

  const presets = useMemo(() => {
    if (catalog?.presets && catalog.presets.length > 0) return catalog.presets
    return [
      {
        id: 'minimal' as ModelPresetId,
        nameZh: '最小可用',
        nameEn: 'Minimal',
        descriptionZh: 'H3 公共基础组件 + FL2VA 首尾帧底模 + Turbo 4 步加速 LoRA。',
        descriptionEn: 'H3 common components + FL2VA base model + Turbo 4-step LoRA.',
        approxGbInt8: 47,
        packIds: ['h3_common', 'taeh3_preview', 'h3_fl2va', 'h3_turbo_4step_lora'],
        recommended: false
      },
      {
        id: 'standard' as ModelPresetId,
        nameZh: '标准（推荐）',
        nameEn: 'Standard (Recommended)',
        descriptionZh: '覆盖短剧与商业制片全流程：最小可用 + Ref2VA + FastH3 OmniRef + pi-H3 1.5 + Ideogram 4.6 + RelayVSR ×2 + SeedVR2 7B。',
        descriptionEn: 'Daily production stack: Minimal + Ref2VA + FastH3 OmniRef + pi-H3 1.5 + Ideogram 4.6 + RelayVSR x2 + SeedVR2 7B.',
        approxGbInt8: 128,
        packIds: [
          'h3_common',
          'taeh3_preview',
          'h3_fl2va',
          'h3_turbo_4step_lora',
          'h3_ref2va',
          'fasth3_omniref',
          'pi_h3_1_5',
          'ideogram_4_6',
          'relayvsr_x2',
          'seedvr2_7b'
        ],
        recommended: true
      },
      {
        id: 'full' as ModelPresetId,
        nameZh: '全量套件',
        nameEn: 'Full Suite',
        descriptionZh: '解锁全部 DirectCut AI 制片能力：标准套件 + H3 Image + Viggle-Remake + ControlNet + 全套超分与加速 LoRA。',
        descriptionEn: 'All AI production capabilities: Standard + H3 Image + Viggle-Remake + ControlNet + all upscalers & LoRAs.',
        approxGbInt8: 204,
        packIds: [],
        recommended: false
      }
    ]
  }, [catalog])

  const selectedVersionObj = useMemo(
    () => versions.find((v) => v.version === selectedVersion) || versions[0] || null,
    [versions, selectedVersion]
  )

  const selectedPresetSpec = useMemo(
    () => (selectedPreset === 'skip' ? null : presets.find((p) => p.id === selectedPreset) || null),
    [presets, selectedPreset]
  )

  // 汇总第 4 步需要确认的许可证（BUSL-1.1 + 所选预设关联的模型许可 + 后端返回的补签许可）
  const { pendingLicenses, alreadyAcceptedLicenses } = useMemo(() => {
    const byId = new Map<string, LicenseSpec>()
    if (telaMode === 'install') {
      const telaLic = selectedVersionObj?.license || catalog?.telaLicense || {
        id: 'BUSL-1.1',
        name: 'Business Source License 1.1',
        repo: 'sfumato-ai/tela',
        url: 'https://github.com/sfumato-ai/tela/blob/main/LICENSE',
        summaryZh:
          'Tela 引擎采用 BUSL-1.1 源码可用许可：个人、研究与非限制商业用途可免费使用，禁止未经授权作为托管云服务对外再分发。',
        summaryEn:
          'Tela uses BUSL-1.1: free for personal, research, and local production use; unauthorized hosted cloud redistribution is restricted.'
      }
      byId.set(telaLic.id, telaLic)
    }

    if (selectedPreset !== 'skip' && catalog) {
      const presetSpec = catalog.presets.find((p) => p.id === selectedPreset)
      const packIdSet = new Set(presetSpec?.packIds ?? [])
      for (const pack of catalog.modelPacks) {
        if (!packIdSet.has(pack.id) || pack.localImportOnly) continue
        if (pack.license?.id && !byId.has(pack.license.id)) {
          byId.set(pack.license.id, pack.license)
        }
      }
    }

    for (const extra of extraRequiredLicenses) {
      if (extra?.id && !byId.has(extra.id)) {
        byId.set(extra.id, extra)
      }
    }

    const pending: LicenseSpec[] = []
    const accepted: LicenseSpec[] = []
    for (const lic of byId.values()) {
      if (acceptedLicensesMap[lic.id]) {
        accepted.push(lic)
      } else {
        pending.push(lic)
      }
    }
    return { pendingLicenses: pending, alreadyAcceptedLicenses: accepted }
  }, [telaMode, selectedVersionObj, catalog, selectedPreset, extraRequiredLicenses, acceptedLicensesMap])

  const allPendingChecked = useMemo(() => {
    if (pendingLicenses.length === 0) return true
    return pendingLicenses.every((lic) => Boolean(checkedLicenses[lic.id]))
  }, [pendingLicenses, checkedLicenses])

  const handleAdoptExe = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.adoptExe) {
      onToast?.(isZh ? '当前环境未连接桌面桥接' : 'Desktop bridge unavailable', 2400)
      return
    }
    setAdoptingExe(true)
    setErrorMsg('')
    try {
      const res = await telaApi.adoptExe(undefined, { activate: true })
      if (res.canceled) return
      if (!res.ok) {
        const msg = res.error || (isZh ? '接管 tela.exe 失败' : 'Failed to adopt tela.exe')
        setErrorMsg(msg)
        onToast?.(msg, 3200)
        return
      }
      await refreshStatus()
      setTelaMode('keep')
      onToast?.(
        isZh
          ? `已接管 Tela ${res.entry?.version || ''} 并设为当前引擎`
          : `Adopted Tela ${res.entry?.version || ''} as active engine`,
        2600
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg)
      onToast?.(msg, 3200)
    } finally {
      setAdoptingExe(false)
    }
  }, [isZh, onToast, refreshStatus])

  const handlePickModelsDir = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.pickDirectory || !telaApi?.setConfig) {
      onToast?.(isZh ? '当前环境未连接桌面桥接' : 'Desktop bridge unavailable', 2400)
      return
    }
    setStorageBusy(true)
    setErrorMsg('')
    try {
      const picked = await telaApi.pickDirectory(
        isZh ? '选择 AI 模型存储主目录' : 'Select Primary AI Models Directory'
      )
      if (!picked) return
      const res = await telaApi.setConfig({ modelsDir: picked })
      if (!res.ok) {
        const msg = res.error || (isZh ? '保存模型目录失败' : 'Failed to save models directory')
        setErrorMsg(msg)
        onToast?.(msg, 3200)
        return
      }
      setModelsDir(picked)
      if (res.status) setLocalStatus(res.status)
      else await refreshStatus()
      onToast?.(isZh ? '已更新模型主目录' : 'Primary models directory updated', 2200)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg)
      onToast?.(msg, 3200)
    } finally {
      setStorageBusy(false)
    }
  }, [isZh, onToast, refreshStatus])

  const handleAdoptModelDir = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.adoptModelDir) {
      onToast?.(isZh ? '当前环境未连接桌面桥接' : 'Desktop bridge unavailable', 2400)
      return
    }
    setStorageBusy(true)
    setErrorMsg('')
    try {
      const res = await telaApi.adoptModelDir(undefined, {
        asPrimary: true,
        verifySha256InBackground: true
      })
      if (res.canceled) return
      if (!res.ok || !res.scan) {
        const msg = res.error || (isZh ? '接管模型目录失败' : 'Failed to adopt models directory')
        setErrorMsg(msg)
        onToast?.(msg, 3200)
        return
      }
      setAdoptScan(res.scan)
      setModelsDir(res.scan.scannedDir)
      await refreshStatus()
      onToast?.(
        isZh
          ? `零下载接管完成：识别 ${res.scan.recognizedCount} 个模型文件，就绪 ${res.scan.capabilitiesReady.length} 项能力`
          : `Adopted directory: recognized ${res.scan.recognizedCount} files, ${res.scan.capabilitiesReady.length} capabilities ready`,
        3200
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg)
      onToast?.(msg, 3200)
    } finally {
      setStorageBusy(false)
    }
  }, [isZh, onToast, refreshStatus])

  const handleStartSetup = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi) {
      setErrorMsg(isZh ? '当前环境未连接 Tela 桌面桥接' : 'Tela desktop bridge unavailable')
      return
    }
    if (!allPendingChecked) {
      setErrorMsg(
        isZh
          ? '请先勾选同意全部待确认的上游许可证'
          : 'Please check and accept all pending upstream licenses first'
      )
      return
    }
    if (selectedPreset !== 'skip' && !modelsDir.trim()) {
      setErrorMsg(
        isZh
          ? '请返回第 2 步先选择或接管模型存储目录'
          : 'Please go back to Step 2 and choose or adopt a models directory first'
      )
      return
    }

    setSubmitting(true)
    setErrorMsg('')
    let installedVer: string | undefined
    let enqueuedCount = 0
    let skippedCount = 0
    let localOnlyCount = 0

    try {
      // 1. 逐项提交用户已勾选的上游许可证
      if (pendingLicenses.length > 0) {
        setSubmitProgressText(isZh ? '正在记录许可确认...' : 'Recording license acceptance...')
        for (const lic of pendingLicenses) {
          const accRes = await telaApi.acceptLicense(lic.id, {
            repo: lic.repo,
            url: lic.url
          })
          if (!accRes.ok) {
            throw new Error(accRes.error || `acceptLicense(${lic.id}) failed`)
          }
        }
      }

      // 2. 确保模型目录已写入配置
      if (modelsDir.trim() && modelsDir.trim() !== activeStatus?.modelsDir) {
        setSubmitProgressText(isZh ? '正在保存模型存储目录...' : 'Saving models directory...')
        const cfgRes = await telaApi.setConfig({ modelsDir: modelsDir.trim() })
        if (!cfgRes.ok) {
          throw new Error(cfgRes.error || 'Failed to save models directory')
        }
      }

      // 3. 若选择了安装 Tela 版本，则安装并激活
      if (telaMode === 'install') {
        setSubmitProgressText(
          isZh
            ? `正在下载并安装 Tela v${selectedVersion} (${effectiveCudaLabel})...`
            : `Downloading and installing Tela v${selectedVersion} (${effectiveCudaLabel})...`
        )
        const instRes = await telaApi.installVersion({
          version: selectedVersion,
          cudaVariant,
          includeW4a4,
          activate: true
        })
        if (instRes.needsUserConfirmation && instRes.authorization?.pendingLicenses?.length) {
          setExtraRequiredLicenses((prev) => [...prev, ...instRes.authorization!.pendingLicenses])
          setErrorMsg(
            instRes.authorization.reason ||
              (isZh ? '仍有新的 Tela 许可需要勾选确认' : 'Additional Tela license acceptance required')
          )
          return
        }
        if (!instRes.ok) {
          throw new Error(instRes.error || (isZh ? '安装 Tela 失败' : 'Failed to install Tela'))
        }
        installedVer = instRes.installedVersion?.version || selectedVersion
      }

      // 4. 若选择了模型配置，加入后台下载队列（不阻塞剪辑）
      if (selectedPreset !== 'skip') {
        setSubmitProgressText(
          isZh ? '正在将模型加入后台下载队列...' : 'Enqueuing model downloads in background...'
        )
        const dlRes = await telaApi.downloadPacks({
          preset: selectedPreset,
          quantVariant
        })
        if (dlRes.needsUserConfirmation && dlRes.authorization?.pendingLicenses?.length) {
          setExtraRequiredLicenses((prev) => [...prev, ...dlRes.authorization!.pendingLicenses])
          setErrorMsg(
            dlRes.authorization.reason ||
              (isZh ? '仍有模型上游许可需要勾选确认' : 'Additional model license acceptance required')
          )
          return
        }
        if (!dlRes.ok) {
          throw new Error(dlRes.error || (isZh ? '创建模型下载队列失败' : 'Failed to enqueue model downloads'))
        }
        enqueuedCount = dlRes.enqueuedTasks.length
        skippedCount = dlRes.skippedInstalledKeys.length
        localOnlyCount = dlRes.localImportOnlyPacks.length
      }

      const finalStatus = await refreshStatus()
      setDoneSummary({
        installedVersion: installedVer,
        enqueuedCount,
        skippedCount,
        localOnlyCount
      })
      if (finalStatus) {
        onConfigured(finalStatus)
      }
      onToast?.(
        isZh
          ? 'AI 引擎引导已完成，模型正在后台下载，您可以随时继续剪辑'
          : 'AI engine setup completed; downloads continue in the background while you edit',
        3600
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg)
      onToast?.(msg, 3500)
    } finally {
      setSubmitting(false)
      setSubmitProgressText('')
    }
  }, [
    activeStatus?.modelsDir,
    allPendingChecked,
    cudaVariant,
    includeW4a4,
    isZh,
    modelsDir,
    onConfigured,
    onToast,
    pendingLicenses,
    quantVariant,
    refreshStatus,
    selectedPreset,
    selectedVersion,
    telaMode
  ])

  const diskSpace = activeStatus?.diskSpace ?? null
  const diskAvailGb = diskSpace ? diskSpace.availableBytes / (1024 * 1024 * 1024) : null
  const diskLowForPreset =
    diskAvailGb !== null && selectedPresetSpec && diskAvailGb < selectedPresetSpec.approxGbInt8

  const stepsMeta: Array<{ num: WizardStep; title: string }> = [
    { num: 1, title: isZh ? 'Tela 引擎' : 'Tela Engine' },
    { num: 2, title: isZh ? '存储位置' : 'Storage' },
    { num: 3, title: isZh ? '模型配置' : 'Model Stack' },
    { num: 4, title: isZh ? '许可与启动' : 'Licenses & Go' }
  ]

  const canProceedFromStep1 =
    telaMode === 'install' ||
    Boolean(activeStatus?.configured && activeStatus?.telaExeResolved)

  return (
    <div
      data-testid="tela-first-run-wizard"
      style={{
        width: 'min(780px, 100%)',
        margin: '0 auto',
        background: 'var(--sheet)',
        border: '1px solid var(--stroke)',
        borderRadius: 12,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: 'var(--text)',
        boxShadow: '0 16px 40px rgba(0, 0, 0, 0.28)'
      }}
    >
      {/* 头部标题 + 完整设置入口 + 关闭/跳过按钮 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <StudioIcon name="rocket" size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>
              {isZh ? '启用本地 AI 制片引擎（Tela）' : 'Set Up Local AI Production Engine (Tela)'}
            </div>
            <div className="settings-hint" style={{ marginTop: 2 }}>
              {isZh
                ? '安装包不含 Tela 与权重文件；按以下四步一键安装或接管本机已有环境，随时可跳过并继续使用全部剪辑功能。'
                : 'Installers bundle zero weights; install or adopt your existing local Tela setup in 4 steps, or skip anytime to keep editing.'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            className="tool-btn"
            onClick={onOpenSettings}
            style={{ height: 26, padding: '0 9px', gap: 5 }}
          >
            <StudioIcon name="gear" size={12} />
            <span>{isZh ? '打开完整 AI 引擎设置' : 'Full AI Engine Settings'}</span>
          </button>
          <button
            type="button"
            data-testid="tela-wizard-dismiss"
            className="pill-btn"
            onClick={onDismiss}
          >
            {isZh ? '跳过 / 关闭' : 'Skip / Close'}
          </button>
        </div>
      </div>

      {/* 步骤指示器 1 -> 2 -> 3 -> 4 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 8
        }}
      >
        {stepsMeta.map((item) => {
          const isCurrent = step === item.num
          const isCompleted = doneSummary !== null || step > item.num
          return (
            <button
              key={item.num}
              type="button"
              disabled={submitting}
              onClick={() => {
                if (!doneSummary) setStep(item.num)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                padding: '7px 10px',
                borderRadius: 8,
                border: `1px solid ${
                  isCurrent ? 'var(--accent)' : isCompleted ? 'var(--green)' : 'var(--stroke)'
                }`,
                background: isCurrent
                  ? 'var(--accent-soft)'
                  : isCompleted
                    ? 'var(--panel)'
                    : 'var(--field)',
                color: 'var(--text)',
                cursor: submitting || doneSummary ? 'default' : 'pointer',
                textAlign: 'left'
              }}
            >
              <span
                className="mono"
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 999,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 11,
                  fontWeight: 600,
                  flexShrink: 0,
                  background: isCurrent
                    ? 'var(--accent)'
                    : isCompleted
                      ? 'var(--green)'
                      : 'var(--raised)',
                  color: isCurrent || isCompleted ? 'var(--on-text, #ffffff)' : 'var(--text-dim)',
                  border: isCurrent || isCompleted ? 'none' : '1px solid var(--stroke)'
                }}
              >
                {item.num}
              </span>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: isCurrent ? 600 : 500,
                  color: isCurrent ? 'var(--text)' : 'var(--text-dim)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {item.title}
              </span>
            </button>
          )
        })}
      </div>

      {/* 完成态卡片 */}
      {doneSummary ? (
        <div className="settings-section" style={{ gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <StudioIcon name="shield" size={16} style={{ color: 'var(--green)' }} />
            <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
              {isZh ? 'Tela AI 引擎配置已启动' : 'Tela AI Engine Setup Started'}
            </span>
          </div>
          <div className="settings-hint" style={{ color: 'var(--text-dim)' }}>
            {isZh
              ? '模型下载正在后台任务队列中进行，完全不会阻塞时间轴剪辑与预览。您可以立即关闭此引导，或在完整设置页随时查看进度、暂停或调整限速。'
              : 'Model downloads are running in the background queue without blocking timeline editing. You may close this wizard now or open AI Engine Settings to monitor progress.'}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 8
            }}
          >
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '当前引擎版本' : 'Active Engine'}
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                {doneSummary.installedVersion
                  ? `v${doneSummary.installedVersion}`
                  : activeStatus?.activeVersion?.version
                    ? `v${activeStatus.activeVersion.version}`
                    : isZh
                      ? '已配置'
                      : 'Configured'}
              </div>
            </div>
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '后台下载任务' : 'Queued Downloads'}
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                {doneSummary.enqueuedCount}
              </div>
            </div>
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 7,
                background: 'var(--field)',
                border: '1px solid var(--stroke)'
              }}
            >
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh ? '已跳过现有文件' : 'Already Installed'}
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                {doneSummary.skippedCount}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="pill-btn" onClick={onOpenSettings}>
              <StudioIcon name="gear" size={12} />
              <span>{isZh ? '查看下载队列与设置' : 'View Queue & Settings'}</span>
            </button>
            <button type="button" className="pill-btn prominent" onClick={onDismiss}>
              <span>{isZh ? '关闭引导继续剪辑' : 'Close & Keep Editing'}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Step 1: Tela 引擎 */}
          {step === 1 && (
            <div className="settings-section" style={{ gap: 10 }}>
              <div className="section-label" style={{ margin: 0 }}>
                {isZh ? '第 1 步 · 选择 Tela 引擎安装方式' : 'Step 1 · Choose Tela Engine Setup'}
              </div>

              {activeStatus?.configured && activeStatus.telaExeResolved && (
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: 'var(--field)',
                    border: `1px solid ${activeStatus.meetsMinVersion ? 'var(--green)' : 'var(--amber)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 999,
                          background: activeStatus.meetsMinVersion ? 'var(--green)' : 'var(--amber)'
                        }}
                      />
                      <span style={{ fontSize: 12, fontWeight: 600 }}>
                        {isZh ? '已检测到本机 Tela：' : 'Detected Local Tela: '}
                        <span className="mono">
                          v{activeStatus.activeVersion?.version || activeStatus.recommendedTelaVersion}
                        </span>
                      </span>
                    </div>
                    <div className="mono settings-hint" style={{ marginTop: 2, wordBreak: 'break-all' }}>
                      {activeStatus.telaExeResolved}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${telaMode === 'keep' ? 'active' : ''}`}
                    onClick={() => setTelaMode('keep')}
                  >
                    {isZh ? '继续使用此版本' : 'Keep Current'}
                  </button>
                </div>
              )}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 10
                }}
              >
                {/* 选项 A：安装最新推荐版 */}
                <div
                  onClick={() => setTelaMode('install')}
                  style={{
                    padding: '12px 13px',
                    borderRadius: 9,
                    background: 'var(--field)',
                    border: `1px solid ${telaMode === 'install' ? 'var(--accent)' : 'var(--stroke)'}`,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <StudioIcon name="rocket" size={14} style={{ color: 'var(--accent)' }} />
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {isZh ? '安装最新稳定版（推荐）' : 'Install Latest Stable (Recommended)'}
                      </span>
                    </div>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10.5,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)'
                      }}
                    >
                      v{selectedVersion}
                    </span>
                  </div>
                  <div className="settings-hint">
                    {isZh
                      ? '从官方 GitHub Releases 下载并校验 SHA-256，支持多版本并存与一键回滚。'
                      : 'Downloads from official GitHub Releases with SHA-256 verification and multi-version switching.'}
                  </div>
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-dim)' }}>
                      <span>{isZh ? '版本' : 'Version'}</span>
                      <select
                        className="inspector-select mono"
                        value={selectedVersion}
                        onChange={(e) => {
                          setTelaMode('install')
                          setSelectedVersion(e.target.value)
                        }}
                      >
                        {(versions.length > 0
                          ? versions
                          : [
                              {
                                version: selectedVersion,
                                tag: `v${selectedVersion}`,
                                recommended: true
                              } as TelaVersionListItem
                            ]
                        ).map((v) => (
                          <option key={v.version} value={v.version}>
                            v{v.version}
                            {v.recommended ? (isZh ? ' (推荐)' : ' (Rec)') : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-dim)' }}>
                      <span>CUDA</span>
                      <select
                        className="inspector-select mono"
                        value={cudaVariant}
                        onChange={(e) => {
                          setTelaMode('install')
                          setCudaVariant(e.target.value as TelaCudaVariant)
                        }}
                      >
                        <option value="auto">
                          auto ({isZh ? `按驱动推荐 ${recommendedCuda}` : `Driver-rec ${recommendedCuda}`})
                        </option>
                        <option value="cu128">cu128 ({isZh ? '兼容包 · R570+' : 'Compat · R570+'})</option>
                        <option value="cu134">cu134 ({isZh ? '加速包 · R580+' : 'L2 Fast · R580+'})</option>
                      </select>
                    </label>
                  </div>
                  <label
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11,
                      color: 'var(--text-dim)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={includeW4a4}
                      onChange={(e) => {
                        setTelaMode('install')
                        setIncludeW4a4(e.target.checked)
                      }}
                      style={{ accentColor: 'var(--accent)' }}
                    />
                    <span>
                      {isZh
                        ? '同时下载 W4A4 量化加速扩展 DLL (tela_w4a4)'
                        : 'Also download W4A4 quantization extension DLL'}
                    </span>
                  </label>
                </div>

                {/* 选项 B：接管已有 tela.exe */}
                <div
                  onClick={() => setTelaMode('adopt')}
                  style={{
                    padding: '12px 13px',
                    borderRadius: 9,
                    background: 'var(--field)',
                    border: `1px solid ${telaMode === 'adopt' ? 'var(--accent)' : 'var(--stroke)'}`,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <StudioIcon name="folder" size={14} style={{ color: 'var(--text-dim)' }} />
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {isZh ? '接管本机已有 tela.exe' : 'Adopt Existing tela.exe'}
                      </span>
                    </div>
                    <div className="settings-hint">
                      {isZh
                        ? '已经自行安装过 Tela？直接指定本地 tela.exe 即可登记使用，不复制文件、不重复下载。'
                        : 'Already have Tela installed? Point directly to your local tela.exe without copying or re-downloading.'}
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="pill-btn"
                      disabled={adoptingExe}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleAdoptExe()
                      }}
                    >
                      <StudioIcon name="folder" size={12} />
                      <span>
                        {adoptingExe
                          ? isZh
                            ? '正在检测...'
                            : 'Detecting...'
                          : isZh
                            ? '选择本地 tela.exe...'
                            : 'Select Local tela.exe...'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Step 2: 存储位置 */}
          {step === 2 && (
            <div className="settings-section" style={{ gap: 10 }}>
              <div className="section-label" style={{ margin: 0 }}>
                {isZh ? '第 2 步 · 选择 AI 模型存储目录' : 'Step 2 · Choose AI Models Storage Directory'}
              </div>
              <div className="settings-hint">
                {isZh
                  ? 'AI 视频与图像权重体积为数十至上百 GB，建议选择空间充足的 NVMe SSD 分区；若本机已有 Tela 或 ComfyUI 模型目录，可直接接管实现零下载识别。'
                  : 'AI video/image weights range from 47 GB to 200+ GB. Choose an SSD with ample free space, or adopt an existing Tela/ComfyUI models folder for zero-download reuse.'}
              </div>

              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--field)',
                  border: '1px solid var(--stroke)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {isZh ? '当前模型主目录' : 'Primary Models Directory'}
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text)', marginTop: 2, wordBreak: 'break-all' }}>
                      {modelsDir || (isZh ? '尚未设置（请点击下方按钮选择或接管）' : 'Not configured yet')}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="pill-btn active"
                      disabled={storageBusy}
                      onClick={() => void handlePickModelsDir()}
                    >
                      <StudioIcon name="folder" size={12} />
                      <span>{isZh ? '选择目录' : 'Choose Folder'}</span>
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      disabled={storageBusy}
                      onClick={() => void handleAdoptModelDir()}
                    >
                      <StudioIcon name="folderStack" size={12} />
                      <span>{isZh ? '接管已有模型目录' : 'Adopt Existing Folder'}</span>
                    </button>
                  </div>
                </div>

                {diskSpace && diskSpace.totalBytes > 0 && (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 11,
                        color: 'var(--text-dim)'
                      }}
                    >
                      <span>{isZh ? '目标磁盘空间' : 'Target Disk Space'}</span>
                      <span className="mono">
                        {isZh ? '剩余 ' : 'Free '}
                        <strong style={{ color: 'var(--text)' }}>
                          {formatBytesHuman(diskSpace.availableBytes)}
                        </strong>
                        {' / '}
                        {formatBytesHuman(diskSpace.totalBytes)}
                      </span>
                    </div>
                    <div className="export-progress-track">
                      <div
                        className="export-progress-fill"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              2,
                              Math.round(
                                ((diskSpace.totalBytes - diskSpace.availableBytes) /
                                  diskSpace.totalBytes) *
                                  100
                              )
                            )
                          )}%`,
                          background:
                            diskAvailGb !== null && diskAvailGb < 50 ? 'var(--amber)' : 'var(--green)'
                        }}
                      />
                    </div>
                  </div>
                )}

                {adoptScan && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 7,
                      background: 'var(--raised)',
                      border: '1px solid var(--green)',
                      fontSize: 11.5,
                      color: 'var(--text)'
                    }}
                  >
                    {isZh
                      ? `已扫描 ${adoptScan.scannedFilesCount} 个权重文件，识别匹配 ${adoptScan.recognizedCount} 个（共 ${formatBytesHuman(adoptScan.totalBytes)}），已自动就绪 ${adoptScan.capabilitiesReady.length} 项 AI 能力。`
                      : `Scanned ${adoptScan.scannedFilesCount} files, recognized ${adoptScan.recognizedCount} (${formatBytesHuman(adoptScan.totalBytes)}), ${adoptScan.capabilitiesReady.length} AI capabilities ready.`}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Step 3: 模型配置 */}
          {step === 3 && (
            <div className="settings-section" style={{ gap: 10 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap'
                }}
              >
                <div className="section-label" style={{ margin: 0 }}>
                  {isZh ? '第 3 步 · 选择推荐模型配置' : 'Step 3 · Choose Model Preset'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    {isZh ? '推荐变体：' : 'Recommended Quant:'}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)'
                    }}
                  >
                    {recommendedQuant}
                  </span>
                  <select
                    className="inspector-select mono"
                    value={quantVariant}
                    onChange={(e) => setQuantVariant(e.target.value as ModelQuantVariant)}
                    aria-label={isZh ? '选择量化变体' : 'Select quantization variant'}
                  >
                    <option value="auto">{quantLabel('auto', isZh)} ({recommendedQuant})</option>
                    <option value="nvfp4">{quantLabel('nvfp4', isZh)}</option>
                    <option value="int8_convrot">{quantLabel('int8_convrot', isZh)}</option>
                    <option value="int4">{quantLabel('int4', isZh)}</option>
                  </select>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 9
                }}
              >
                {presets.map((preset) => {
                  const selected = selectedPreset === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedPreset(preset.id)}
                      style={{
                        textAlign: 'left',
                        padding: '11px 12px',
                        borderRadius: 9,
                        background: selected ? 'var(--raised)' : 'var(--field)',
                        border: `1px solid ${selected ? 'var(--accent)' : 'var(--stroke)'}`,
                        color: 'var(--text)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {isZh ? preset.nameZh : preset.nameEn}
                        </span>
                        {preset.recommended && (
                          <span
                            style={{
                              fontSize: 10,
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                              fontWeight: 600
                            }}
                          >
                            {isZh ? '推荐' : 'Rec'}
                          </span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>
                        ~{preset.approxGbInt8} GB
                        {preset.packIds.length > 0 && (
                          <span style={{ fontSize: 10.5, color: 'var(--text-faint)', marginLeft: 6 }}>
                            · {preset.packIds.length} {isZh ? '个模型包' : 'packs'}
                          </span>
                        )}
                      </div>
                      <div className="settings-hint" style={{ fontSize: 11 }}>
                        {isZh ? preset.descriptionZh : preset.descriptionEn}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`pill-btn ${selectedPreset === 'skip' ? 'active' : ''}`}
                  onClick={() => setSelectedPreset('skip')}
                >
                  {isZh ? '暂不下载模型（稍后在模型库自选）' : 'Skip Model Downloads For Now'}
                </button>
                {diskLowForPreset && selectedPresetSpec && diskAvailGb !== null && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--amber)' }}>
                    <StudioIcon name="alert" size={12} />
                    <span>
                      {isZh
                        ? `当前盘剩余约 ${diskAvailGb.toFixed(1)} GB，可能不足以容纳 ~${selectedPresetSpec.approxGbInt8} GB 配置`
                        : `Disk free ${diskAvailGb.toFixed(1)} GB may be lower than ~${selectedPresetSpec.approxGbInt8} GB preset`}
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Step 4: 确认许可并开始下载 */}
          {step === 4 && (
            <div className="settings-section" style={{ gap: 10 }}>
              <div className="section-label" style={{ margin: 0 }}>
                {isZh ? '第 4 步 · 确认上游许可并开始配置' : 'Step 4 · Confirm Upstream Licenses & Start'}
              </div>

              {/* 配置摘要 */}
              <div
                style={{
                  padding: '9px 11px',
                  borderRadius: 8,
                  background: 'var(--field)',
                  border: '1px solid var(--stroke)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  fontSize: 11.5
                }}
              >
                <div>
                  <span style={{ color: 'var(--text-dim)' }}>{isZh ? 'Tela 引擎：' : 'Tela Engine: '}</span>
                  <strong className="mono">
                    {telaMode === 'install'
                      ? `${isZh ? '安装' : 'Install'} v${selectedVersion} (${effectiveCudaLabel}${includeW4a4 ? ' + W4A4' : ''})`
                      : activeStatus?.activeVersion
                        ? `${isZh ? '保留当前' : 'Keep'} v${activeStatus.activeVersion.version}`
                        : isZh
                          ? '接管本机版本'
                          : 'Adopted local build'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-dim)' }}>{isZh ? '模型存储目录：' : 'Models Directory: '}</span>
                  <span className="mono">{modelsDir || (isZh ? '未设置' : 'Unset')}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-dim)' }}>{isZh ? '模型配置：' : 'Model Preset: '}</span>
                  <strong>
                    {selectedPreset === 'skip'
                      ? isZh
                        ? '暂不下载（稍后在模型库自选）'
                        : 'Skip for now'
                      : `${isZh ? selectedPresetSpec?.nameZh : selectedPresetSpec?.nameEn} (~${selectedPresetSpec?.approxGbInt8 ?? 0} GB · ${quantVariant === 'auto' ? recommendedQuant : quantVariant})`}
                  </strong>
                </div>
              </div>

              {/* 待确认许可列表 */}
              {pendingLicenses.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text)' }}>
                      {isZh
                        ? `请阅读并同意以下 ${pendingLicenses.length} 项上游许可：`
                        : `Review and accept ${pendingLicenses.length} upstream license(s):`}
                    </span>
                    {pendingLicenses.length > 1 && (
                      <button
                        type="button"
                        className="tool-btn"
                        disabled={submitting}
                        onClick={() => {
                          const all: Record<string, boolean> = {}
                          for (const lic of pendingLicenses) all[lic.id] = true
                          setCheckedLicenses(all)
                        }}
                        style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
                      >
                        {isZh ? '全部勾选' : 'Check All'}
                      </button>
                    )}
                  </div>

                  {pendingLicenses.map((lic) => {
                    const checked = Boolean(checkedLicenses[lic.id])
                    return (
                      <label
                        key={lic.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: 'var(--field)',
                          border: `1px solid ${checked ? 'var(--green)' : 'var(--stroke)'}`,
                          cursor: 'pointer'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={submitting}
                          onChange={() =>
                            setCheckedLicenses((prev) => ({ ...prev, [lic.id]: !prev[lic.id] }))
                          }
                          style={{ marginTop: 2, accentColor: 'var(--accent)', cursor: 'pointer' }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, fontWeight: 600 }}>
                              {lic.name}{' '}
                              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                                ({lic.id})
                              </span>
                            </span>
                            {lic.url && (
                              <a
                                href={lic.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontSize: 11,
                                  color: 'var(--accent)',
                                  textDecoration: 'none'
                                }}
                              >
                                <span>{isZh ? '许可原文' : 'License'}</span>
                                <StudioIcon name="external" size={11} />
                              </a>
                            )}
                          </div>
                          <div className="settings-hint" style={{ marginTop: 2 }}>
                            {isZh ? lic.summaryZh : lic.summaryEn}
                          </div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              ) : (
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: 'var(--field)',
                    border: '1px solid var(--green)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 11.5
                  }}
                >
                  <StudioIcon name="shield" size={14} style={{ color: 'var(--green)' }} />
                  <span>
                    {isZh
                      ? '本次配置涉及的所有上游许可证均已确认接受，可以直接开始。'
                      : 'All upstream licenses required for this setup are already accepted.'}
                  </span>
                </div>
              )}

              {alreadyAcceptedLicenses.length > 0 && pendingLicenses.length > 0 && (
                <div className="settings-hint">
                  {isZh
                    ? `此前已同意许可：${alreadyAcceptedLicenses.map((l) => l.id).join(', ')}`
                    : `Previously accepted: ${alreadyAcceptedLicenses.map((l) => l.id).join(', ')}`}
                </div>
              )}

              {submitProgressText && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 7,
                    background: 'var(--raised)',
                    border: '1px solid var(--stroke)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    fontSize: 11.5
                  }}
                >
                  <StudioIcon name="hourglass" size={13} style={{ color: 'var(--accent)' }} />
                  <span>{submitProgressText}</span>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: '8px 11px',
                borderRadius: 8,
                background: 'var(--raised)',
                border: '1px solid var(--red)',
                color: 'var(--red)',
                fontSize: 11.5,
                display: 'flex',
                alignItems: 'center',
                gap: 7
              }}
            >
              <StudioIcon name="alert" size={14} />
              <span style={{ wordBreak: 'break-word' }}>{errorMsg}</span>
            </div>
          )}

          {/* 底部步骤导航按钮 */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div className="settings-hint">
              {loadingInit
                ? isZh
                  ? '正在读取模型目录清单...'
                  : 'Loading model catalog...'
                : isZh
                  ? '下载任务在后台队列运行，可随时关闭引导继续剪辑'
                  : 'Downloads run in the background; you can keep editing anytime'}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {step > 1 && (
                <button
                  type="button"
                  className="pill-btn"
                  disabled={submitting}
                  onClick={() => {
                    setErrorMsg('')
                    setStep((s) => (s > 1 ? ((s - 1) as WizardStep) : 1))
                  }}
                >
                  {isZh ? '上一步' : 'Back'}
                </button>
              )}

              {step < 4 ? (
                <button
                  type="button"
                  className="pill-btn prominent"
                  disabled={step === 1 && !canProceedFromStep1}
                  onClick={() => {
                    setErrorMsg('')
                    if (step === 1 && !canProceedFromStep1) {
                      setErrorMsg(
                        isZh
                          ? '请先选择安装 Tela 或接管本地 tela.exe'
                          : 'Please select installing Tela or adopt a local tela.exe first'
                      )
                      return
                    }
                    setStep((s) => (s < 4 ? ((s + 1) as WizardStep) : 4))
                  }}
                >
                  {isZh ? '下一步' : 'Next'}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="tela-wizard-start-btn"
                  className="pill-btn prominent"
                  disabled={submitting || !allPendingChecked}
                  onClick={() => void handleStartSetup()}
                >
                  <StudioIcon name="rocket" size={12} />
                  <span>
                    {submitting
                      ? isZh
                        ? '正在配置...'
                        : 'Configuring...'
                      : isZh
                        ? '同意许可并开始下载'
                        : 'Accept & Start Download'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
