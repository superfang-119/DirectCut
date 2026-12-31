// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { appendPresetSnippet } from '../directorPresets'
import { PromptTextarea } from '../../components/PromptInput'
import {
  IMAGE_ASPECT_RATIOS,
  alignDim32,
  buildMediaUrl,
  getFallbackImageModels,
  getImageResolutionTiers,
  isVideoPath,
  resolveImageDimensions,
  type ImageAspectRatio,
  type ImageModelDescriptor,
  type ImageModelId,
  type ImageResolutionTier,
  type ImageTaskMode,
  type LivePreviewState,
  type PreviewConfig,
  type StudioAsset,
  type TelaHardwareStatus,
  type UpscalerEngineId
} from '../studioTypes'
import { getDefaultImageResolutionTierForModel, isCanvasCliImageModel } from '../../../../shared/imageLibraryModel'
import { parseAssetWallSeconds, type ImageGeneratorFormSnapshot } from '../../../../shared/imageHistoryModel'
import {
  StudioI18nProvider,
  useStudioI18n,
  type StudioTranslationKey,
  type UILanguage
} from '../../i18nStudio'
import { StudioIcon, type StudioIconName } from '../../components/Icons'
import { AssetBrowser, isGlbAsset, type UpscaleTarget } from './AssetBrowser'
import { DirectorPresetDrawer } from './DirectorPresetDrawer'
import { MediaViewer } from './MediaViewer'
import {
  MissingCapabilityBanner,
  resolveMissingCapabilityFromMap,
  type CapabilityStatusMap,
  type MissingCapabilityInfo
} from './inspector/ShotRenderFooter'

const IMAGE_MODEL_TO_CAPABILITY: Partial<Record<ImageModelId, string>> = {
  ideogram_4_6: 'ideogram_4_6',
  h3_image: 'h3_image',
  fasth3_omniref_still: 'fasth3_omniref',
  h3_fl2va_still: 'h3_fl2va',
  h3_ref2va_still: 'h3_ref2va'
}

export interface ImageStudioViewProps {
  assets: StudioAsset[]
  selectedAssetId: string
  hasSelectedShot: boolean
  busy: boolean
  hwStatus: TelaHardwareStatus | null
  initialModelId?: ImageModelId
  injectedPrompt?: { text: string; kind?: 'character' | 'prop' | 'scene'; aspectRatio?: string; seq: number } | null
  restoredForm?: { seq: number; form: ImageGeneratorFormSnapshot } | null
  previewConfig?: PreviewConfig | null
  livePreview?: LivePreviewState | null
  lang?: UILanguage
  missingCapabilityInfo?: MissingCapabilityInfo | null
  capabilities?: CapabilityStatusMap | null
  onOpenModelDownload?: (packId?: string) => void
  onUpdatePreviewConfig: (patch: { previewMode?: 'off' | 'auto' | 'on'; previewProto?: 'kitty' | 'auto' | 'off'; previewScale?: number }) => Promise<void>
  onInspectKittyPreview: (asset: StudioAsset) => Promise<void>
  onSelectAsset: (assetId: string) => void
  onImportLocalImage: (kind: 'character' | 'prop' | 'scene') => Promise<StudioAsset | null>
  onGenerateImage: (params: {
    kind: 'character' | 'prop' | 'scene'
    name: string
    prompt: string
    task?: ImageTaskMode
    sourceAssetId?: string
    maskImagePath?: string
    denoise?: number
    snapback?: boolean
    model: ImageModelId
    customCheckpoint?: string
    resolution?: Exclude<ImageResolutionTier, 'custom'>
    aspectRatio?: ImageAspectRatio
    width: number
    height: number
    steps: number
    seed: number
    sampler?: string
    cfg?: number
    useSkinLora: boolean
    loraPath?: string
    loraStrength?: number
    facefix?: boolean
    diffDiffusion?: boolean
    upscaler: 'none' | UpscalerEngineId
    refAssetIds: string[]
  }) => Promise<{ assetId: string; wallSec?: number; peakVram?: string; model?: string; task?: string } | null>
  onUpscaleAsset: (asset: StudioAsset, engine: UpscalerEngineId) => Promise<{ assetId?: string; outputPath?: string } | void>
  onOpenUpscaleWithAsset?: (asset: StudioAsset) => void
  onOpenUpscaleDrawer?: (target: UpscaleTarget) => void
  onBakeRefMod: (asset: StudioAsset) => Promise<void>
  onBindAsFirstFrame: (asset: StudioAsset) => Promise<void>
  onCreateShotFromImage: (asset: StudioAsset) => Promise<void>
  onOpenFolder: (filePath: string) => void
  onDeleteAsset: (assetId: string) => void
}

const T2I_PRESETS: Array<{ icon: StudioIconName; labelKey: StudioTranslationKey; kind: 'character' | 'prop' | 'scene'; prompt: string }> = [
  {
    icon: 'sun',
    labelKey: 'imgPresetSunlitPortrait',
    kind: 'character',
    prompt: 'Bright natural morning sunlight portrait of a smiling young creator, crisp eyes, 85mm lens, clean warm background, Kodak Portra 400., skntxtr'
  },
  {
    icon: 'building',
    labelKey: 'imgPresetMorningStreet',
    kind: 'scene',
    prompt: 'Sunlit modern cafe street corner in clear golden morning light, warm wood storefront, crisp architectural details, natural daylight 35mm film color.'
  },
  {
    icon: 'package',
    labelKey: 'imgPresetProductStudio',
    kind: 'prop',
    prompt: 'Clean bright softbox studio photography of sleek aluminum mechanical object on light warm stone table, crisp surface texture, 50mm macro.'
  },
  {
    icon: 'leaf',
    labelKey: 'imgPresetGuofengCourtyard',
    kind: 'scene',
    prompt: 'Bright clear daylight Chinese courtyard with white walls, bamboo shadows, warm sunlit stone steps, natural film color.'
  }
]

const EDIT_PRESETS: Array<{ icon: StudioIconName; labelKey: StudioTranslationKey; prompt: string }> = [
  {
    icon: 'glasses',
    labelKey: 'imgEditPresetSunglasses',
    prompt: 'Add stylish warm amber round sunglasses, keep her exact face, smile, hair, clothing and bright sunlit background unchanged.'
  },
  {
    icon: 'shirt',
    labelKey: 'imgEditPresetDenim',
    prompt: 'Change the shirt to a light sky-blue washed denim jacket, keep the subject identity, pose and sunlit background unchanged.'
  },
  {
    icon: 'sunset',
    labelKey: 'imgEditPresetSunset',
    prompt: 'Transform the lighting into golden hour warm sunset rim light while preserving the subject face, structure and composition.'
  },
  {
    icon: 'broom',
    labelKey: 'imgEditPresetCleanBg',
    prompt: 'Replace the cluttered background with a clean bright sunlit minimalist architectural terrace, keeping the main subject sharp and identical.'
  },
  {
    icon: 'palette',
    labelKey: 'imgEditPresetWatercolor',
    prompt: 'Restyle the entire scene into bright delicate watercolor illustration with crisp ink linework while keeping original composition.'
  }
]

export const ImageStudioView: React.FC<ImageStudioViewProps> = ({
  assets,
  selectedAssetId,
  hasSelectedShot,
  busy,
  hwStatus,
  initialModelId,
  injectedPrompt,
  restoredForm,
  previewConfig,
  livePreview,
  lang,
  missingCapabilityInfo,
  capabilities,
  onOpenModelDownload,
  onUpdatePreviewConfig,
  onInspectKittyPreview,
  onSelectAsset,
  onImportLocalImage,
  onGenerateImage,
  onUpscaleAsset,
  onOpenUpscaleWithAsset,
  onOpenUpscaleDrawer,
  onBakeRefMod,
  onBindAsFirstFrame,
  onCreateShotFromImage,
  onOpenFolder,
  onDeleteAsset
}) => {
  const { lang: activeLang, t } = useStudioI18n(lang)

  const models: ImageModelDescriptor[] = useMemo(() => {
    const base =
      hwStatus?.imageModels && hwStatus.imageModels.length > 0
        ? hwStatus.imageModels
        : getFallbackImageModels(activeLang)
    return [
      ...base,
      {
        id: 'canvas_cli',
        label: t('imgModelCanvasCliLabel'),
        family: 'canvas',
        defaultSteps: 8,
        supportsSkinLora: false,
        supportsRefs: true,
        description: t('imgModelCanvasCliDesc'),
        checkpointPath: '',
        available: true
      },
      {
        id: 'canvas_cli_5_0_pro',
        label: t('imgModelCanvasCli50ProLabel'),
        family: 'canvas',
        defaultSteps: 8,
        supportsSkinLora: false,
        supportsRefs: true,
        description: t('imgModelCanvasCli50ProDesc'),
        checkpointPath: '',
        available: true
      },
      {
        id: 'canvas_cli_5_0_lite',
        label: t('imgModelCanvasCli50LiteLabel'),
        family: 'canvas',
        defaultSteps: 8,
        supportsSkinLora: false,
        supportsRefs: true,
        description: t('imgModelCanvasCli50LiteDesc'),
        checkpointPath: '',
        available: true
      },
      {
        id: 'custom',
        label: t('imgModelCustomLabel'),
        family: 'custom',
        defaultSteps: 8,
        supportsSkinLora: false,
        supportsRefs: true,
        description: t('imgModelCustomDesc'),
        checkpointPath: '',
        available: true
      }
    ]
  }, [hwStatus, activeLang])

  const imageAssets = useMemo(
    () =>
      [...assets]
        .filter((a) => a.kind !== 'audio' && a.kind !== 'refmod' && !isVideoPath(a.filePath) && !isGlbAsset(a))
        .reverse(),
    [assets]
  )

  const [taskTab, setTaskTab] = useState<'t2i' | 'edit'>('t2i')
  const [editSubMode, setEditSubMode] = useState<'edit' | 'inpaint'>('edit')
  const [editSourceId, setEditSourceId] = useState('')
  const [snapback, setSnapback] = useState(true)
  const [denoise, setDenoise] = useState(0.85)
  const [brushSize, setBrushSize] = useState(36)
  const [hasMaskStrokes, setHasMaskStrokes] = useState(false)
  const [comparePair, setComparePair] = useState<{ leftPath: string; outputAssetId: string; kind: 'edit' | 'upscale' } | null>(null)
  const [quickUpscaling, setQuickUpscaling] = useState(false)
  const [compareOriginal, setCompareOriginal] = useState(false)

  const [modelId, setModelId] = useState<ImageModelId>(initialModelId || 'ideogram_4_6')
  const userPickedModelRef = useRef(false)
  const initialResolutionTier = getDefaultImageResolutionTierForModel(initialModelId || 'ideogram_4_6')
  const initialDims = resolveImageDimensions(initialResolutionTier, '1:1')
  const resolutionTiers = useMemo(() => {
    const all = getImageResolutionTiers(activeLang)
    const allowUltra = modelId === 'h3_image' || modelId === 'custom'
    const allow4k = allowUltra || modelId === 'canvas_cli_5_0_pro' || modelId === 'canvas_cli_5_0_lite'
    return all.filter((item) => (allowUltra || item.id !== '16mp') && (allow4k || item.id !== '4k'))
  }, [activeLang, modelId])
  const [customCheckpoint, setCustomCheckpoint] = useState('')
  const [showExtraModels, setShowExtraModels] = useState(false)
  const [showAdvancedParams, setShowAdvancedParams] = useState(false)
  const [paramSection, setParamSection] = useState<'model' | 'canvas'>('model')
  const [resolutionTier, setResolutionTier] = useState<ImageResolutionTier>(initialResolutionTier)
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>('1:1')
  const [width, setWidth] = useState(initialDims.width)
  const [height, setHeight] = useState(initialDims.height)

  const [kind, setKind] = useState<'character' | 'prop' | 'scene'>('character')
  const [name, setName] = useState('Sunlit_Hero')
  const [prompt, setPrompt] = useState(T2I_PRESETS[0].prompt)

  const [steps, setSteps] = useState(8)
  const [seed, setSeed] = useState(20261216)
  const [sampler, setSampler] = useState('euler')
  const [cfg, setCfg] = useState(1.0)
  const [useSkinLora, setUseSkinLora] = useState(true)
  const [loraPath, setLoraPath] = useState('')
  const [loraStrength, setLoraStrength] = useState(0.75)
  const [facefix, setFacefix] = useState(false)
  const [diffDiffusion, setDiffDiffusion] = useState(false)
  const [upscaler, setUpscaler] = useState<'none' | UpscalerEngineId>('none')
  const [refAssetIds, setRefAssetIds] = useState<string[]>([])

  const [generating, setGenerating] = useState(false)
  const [lastMeta, setLastMeta] = useState<{ model: string; wallSec: number; peakVram: string; task?: string } | null>(null)

  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const drawingRef = useRef(false)
  const maskHistoryRef = useRef<ImageData[]>([])

  const activeModel = models.find((m) => m.id === modelId) || models[0]
  const previewAsset = imageAssets.find((a) => a.id === selectedAssetId) || imageAssets[0] || null
  const editSourceAsset = imageAssets.find((a) => a.id === editSourceId) || previewAsset

  const clearMaskCanvas = () => {
    const cv = maskCanvasRef.current
    if (cv) {
      const ctx = cv.getContext('2d')
      ctx?.clearRect(0, 0, cv.width, cv.height)
    }
    maskHistoryRef.current = []
    setHasMaskStrokes(false)
  }

  const undoMaskStroke = () => {
    const cv = maskCanvasRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    maskHistoryRef.current.pop()
    if (maskHistoryRef.current.length === 0) {
      ctx.clearRect(0, 0, cv.width, cv.height)
      setHasMaskStrokes(false)
    } else {
      ctx.putImageData(maskHistoryRef.current[maskHistoryRef.current.length - 1], 0, 0)
      setHasMaskStrokes(true)
    }
  }

  useEffect(() => {
    clearMaskCanvas()
  }, [editSourceAsset?.id, editSubMode, taskTab])

  const switchTaskTab = (next: 't2i' | 'edit') => {
    setTaskTab(next)
    setCompareOriginal(false)
    if (next === 'edit') {
      if (!editSourceId && previewAsset) {
        setEditSourceId(previewAsset.id)
      }
      if (editSourceAsset && editSourceAsset.width > 0 && editSourceAsset.height > 0) {
        setWidth(alignDim32(editSourceAsset.width))
        setHeight(alignDim32(editSourceAsset.height))
        setResolutionTier('custom')
      }
      if (prompt === T2I_PRESETS[0].prompt) {
        setPrompt(EDIT_PRESETS[0].prompt)
      }
      setName(`${(editSourceAsset?.name || 'Image').replace(/_edit$/i, '')}_edit`)
    } else if (prompt === EDIT_PRESETS[0].prompt) {
      setPrompt(T2I_PRESETS[0].prompt)
      setName('Sunlit_Hero')
    }
  }

  const startEditWithAsset = (a: StudioAsset) => {
    setEditSourceId(a.id)
    onSelectAsset(a.id)
    setTaskTab('edit')
    setComparePair(null)
    setCompareOriginal(false)
    if (a.width > 0 && a.height > 0) {
      setWidth(alignDim32(a.width))
      setHeight(alignDim32(a.height))
      setResolutionTier('custom')
    }
    setName(`${a.name}_edit`)
    if (T2I_PRESETS.some((p) => p.prompt === prompt)) {
      setPrompt(EDIT_PRESETS[0].prompt)
    }
  }

  useEffect(() => {
    if (!initialModelId || userPickedModelRef.current || modelId === initialModelId) return
    setModelId(initialModelId)
    const found = models.find((item) => item.id === initialModelId)
    if (found) setSteps(found.defaultSteps)
    const defaultTier = getDefaultImageResolutionTierForModel(initialModelId)
    const dims = resolveImageDimensions(defaultTier, aspectRatio)
    setResolutionTier(defaultTier)
    setWidth(dims.width)
    setHeight(dims.height)
  }, [initialModelId, modelId, models])

  const applyModelSelection = (id: ImageModelId) => {
    userPickedModelRef.current = true
    setModelId(id)
    const found = models.find((m) => m.id === id)
    if (found) setSteps(found.defaultSteps)
    if (id === 'h3_image') {
      const d4k = resolveImageDimensions('4k', aspectRatio)
      setResolutionTier('4k')
      setWidth(d4k.width)
      setHeight(d4k.height)
    } else if (isCanvasCliImageModel(id)) {
      const d2k = resolveImageDimensions('2k', aspectRatio)
      setResolutionTier('2k')
      setWidth(d2k.width)
      setHeight(d2k.height)
    } else if (id !== 'custom' && (resolutionTier === '4k' || resolutionTier === '16mp')) {
      const fallbackDims = resolveImageDimensions('2k', aspectRatio)
      setResolutionTier('2k')
      setWidth(fallbackDims.width)
      setHeight(fallbackDims.height)
    }
    if (id === 'custom' && !customCheckpoint && hwStatus?.discoveredCheckpoints && hwStatus.discoveredCheckpoints.length > 0) {
      setCustomCheckpoint(hwStatus.discoveredCheckpoints[0].path || hwStatus.discoveredCheckpoints[0].name)
    }
  }

  const applyTierAndRatio = (nextTier: ImageResolutionTier, nextRatio: ImageAspectRatio) => {
    setResolutionTier(nextTier)
    setAspectRatio(nextRatio)
    if (nextTier !== 'custom') {
      const dims = resolveImageDimensions(nextTier, nextRatio)
      setWidth(dims.width)
      setHeight(dims.height)
    }
  }

  const swapDimensions = () => {
    setResolutionTier('custom')
    setWidth(height)
    setHeight(width)
  }

  useEffect(() => {
    if (modelId !== 'ideogram_4_6' && modelId !== 'h3_image') {
      setShowExtraModels(true)
    }
  }, [modelId])

  useEffect(() => {
    if (!injectedPrompt || injectedPrompt.seq <= 0) return
    setPrompt(injectedPrompt.text)
    if (injectedPrompt.kind) setKind(injectedPrompt.kind)
    const foundRatio = injectedPrompt.aspectRatio
      ? IMAGE_ASPECT_RATIOS.find((r) => r.id === injectedPrompt.aspectRatio)
      : undefined
    if (foundRatio) {
      applyTierAndRatio(resolutionTier === 'custom' ? getDefaultImageResolutionTierForModel(modelId) : resolutionTier, foundRatio.id)
    }
  }, [injectedPrompt])

  useEffect(() => {
    if (!restoredForm || restoredForm.seq <= 0) return
    const f = restoredForm.form
    userPickedModelRef.current = true
    setModelId(f.modelId as ImageModelId)
    setCustomCheckpoint(f.customCheckpoint)
    setKind(f.kind)
    setName(f.name)
    setPrompt(f.prompt)
    setSteps(f.steps)
    setSeed(f.seed)
    setSampler(f.sampler)
    setCfg(f.cfg)
    setDenoise(f.denoise)
    setSnapback(f.snapback)
    setUseSkinLora(f.useSkinLora)
    setLoraPath(f.loraPath)
    setLoraStrength(f.loraStrength)
    setFacefix(f.facefix)
    setDiffDiffusion(f.diffDiffusion)
    setUpscaler(f.upscaler as 'none' | UpscalerEngineId)
    setRefAssetIds(f.refAssetIds)
    setResolutionTier(f.resolutionTier as ImageResolutionTier)
    setAspectRatio(f.aspectRatio as ImageAspectRatio)
    setWidth(f.width)
    setHeight(f.height)
    setEditSourceId(f.sourceAssetId)
    setTaskTab(f.taskTab)
    setEditSubMode(f.editSubMode)
    setComparePair(null)
    setCompareOriginal(false)
  }, [restoredForm])

  const toggleRefAsset = (assetId: string) => {
    setRefAssetIds((prev) => {
      if (prev.includes(assetId)) return prev.filter((id) => id !== assetId)
      if (prev.length >= 4) return prev
      return [...prev, assetId]
    })
  }

  const handlePickCustomCheckpoint = async () => {
    const p = await window.directStudio.pickFile({
      title: t('imgPickCheckpointTitle'),
      filters: [{ name: 'Safetensors Model', extensions: ['safetensors'] }]
    })
    if (p) setCustomCheckpoint(p)
  }

  const handlePickLora = async () => {
    const p = await window.directStudio.pickFile({
      title: t('imgPickLoraTitle'),
      filters: [{ name: 'Safetensors LoRA', extensions: ['safetensors'] }]
    })
    if (p) setLoraPath(p)
  }

  const exportMaskDataUrl = (): string | null => {
    const srcCv = maskCanvasRef.current
    if (!srcCv || !hasMaskStrokes) return null
    const srcCtx = srcCv.getContext('2d')
    if (!srcCtx) return null
    const srcImg = srcCtx.getImageData(0, 0, srcCv.width, srcCv.height)
    const outCv = document.createElement('canvas')
    outCv.width = srcCv.width
    outCv.height = srcCv.height
    const outCtx = outCv.getContext('2d')
    if (!outCtx) return null
    const binImg = outCtx.createImageData(outCv.width, outCv.height)
    const s = srcImg.data
    const d = binImg.data
    for (let i = 0; i < s.length; i += 4) {
      const val = s[i + 3] > 10 ? 255 : 0
      d[i] = val
      d[i + 1] = val
      d[i + 2] = val
      d[i + 3] = 255
    }
    outCtx.putImageData(binImg, 0, 0)
    return outCv.toDataURL('image/png')
  }

  const drawBrushAt = (e: React.PointerEvent<HTMLCanvasElement>, isStart = false) => {
    const cv = maskCanvasRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const rect = cv.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = ((e.clientX - rect.left) / rect.width) * cv.width
    const y = ((e.clientY - rect.top) / rect.height) * cv.height
    const radius = Math.max(4, (brushSize * cv.width) / rect.width / 2)

    ctx.fillStyle = 'rgba(255, 74, 28, 0.58)'
    ctx.strokeStyle = 'rgba(255, 74, 28, 0.58)'
    ctx.lineWidth = radius * 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (isStart) {
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x, y)
    }
    setHasMaskStrokes(true)
  }

  const handleGenerate = async () => {
    if (!prompt.trim()) return
    if (taskTab === 'edit' && !editSourceAsset) return
    setGenerating(true)
    try {
      const w = alignDim32(width)
      const h = alignDim32(height)
      setWidth(w)
      setHeight(h)

      let maskPath: string | undefined
      const effectiveTask: ImageTaskMode = taskTab === 't2i' ? 't2i' : editSubMode
      if (effectiveTask === 'inpaint' && hasMaskStrokes) {
        const dataUrl = exportMaskDataUrl()
        if (dataUrl) {
          const saved = await window.directStudio.saveTempMask(dataUrl)
          if (saved) maskPath = saved
        }
      }

      const res = await onGenerateImage({
        kind,
        name: name.trim() || `${modelId}_${effectiveTask}`,
        prompt,
        task: effectiveTask,
        sourceAssetId: taskTab === 'edit' ? editSourceAsset?.id : undefined,
        maskImagePath: maskPath,
        denoise: effectiveTask === 'inpaint' ? denoise : undefined,
        snapback: taskTab === 'edit' ? snapback : undefined,
        model: modelId,
        customCheckpoint: modelId === 'custom' ? customCheckpoint : undefined,
        resolution: resolutionTier !== 'custom' ? resolutionTier : undefined,
        aspectRatio,
        width: w,
        height: h,
        steps,
        seed,
        sampler,
        cfg,
        useSkinLora,
        loraPath: loraPath.trim() || undefined,
        loraStrength,
        facefix: facefix || undefined,
        diffDiffusion: effectiveTask === 'inpaint' && diffDiffusion ? true : undefined,
        upscaler,
        refAssetIds
      })
      if (res?.assetId) {
        if (taskTab === 'edit' && editSourceAsset?.filePath) {
          setComparePair({ leftPath: editSourceAsset.filePath, outputAssetId: res.assetId, kind: 'edit' })
          setCompareOriginal(true)
        } else {
          setComparePair(null)
          setCompareOriginal(false)
        }
        onSelectAsset(res.assetId)
        setLastMeta({
          model: res.model || modelId,
          wallSec: res.wallSec || 0,
          peakVram: res.peakVram || '',
          task: res.task || effectiveTask
        })
      }
    } finally {
      setGenerating(false)
    }
  }

  const handleQuickUpscale = async (engine: UpscalerEngineId) => {
    const sourceAsset = previewAsset
    if (!sourceAsset || quickUpscaling || generating || busy) return
    setQuickUpscaling(true)
    try {
      const res = await onUpscaleAsset(sourceAsset, engine)
      const nextAssetId = res && typeof res === 'object' && typeof res.assetId === 'string' ? res.assetId : ''
      if (nextAssetId) {
        onSelectAsset(nextAssetId)
        setComparePair({ leftPath: sourceAsset.filePath, outputAssetId: nextAssetId, kind: 'upscale' })
        setCompareOriginal(true)
      }
    } finally {
      setQuickUpscaling(false)
    }
  }

  const reuseFromAsset = (a: StudioAsset) => {
    if (a.prompt) setPrompt(a.prompt)
    if (a.kind === 'character' || a.kind === 'prop' || a.kind === 'scene') setKind(a.kind)
    setName(`${a.name}_v2`)
    if (a.width > 0 && a.height > 0) {
      setWidth(alignDim32(a.width))
      setHeight(alignDim32(a.height))
      setResolutionTier('custom')
    }
    const modelTag = a.tags.find((tag) => tag.startsWith('model:'))
    if (modelTag) {
      const m = modelTag.slice('model:'.length) as ImageModelId
      if (models.some((item) => item.id === m)) setModelId(m)
    }
  }

  const mpText = ((alignDim32(width) * alignDim32(height)) / 1_000_000).toFixed(2)
  const modelTagOnPreview = previewAsset?.tags.find((tag) => tag.startsWith('model:'))?.slice(6) || ''
  const previewWallSec = previewAsset ? parseAssetWallSeconds(previewAsset.tags) : 0
  const taskTagOnPreview = previewAsset?.tags.find((tag) => tag.startsWith('task:'))?.slice(5) || ''
  const isInpaintPainting = taskTab === 'edit' && editSubMode === 'inpaint' && Boolean(editSourceAsset)
  const isIdeogramSelected = modelId === 'ideogram_4_6' || (modelId === 'custom' && customCheckpoint.toLowerCase().includes('ideogram'))

  const resolvedMissingCap: MissingCapabilityInfo | null = useMemo(() => {
    if (isCanvasCliImageModel(modelId)) return null
    if (missingCapabilityInfo) return missingCapabilityInfo
    if (!capabilities) return null
    const modelCapId = IMAGE_MODEL_TO_CAPABILITY[modelId]
    const primaryMissing = resolveMissingCapabilityFromMap(modelCapId, capabilities, activeLang)
    if (primaryMissing) return primaryMissing
    if (upscaler !== 'none') {
      return resolveMissingCapabilityFromMap(upscaler, capabilities, activeLang)
    }
    return null
  }, [missingCapabilityInfo, capabilities, modelId, upscaler, activeLang])

  return (
    <main className="image-studio-main" data-testid="region-image-studio">
      {/* Left Column: Task Mode (T2I vs Image Edit), Model Selector, Resolution, Aspect Ratio & Controls */}
      <aside className="panel" data-testid="image-studio-controls">
        <div className="panel-header">
          <span className="panel-title">{t('imgPanelTitle')}</span>
          <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
            {activeModel.label}
          </span>
        </div>

        <div className="panel-body img-controls-body">
          {/* 0. Task Mode Switch: Text-to-Image vs Image Editing */}
          <div className="task-switch" data-testid="image-task-switch" style={{ marginBottom: 0 }}>
            <button
              type="button"
              data-testid="image-task-t2i"
              className={`task-switch-btn ${taskTab === 't2i' ? 'active' : ''}`}
              onClick={() => switchTaskTab('t2i')}
            >
              <StudioIcon name="spark" size={13} style={{ marginRight: 5 }} />
              {t('imgTabT2i')}
            </button>
            <button
              type="button"
              data-testid="image-task-edit"
              className={`task-switch-btn ${taskTab === 'edit' ? 'active' : ''}`}
              onClick={() => switchTaskTab('edit')}
            >
              <StudioIcon name="brush" size={13} style={{ marginRight: 5 }} />
              {t('imgTabEdit')}
            </button>
          </div>

          {/* 0b. Image Edit Source & Submode Controls */}
          {taskTab === 'edit' && (
            <div className="edit-box" data-testid="edit-controls-panel" style={{ marginBottom: 0 }}>
              <div className="field-label" style={{ marginBottom: 6 }}>
                <span>{t('imgEditSourceLabel')}</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={async () => {
                      const imp = await onImportLocalImage(kind)
                      if (imp) startEditWithAsset(imp)
                    }}
                  >
                    <StudioIcon name="folder" size={12} style={{ marginRight: 4 }} />
                    {t('imgBtnImportLocal')}
                  </button>
                  {editSourceAsset && editSourceAsset.width > 0 && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => {
                        setWidth(alignDim32(editSourceAsset.width))
                        setHeight(alignDim32(editSourceAsset.height))
                        setResolutionTier('custom')
                      }}
                    >
                      <StudioIcon name="ruler" size={12} style={{ marginRight: 4 }} />
                      {t('imgBtnMatchSourceSize')}
                    </button>
                  )}
                </div>
              </div>

              {editSourceAsset ? (
                <div className="edit-source-row">
                  <img
                    className="edit-source-thumb"
                    src={buildMediaUrl(editSourceAsset.filePath)}
                    alt={editSourceAsset.name}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <select
                      className="select"
                      data-testid="edit-source-select"
                      value={editSourceAsset.id}
                      onChange={(e) => {
                        const found = imageAssets.find((x) => x.id === e.target.value)
                        if (found) startEditWithAsset(found)
                      }}
                      style={{ marginBottom: 4 }}
                    >
                      {imageAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.width}×{a.height})
                        </option>
                      ))}
                    </select>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {t('imgSourceSize', { width: editSourceAsset.width, height: editSourceAsset.height })}
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 11, color: 'var(--amber)', marginBottom: 6 }}>
                  {t('imgEditNoSource')}
                </div>
              )}

              <div className="grid-2" style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  data-testid="edit-submode-instruction"
                  className={`tier-btn ${editSubMode === 'edit' ? 'active' : ''}`}
                  onClick={() => setEditSubMode('edit')}
                >
                  {t('imgEditSubInstruction')}
                </button>
                <button
                  type="button"
                  data-testid="edit-submode-inpaint"
                  className={`tier-btn ${editSubMode === 'inpaint' ? 'active' : ''}`}
                  onClick={() => setEditSubMode('inpaint')}
                >
                  {t('imgEditSubInpaint')}
                </button>
              </div>

              {editSubMode === 'edit' && isIdeogramSelected && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-dim)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="toggle-snapback"
                    checked={snapback}
                    onChange={(e) => setSnapback(e.target.checked)}
                  />
                  <span>{t('imgEditSnapback')}</span>
                </label>
              )}

              {editSubMode === 'inpaint' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {isIdeogramSelected && (
                    <div style={{ fontSize: 11, color: 'var(--amber)', lineHeight: 1.4 }}>
                      <StudioIcon name="alert" size={12} style={{ marginRight: 4 }} />
                      {t('imgInpaintIdeogramWarn')}
                      <button
                        type="button"
                        className="btn btn-xs"
                        style={{ marginLeft: 6 }}
                        onClick={() => applyModelSelection('h3_image')}
                      >
                        {t('imgBtnSwitchH3Image')}
                      </button>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11 }}>
                    <span>{t('imgDenoiseLabel')} <b>{denoise.toFixed(2)}</b></span>
                    <input
                      type="range"
                      data-testid="input-denoise"
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={denoise}
                      onChange={(e) => setDenoise(Number(e.target.value))}
                      style={{ width: 130 }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11 }}>
                    <span>{t('imgBrushSize', { size: brushSize })}</span>
                    <input
                      type="range"
                      min={10}
                      max={96}
                      step={2}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      style={{ width: 95 }}
                    />
                    <button type="button" className="btn btn-xs" data-testid="btn-img-mask-undo" onClick={undoMaskStroke} disabled={!hasMaskStrokes}>
                      {t('imgMaskUndo')}
                    </button>
                    <button type="button" className="btn btn-xs" data-testid="btn-img-mask-clear" onClick={clearMaskCanvas} disabled={!hasMaskStrokes}>
                      {t('imgMaskClear')}
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    {hasMaskStrokes ? `✓ ${t('imgMaskDrawnHint')}` : t('imgMaskEmptyHint')}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 2 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        data-testid="toggle-img-facefix"
                        checked={facefix}
                        onChange={(e) => setFacefix(e.target.checked)}
                      />
                      <span>{t('imgFacefixLabel')}</span>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        data-testid="toggle-img-diff-diffusion"
                        checked={diffDiffusion}
                        onChange={(e) => setDiffDiffusion(e.target.checked)}
                      />
                      <span>{t('imgDiffDiffusionLabel')}</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Section 1: Core Prompt & Asset Identity (immediately accessible at 1280x800 without scrolling) */}
          <div className="img-section-card" data-testid="image-section-prompt">
            <div style={{ display: 'grid', gridTemplateColumns: '94px 1fr', gap: 6 }}>
              <select
                className="select"
                aria-label={t('imgAssetKindLabel')}
                value={kind}
                onChange={(e) => setKind(e.target.value as 'character' | 'prop' | 'scene')}
              >
                <option value="character">{t('assetsTabCharacter')}</option>
                <option value="prop">{t('assetsTabProp')}</option>
                <option value="scene">{t('assetsTabScene')}</option>
              </select>
              <input
                className="input"
                aria-label={t('imgAssetNameLabel')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('imgAssetNameLabel')}
              />
            </div>

            <div className="field">
              <div className="field-label">
                <span>{taskTab === 'edit' ? t('imgPromptEditLabel') : t('imgPromptT2iLabel')}</span>
                <span style={{ color: 'var(--text-faint)' }}>{taskTab === 'edit' ? t('imgPromptEditSub') : t('imgPromptT2iSub')}</span>
              </div>
              <PromptTextarea
                inputRef={promptTextareaRef}
                className="textarea"
                data-testid="image-studio-prompt"
                value={prompt}
                onChange={setPrompt}
                placeholder={taskTab === 'edit' ? t('imgPromptEditPlaceholder') : t('imgPromptT2iPlaceholder')}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                {taskTab === 'edit'
                  ? EDIT_PRESETS.map((p) => (
                      <button key={p.labelKey} type="button" className="btn btn-xs" onClick={() => setPrompt(p.prompt)}>
                        <StudioIcon name={p.icon} size={11} style={{ marginRight: 4 }} />
                        {t(p.labelKey)}
                      </button>
                    ))
                  : T2I_PRESETS.map((p) => (
                      <button
                        key={p.labelKey}
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          setKind(p.kind)
                          setPrompt(p.prompt)
                        }}
                      >
                        <StudioIcon name={p.icon} size={11} style={{ marginRight: 4 }} />
                        {t(p.labelKey)}
                      </button>
                    ))}
              </div>
            </div>
          </div>

          {/* Section 2: Model & Resolution Quality (compact single-screen layout) */}
          <div className="img-section-card" data-testid="image-section-model">
            <div className="img-param-tabs" role="tablist" aria-label={t('imgPanelTitle')}>
              <button
                type="button"
                role="tab"
                data-testid="image-param-tab-model"
                className={`img-param-tab ${paramSection === 'model' ? 'active' : ''}`}
                aria-selected={paramSection === 'model'}
                onClick={() => setParamSection('model')}
              >
                {t('imgParamTabModel')}
              </button>
              <button
                type="button"
                role="tab"
                data-testid="image-param-tab-canvas"
                className={`img-param-tab ${paramSection === 'canvas' ? 'active' : ''}`}
                aria-selected={paramSection === 'canvas'}
                onClick={() => setParamSection('canvas')}
              >
                {t('imgParamTabCanvas')}
              </button>
            </div>

            <div data-testid="image-model-settings-pane" hidden={paramSection !== 'model'}>
            <div className="field">
              <div className="field-label">
                <span>{t('imgModelSectionLabel')}</span>
                <span style={{ color: activeModel.available ? 'var(--green)' : 'var(--amber)' }}>
                  {activeModel.available ? `● ${t('imgModelReady')}` : `○ ${t('imgModelMissing')}`}
                </span>
              </div>
              <div className="primary-model-grid" data-testid="image-model-selector">
                {models
                  .filter((m) => m.id === 'ideogram_4_6' || m.id === 'h3_image')
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      data-testid={`image-model-card-${m.id}`}
                      className={`primary-model-card ${modelId === m.id ? 'active' : ''}`}
                      onClick={() => applyModelSelection(m.id)}
                      title={m.description}
                    >
                      <div className="model-card-top">
                        <span className="model-card-title">{m.label}</span>
                        <span className={`model-dot ${m.available ? 'ok' : 'warn'}`} />
                      </div>
                      <div className="model-card-sub">
                        <span className="quant-pill">{m.detectedQuant || 'INT8'}</span>
                        <span>{t('imgStepsCount', { steps: m.defaultSteps })}</span>
                      </div>
                    </button>
                  ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 5 }}>
                <button
                  type="button"
                  className={`btn btn-xs img-extra-models-toggle ${showExtraModels ? 'active' : ''}`}
                  data-testid="btn-toggle-extra-models"
                  aria-expanded={showExtraModels}
                  onClick={() => setShowExtraModels(!showExtraModels)}
                >
                  {showExtraModels ? `▾ ${t('imgHideExtraModels')}` : `▸ ${t('imgShowExtraModels')}`}
                </button>
                {activeModel.repoUrl && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => window.directStudio.openPath(activeModel.repoUrl!)}
                    title={activeModel.repoUrl}
                  >
                    {t('imgHfRepo')}
                    <StudioIcon name="external" size={11} style={{ marginLeft: 4 }} />
                  </button>
                )}
              </div>

              {showExtraModels && (
                <div className="model-grid" style={{ marginTop: 5 }} data-testid="extra-model-grid">
                  {models
                    .filter((m) => m.id !== 'ideogram_4_6' && m.id !== 'h3_image')
                    .map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`image-model-card-${m.id}`}
                        className={`primary-model-card extra-model-card ${modelId === m.id ? 'active' : ''}`}
                        aria-pressed={modelId === m.id}
                        onClick={() => applyModelSelection(m.id)}
                        title={m.description}
                      >
                        <div className="model-card-top">
                          <span className="model-card-title">{m.label}</span>
                          <span className={`model-dot ${m.available ? 'ok' : 'warn'}`} />
                        </div>
                        <div className="model-card-sub">
                          <span>{m.family.toUpperCase()}</span>
                          <span>{t('imgStepsCount', { steps: m.defaultSteps })}</span>
                        </div>
                      </button>
                    ))}
                </div>
              )}

              {activeModel.missingFiles && activeModel.missingFiles.length > 0 && (
                <div className="missing-box" data-testid="model-missing-box">
                  <div><b>{t('imgMissingComponentsTitle')}</b></div>
                  {activeModel.missingFiles.map((mf) => (
                    <div key={mf}>• {mf}</div>
                  ))}
                </div>
              )}
            </div>

            {modelId === 'custom' && (
              <div className="field" style={{ padding: 7, background: 'var(--panel)', borderRadius: 7, border: '1px solid var(--stroke)' }}>
                <label className="field-label">{t('imgCustomCkptLabel')}</label>
                {hwStatus?.discoveredCheckpoints && hwStatus.discoveredCheckpoints.length > 0 && (
                  <select
                    className="select"
                    value={customCheckpoint}
                    onChange={(e) => setCustomCheckpoint(e.target.value)}
                    style={{ marginBottom: 6 }}
                  >
                    <option value="">{t('imgCustomCkptPickPlaceholder')}</option>
                    {hwStatus.discoveredCheckpoints.map((ck) => (
                      <option key={ck.path || ck.name} value={ck.path || ck.name}>
                        {ck.name} ({ck.family || 'ckpt'})
                      </option>
                    ))}
                  </select>
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder={t('imgCustomCkptInputPlaceholder')}
                    value={customCheckpoint}
                    onChange={(e) => setCustomCheckpoint(e.target.value)}
                  />
                  <button type="button" className="btn btn-xs" onClick={() => void handlePickCustomCheckpoint()}>
                    {t('imgBtnBrowse')}
                  </button>
                </div>
              </div>
            )}

            </div>

            <div data-testid="image-canvas-settings-pane" hidden={paramSection !== 'canvas'}>
            <div className="field">
              <div className="field-label">
                <span>{t('imgResolutionTierLabel')}</span>
                <span style={{ color: 'var(--text-faint)' }}>{alignDim32(width)}×{alignDim32(height)} · {mpText} MP</span>
              </div>
              <div className="tier-segment" data-testid="image-resolution-tier">
                {resolutionTiers.map((tier) => (
                  <button
                    key={tier.id}
                    type="button"
                    data-testid={`res-tier-${tier.id}`}
                    className={`tier-btn ${resolutionTier === tier.id ? 'active' : ''}`}
                    onClick={() => applyTierAndRatio(tier.id, aspectRatio)}
                    title={tier.hint}
                  >
                    <span>{tier.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="res-tier-custom"
                  className={`tier-btn ${resolutionTier === 'custom' ? 'active' : ''}`}
                  onClick={() => setResolutionTier('custom')}
                >
                  {t('commonCustom')}
                </button>
              </div>
            </div>

            <div className="field">
              <div className="ratio-grid" data-testid="image-aspect-ratio">
                {IMAGE_ASPECT_RATIOS.map((r) => {
                  const maxSide = 12
                  const scale = r.rw >= r.rh ? maxSide / r.rw : maxSide / r.rh
                  const boxW = Math.max(5, Math.round(r.rw * scale))
                  const boxH = Math.max(5, Math.round(r.rh * scale))
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-testid={`ratio-${r.id.replace(':', '-')}`}
                      className={`ratio-btn ${aspectRatio === r.id && resolutionTier !== 'custom' ? 'active' : aspectRatio === r.id ? 'soft' : ''}`}
                      onClick={() => applyTierAndRatio(resolutionTier === 'custom' ? '1k' : resolutionTier, r.id)}
                    >
                      <span className="ratio-glyph" style={{ width: boxW, height: boxH }} />
                      <span>{r.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="dim-row">
              <div className="dim-input-wrap">
                <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>W</span>
                <input
                  type="number"
                  className="input"
                  data-testid="image-width-input"
                  step={32}
                  min={64}
                  max={8192}
                  value={width}
                  onChange={(e) => {
                    setResolutionTier('custom')
                    setWidth(Number(e.target.value) || 1024)
                  }}
                  onBlur={() => setWidth(alignDim32(width))}
                />
              </div>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-swap-dims"
                onClick={swapDimensions}
                title={t('imgSwapDimsTitle')}
              >
                ⇄
              </button>
              <div className="dim-input-wrap">
                <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>H</span>
                <input
                  type="number"
                  className="input"
                  data-testid="image-height-input"
                  step={32}
                  min={64}
                  max={8192}
                  value={height}
                  onChange={(e) => {
                    setResolutionTier('custom')
                    setHeight(Number(e.target.value) || 1024)
                  }}
                  onBlur={() => setHeight(alignDim32(height))}
                />
              </div>
            </div>

            {resolutionTier === '2k' && (modelId === 'fasth3_omniref_still' || modelId === 'h3_fl2va_still' || modelId === 'h3_ref2va_still') && (
              <div style={{ fontSize: 11, color: 'var(--amber)', lineHeight: 1.4 }}>
                <StudioIcon name="bulb" size={12} style={{ marginRight: 4 }} />
                {t('img2kVideoStillTip')}
              </div>
            )}
            </div>

            <div className="img-output-summary" data-testid="image-output-summary">
              <span className="img-output-label">{t('imgOutputNow')}</span>
              <span className="img-output-model" title={activeModel.label}>{activeModel.label}</span>
              <span className="img-output-dims mono">
                {alignDim32(width)}×{alignDim32(height)} · {aspectRatio} · {mpText} MP
              </span>
            </div>
          </div>

          {/* Section 3: Collapsible Advanced Sampling, LoRA, Presets & Reference Assets */}
          <div className="img-accordion" data-testid="image-section-advanced">
            <button
              type="button"
              className="img-accordion-trigger"
              data-testid="btn-image-toggle-advanced"
              aria-expanded={showAdvancedParams}
              onClick={() => setShowAdvancedParams((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <StudioIcon name="sliders" size={12} />
                <span>{showAdvancedParams ? '▾' : '▸'} {t('imgStepsLabel')} · LoRA · --ref</span>
              </span>
              <span className="img-accordion-summary">
                {steps} · {sampler} · CFG {cfg}{refAssetIds.length > 0 ? ` · ${t('imgRefsSelected', { count: refAssetIds.length })}` : ''}
              </span>
            </button>

            {showAdvancedParams && (
              <div className="img-accordion-body">
                <div className="grid-3">
                  <div className="field">
                    <label className="field-label">{t('imgStepsLabel')}</label>
                    <input type="number" className="input" min={1} max={50} value={steps} onChange={(e) => setSteps(Math.max(1, Math.min(50, Number(e.target.value) || 8)))} />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('imgSamplerLabel')}</label>
                    <select className="select" value={sampler} onChange={(e) => setSampler(e.target.value)}>
                      <option value="euler">euler</option>
                      <option value="dpmpp_2m">dpmpp_2m</option>
                      <option value="heun">heun</option>
                      <option value="lcm">lcm</option>
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label">CFG</label>
                    <input type="number" className="input" step={0.5} min={1} max={10} value={cfg} onChange={(e) => setCfg(Math.max(1, Number(e.target.value) || 1))} />
                  </div>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label className="field-label">
                      <span>Seed</span>
                      <button type="button" className="btn btn-xs" onClick={() => setSeed(Math.floor(Math.random() * 90000000) + 10000000)}>
                        <StudioIcon name="dice" size={11} style={{ marginRight: 3 }} />
                        {t('imgRandomSeed')}
                      </button>
                    </label>
                    <input type="number" className="input" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 20261216)} />
                  </div>
                  <div className="field">
                    <label className="field-label">{t('imgPostUpscalerLabel')}</label>
                    <select className="select" value={upscaler} onChange={(e) => setUpscaler(e.target.value as 'none' | UpscalerEngineId)}>
                      <option value="none">{t('imgUpscalerNone')}</option>
                      <option value="relayvsr_x2">{t('imgUpscalerRelayX2')}</option>
                      <option value="relayvsr_x4">RelayVSR 4× (4K)</option>
                      <option value="seedvr2_3b">SeedVR2 3B</option>
                      <option value="seedvr2_7b">{t('imgUpscalerSeedvr27b')}</option>
                      <option value="seedvr2_7b_sharp">SeedVR2 7B Sharp</option>
                      <option value="taomate_refvsr">TaoMate-RefVSR</option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <div className="field-label">
                    <span>{t('imgLoraLabel', { strength: loraStrength.toFixed(2) })}</span>
                    {modelId === 'ideogram_4_6' && !loraPath && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                        <input type="checkbox" checked={useSkinLora} onChange={(e) => setUseSkinLora(e.target.checked)} />
                        <span>Skin LoRA (:fold)</span>
                      </label>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                    <select className="select" value={loraPath} onChange={(e) => setLoraPath(e.target.value)}>
                      <option value="">{t('imgLoraNone')}</option>
                      {(hwStatus?.discoveredLoras || []).map((lr) => (
                        <option key={lr.path} value={lr.path}>{lr.name}</option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-xs" onClick={() => void handlePickLora()}>
                      {t('imgBtnFile')}
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={loraStrength}
                    onChange={(e) => setLoraStrength(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <StudioI18nProvider lang={activeLang}>
                    <DirectorPresetDrawer
                      testIdPrefix="img-director-presets"
                      onApplySnippet={(snip) => setPrompt((prev) => appendPresetSnippet(prev, snip))}
                    />
                  </StudioI18nProvider>
                </div>

                {imageAssets.length > 0 && (
                  <div className="field">
                    <div className="field-label">
                      <span>{taskTab === 'edit' ? t('imgRefsEditLabel') : t('imgRefsT2iLabel')}</span>
                      <span style={{ color: 'var(--text-faint)' }}>{t('imgRefsSelected', { count: refAssetIds.length })}</span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {imageAssets.slice(0, 8).map((a) => {
                        const selected = refAssetIds.includes(a.id)
                        return (
                          <button
                            key={a.id}
                            type="button"
                            className={`btn btn-xs ${selected ? 'uxsa-selected' : ''}`}
                            onClick={() => toggleRefAsset(a.id)}
                            title={a.name}
                          >
                            {selected ? '✓ ' : '+ '}{a.name.slice(0, 12)}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Inline Kitty Preview Control (compact single row, always accessible) */}
          <div className="kitty-bar" data-testid="kitty-preview-bar" style={{ marginBottom: 0 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="toggle-kitty-preview"
                checked={(previewConfig?.previewMode || 'on') !== 'off'}
                onChange={(e) =>
                  void onUpdatePreviewConfig({
                    previewMode: e.target.checked ? 'on' : 'off',
                    previewProto: 'kitty'
                  })
                }
              />
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title={t('uxsaInlinePreviewTitle')}>
                <StudioIcon name="eye" size={12} />
                {t('uxsaInlinePreview')}
              </span>
            </label>
            <select
              className="select"
              data-testid="select-kitty-scale"
              style={{ width: 76, padding: '2px 5px' }}
              value={String(previewConfig?.previewScale ?? 1)}
              onChange={(e) => void onUpdatePreviewConfig({ previewScale: Number(e.target.value) || 1 })}
              disabled={(previewConfig?.previewMode || 'on') === 'off'}
              title={t('imgKittyScaleTitle')}
            >
              <option value="0.5">0.5×</option>
              <option value="1">1.0×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2.0×</option>
            </select>
          </div>
        </div>

        <div className="img-studio-footer">
          {resolvedMissingCap && (
            <MissingCapabilityBanner
              info={resolvedMissingCap}
              lang={activeLang}
              onOpenModelDownload={onOpenModelDownload}
            />
          )}
          <button
            type="button"
            className="btn uxsa-btn-strong"
            data-testid="btn-image-studio-generate"
            style={{ width: '100%', padding: '8px 12px', fontSize: 13 }}
            title={
              resolvedMissingCap
                ? t('capBlockedTooltip', { capability: resolvedMissingCap.capabilityName })
                : undefined
            }
            disabled={
              busy ||
              generating ||
              Boolean(resolvedMissingCap) ||
              !prompt.trim() ||
              (taskTab === 'edit' && !editSourceAsset) ||
              (modelId === 'custom' && !customCheckpoint.trim())
            }
            onClick={() => void handleGenerate()}
          >
            {generating ? (
              <>
                <StudioIcon name="hourglass" size={13} style={{ marginRight: 5 }} />
                {t('imgBtnGenerating')}
              </>
            ) : taskTab === 'edit' ? (
              <>
                <StudioIcon name="brush" size={13} style={{ marginRight: 5 }} />
                {t('imgBtnApplyEdit', { width: alignDim32(width), height: alignDim32(height) })}
              </>
            ) : (
              <>
                <StudioIcon name="spark" size={13} style={{ marginRight: 5 }} />
                {t('imgBtnGenerate', { width: alignDim32(width), height: alignDim32(height) })}
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Center Column: Shared MediaViewer (Mask Painting + Original Compare + Grouped Toolbar) */}
      <MediaViewer
        lang={activeLang}
        regionTestId="image-studio-canvas"
        title={
          isInpaintPainting
            ? t('imgInpaintCanvasTitle', { name: editSourceAsset?.name || '' })
            : previewAsset
              ? previewAsset.name
              : t('imgPreviewTitle')
        }
        subtitle={
          previewAsset && !isInpaintPainting
            ? `${previewAsset.width}×${previewAsset.height}${modelTagOnPreview ? ` · ${modelTagOnPreview}` : ''}${taskTagOnPreview && taskTagOnPreview !== 't2i' ? ` · ${taskTagOnPreview}` : ''}${previewWallSec > 0 ? ` · ${previewWallSec.toFixed(2)}s` : ''}${lastMeta?.peakVram ? ` · ${lastMeta.peakVram}` : ''}`
            : undefined
        }
        cornerOverlay={
          previewWallSec > 0 && previewAsset && !isInpaintPainting ? (
            <span className="img-gen-time-badge" data-testid="image-preview-elapsed-badge" data-wall-sec={previewWallSec}>
              <StudioIcon name="clock" size={11} /> {t('imgGenElapsedBadge', { sec: previewWallSec.toFixed(2) })}
            </span>
          ) : undefined
        }
        mediaPath={previewAsset?.filePath || ''}
        upscaleTarget={
          previewAsset
            ? { inputPath: previewAsset.filePath, assetId: previewAsset.id, title: previewAsset.name }
            : null
        }
        busy={busy || generating || quickUpscaling}
        canCompare={Boolean(previewAsset && comparePair && previewAsset.id === comparePair.outputAssetId && previewAsset.filePath !== comparePair.leftPath && !isInpaintPainting)}
        compareActive={compareOriginal}
        compareLabel={comparePair?.kind === 'upscale' ? t('upsCompareLabel') : t('imgCompareLabel')}
        compareButtonTestId="btn-image-compare"
        splitCompareTestId="image-split-compare"
        compareAspectRatio={previewAsset ? `${previewAsset.width || 1}/${previewAsset.height || 1}` : undefined}
        compareLeft={comparePair && previewAsset && previewAsset.id === comparePair.outputAssetId && !isInpaintPainting ? { path: comparePair.leftPath, label: t('imgCompareOriginal') } : null}
        compareRight={previewAsset ? { path: previewAsset.filePath, label: comparePair?.kind === 'upscale' ? t('imgCompareUpscaled') : t('imgCompareEdited') } : null}
        onToggleCompare={() => setCompareOriginal((v) => !v)}
        onQuickUpscale={previewAsset && !isInpaintPainting ? (eng) => void handleQuickUpscale(eng) : undefined}
        onOpenUpscaleDrawer={previewAsset && !isInpaintPainting ? onOpenUpscaleDrawer : undefined}
        onOpenUpscalePage={previewAsset && !isInpaintPainting && onOpenUpscaleWithAsset ? () => onOpenUpscaleWithAsset(previewAsset) : undefined}
        onBakeRefMod={previewAsset && !isInpaintPainting ? () => void onBakeRefMod(previewAsset) : undefined}
        onInspectKitty={previewAsset && !isInpaintPainting ? () => void onInspectKittyPreview(previewAsset) : undefined}
        kittyButtonTestId="btn-kitty-preview"
        onOpenFolder={previewAsset && !isInpaintPainting ? onOpenFolder : undefined}
        livePreview={livePreview}
        livePreviewActive={generating || livePreview?.active}
        livePreviewTestId="image-kitty-live-hud"
        emptyContent={
          <div className="dc-empty-state-card" data-testid="image-studio-empty-card">
            <div className="dc-empty-state-icon" aria-hidden="true">
              <StudioIcon name="palette" size={20} />
            </div>
            <div className="dc-empty-state-title">{t('imgEmptyTitle')}</div>
            <div className="dc-empty-state-desc">{t('imgEmptyDesc')}</div>
            <div className="dc-empty-state-actions">
              <button
                type="button"
                className="btn btn-xs uxsa-btn-strong"
                onClick={() => promptTextareaRef.current?.focus()}
              >
                <StudioIcon name="spark" size={12} />
                <span>{t('imgTabT2i')}</span>
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={async () => {
                  const imp = await onImportLocalImage(kind)
                  if (imp) startEditWithAsset(imp)
                }}
              >
                <StudioIcon name="folder" size={12} />
                <span>{t('imgBtnImportLocal')}</span>
              </button>
            </div>
          </div>
        }
        viewportOverride={
          isInpaintPainting && editSourceAsset ? (
            <div className="canvas-edit-stage">
              <img
                src={buildMediaUrl(editSourceAsset.filePath)}
                alt={editSourceAsset.name}
                className="monitor-media"
                draggable={false}
              />
              <canvas
                ref={maskCanvasRef}
                data-testid="inpaint-mask-canvas"
                className="inpaint-mask-canvas"
                width={editSourceAsset.width > 0 ? editSourceAsset.width : 1024}
                height={editSourceAsset.height > 0 ? editSourceAsset.height : 1024}
                onPointerDown={(e) => {
                  drawingRef.current = true
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drawBrushAt(e, true)
                }}
                onPointerMove={(e) => {
                  if (!drawingRef.current) return
                  drawBrushAt(e, false)
                }}
                onPointerUp={() => {
                  if (!drawingRef.current) return
                  drawingRef.current = false
                  const cv = maskCanvasRef.current
                  const ctx = cv?.getContext('2d')
                  if (cv && ctx) {
                    maskHistoryRef.current.push(ctx.getImageData(0, 0, cv.width, cv.height))
                  }
                }}
                onPointerLeave={() => {
                  drawingRef.current = false
                }}
              />
            </div>
          ) : undefined
        }
        footerBar={
          <div className="monitor-bar">
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              {previewAsset && (
                <>
                  <button
                    className="btn btn-xs"
                    disabled={busy || generating}
                    onClick={() => startEditWithAsset(previewAsset)}
                  >
                    <StudioIcon name="brush" size={12} style={{ marginRight: 4 }} />
                    {t('imgActionEditAsSource')}
                  </button>
                  <button
                    className="btn btn-xs"
                    disabled={busy || generating || !hasSelectedShot}
                    onClick={() => void onBindAsFirstFrame(previewAsset)}
                  >
                    <StudioIcon name="pin" size={12} style={{ marginRight: 4 }} />
                    {t('imgActionSetFirstFrame')}
                  </button>
                  <button
                    className="btn btn-xs"
                    disabled={busy || generating}
                    onClick={() => void onCreateShotFromImage(previewAsset)}
                  >
                    <StudioIcon name="clapper" size={12} style={{ marginRight: 4 }} />
                    {t('imgActionCreateShot')}
                  </button>
                </>
              )}
            </div>
            <span style={{ color: 'var(--text-faint)', fontSize: 11, maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {previewAsset?.prompt || t('imgFooterFallback')}
            </span>
          </div>
        }
      />

      {/* Right Column: Compact Shared AssetBrowser (Image Gallery) */}
      <AssetBrowser
        variant="compact"
        lang={activeLang}
        assets={assets}
        selectedAssetId={previewAsset?.id || ''}
        hasSelectedShot={hasSelectedShot}
        busy={busy}
        title={t('imgGalleryTitle', { count: imageAssets.length })}
        regionTestId="image-studio-gallery"
        searchTestId="image-gallery-search"
        imageOnly
        reverseOrder
        emptyHint={
          <>
            {t('imgGalleryEmptyLine1')}<br />{t('imgGalleryEmptyLine2')}
          </>
        }
        onSelectAsset={onSelectAsset}
        onBindShot={hasSelectedShot ? async (a, role) => {
          if (role === 'first_frame') await onBindAsFirstFrame(a)
        } : undefined}
        onEditImageAsset={startEditWithAsset}
        onReuseImagePrompt={reuseFromAsset}
        onOpenUpscaleDrawer={onOpenUpscaleDrawer}
        onInspectKitty={onInspectKittyPreview}
        onOpenFolder={onOpenFolder}
        onDeleteAsset={onDeleteAsset}
      />
    </main>
  )
}
