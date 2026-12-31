// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { CanvasCliClient, CanvasCliError, type CanvasCliImageRequest } from './canvasCliClient.ts'

export interface CanvasImportResult {
  ok: boolean
  data: Record<string, unknown>
}

export interface CanvasCliActionDependencies {
  client?: CanvasCliClient
  importAsset: (args: Record<string, unknown>) => Promise<CanvasImportResult>
}

function text(value: unknown): string {
  return String(value ?? '').trim()
}

function sanitizeCanvasValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeCanvasValue)
  if (!value || typeof value !== 'object') return value
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (/^(?:creditConfirmationToken|creditToken|accessToken|apiKey|signedUrl|downloadUrl|authorization)$/i.test(key)) continue
    output[key] = sanitizeCanvasValue(entry)
  }
  return output
}

function findResourceId(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findResourceId(item)
      if (found) return found
    }
    return ''
  }
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  for (const key of ['selectedResourceId', 'resourceId']) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string
  }
  for (const key of ['resourceIds', 'resources', 'outputs', 'items', 'operation', 'result', 'data']) {
    const found = findResourceId(record[key])
    if (found) return found
  }
  return ''
}

function findOperationRef(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findOperationRef(item)
      if (found) return found
    }
    return ''
  }
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  for (const key of ['operationRef', 'submitId']) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string
  }
  for (const entry of Object.values(record)) {
    const found = findOperationRef(entry)
    if (found) return found
  }
  return ''
}

export async function handleCanvasCliAction(
  args: Record<string, unknown>,
  dependencies: CanvasCliActionDependencies
): Promise<CanvasImportResult> {
  const operation = text(args.operation) || 'status'
  const client = dependencies.client ?? new CanvasCliClient({
    command: text(args.command) || undefined,
    profile: text(args.profile) || undefined
  })
  try {
    if (operation === 'status') {
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(await client.status()) } }
    }
    if (operation === 'models') {
      const type = text(args.type) || 'image'
      if (type !== 'image' && type !== 'video' && type !== 'audio') throw new CanvasCliError('CLI_INVALID_MEDIA_TYPE', `Unsupported model type: ${type}`)
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, type, ...(await client.listModels(type)) } }
    }
    if (operation === 'canvases') {
      const count = typeof args.count === 'number' ? args.count : 50
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(await client.listCanvases(count)) } }
    }
    if (operation === 'create_canvas') {
      const name = text(args.name)
      if (!name) throw new CanvasCliError('CLI_INPUT_REQUIRED', 'name is required')
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(await client.createCanvas(name)) } }
    }
    if (operation === 'use_canvas') {
      const canvasId = text(args.canvasId)
      if (!canvasId) throw new CanvasCliError('CLI_INPUT_REQUIRED', 'canvasId is required')
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(await client.useCanvas(canvasId)) } }
    }
    if (operation === 'operation_status') {
      const submitId = text(args.submitId)
      if (!submitId) throw new CanvasCliError('CLI_INPUT_REQUIRED', 'submitId is required')
      return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(await client.operationStatus(submitId, text(args.canvasId) || undefined)) } }
    }
    if (operation === 'create_image') {
      const request: CanvasCliImageRequest = {
        title: text(args.name) || text(args.title),
        mode: (text(args.mode) || 't2i') as CanvasCliImageRequest['mode'],
        prompt: text(args.prompt),
        model: text(args.model),
        resolution: text(args.resolution),
        ratio: text(args.ratio) || undefined,
        count: typeof args.count === 'number' ? args.count : undefined,
        refs: Array.isArray(args.refs) ? args.refs.map(text).filter(Boolean) : undefined,
        canvasId: text(args.canvasId) || undefined,
        dryRun: args.dryRun !== false,
        wait: args.wait !== false,
        creditCeiling: typeof args.creditCeiling === 'number' ? args.creditCeiling : undefined,
        creditToken: text(args.creditToken) || undefined,
        submitId: text(args.submitId) || undefined
      }
      const created = await client.createImage(request)
      if (request.dryRun || !text(args.outputPath)) {
        return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(sanitizeCanvasValue(created) as Record<string, unknown>) } }
      }
      let resolvedCreation = created
      let resourceId = text(args.resourceId) || findResourceId(created)
      if (!resourceId) {
        const submitId = request.submitId || findOperationRef(created)
        if (submitId) {
          const recovered = await client.operationStatus(submitId, request.canvasId)
          resourceId = findResourceId(recovered)
          resolvedCreation = { ...created, operation: recovered }
        }
      }
      if (!resourceId) throw new CanvasCliError('CLI_RESOURCE_ID_REQUIRED', 'A finished resourceId is required for download')
      const downloaded = await client.download(resourceId, text(args.outputPath), request.canvasId)
      const outputPath = text(downloaded.filePath) || text(downloaded.outputPath) || text(downloaded.path) || text(args.outputPath)
      const imported = await dependencies.importAsset({
        path: outputPath,
        kind: text(args.kind) || 'scene',
        name: request.title,
        prompt: request.prompt,
        tags: ['canvas-cli', 'image-generation', `model:${text(args.presetModel) || request.model}`]
      })
      if (!imported.ok) return imported
      return {
        ok: true,
        data: {
          ok: true,
          action: 'canvas_cli',
          operation,
          ...(sanitizeCanvasValue(resolvedCreation) as Record<string, unknown>),
          resourceId,
          outputPath,
          assetId: imported.data.assetId || imported.data.id || ''
        }
      }
    }
    if (operation === 'download') {
      const resourceId = text(args.resourceId)
      const outputPath = text(args.outputPath)
      if (!resourceId) throw new CanvasCliError('CLI_INPUT_REQUIRED', 'resourceId is required')
      if (!outputPath) throw new CanvasCliError('CLI_INPUT_REQUIRED', 'outputPath is required')
      const downloaded = await client.download(resourceId, outputPath, text(args.canvasId) || undefined)
      const downloadedPath = text(downloaded.filePath) || text(downloaded.outputPath) || text(downloaded.path) || outputPath
      if (args.importAsset === false) {
        return { ok: true, data: { ok: true, action: 'canvas_cli', operation, ...(sanitizeCanvasValue(downloaded) as Record<string, unknown>), outputPath: downloadedPath } }
      }
      const imported = await dependencies.importAsset({
        path: downloadedPath,
        kind: text(args.kind) || 'scene',
        name: text(args.name) || resourceId,
        prompt: text(args.prompt),
        tags: ['canvas-cli', 'image-generation']
      })
      if (!imported.ok) return imported
      return {
        ok: true,
        data: {
          ok: true,
          action: 'canvas_cli',
          operation,
          ...(sanitizeCanvasValue(downloaded) as Record<string, unknown>),
          resourceId,
          outputPath: downloadedPath,
          assetId: imported.data.assetId || imported.data.id || ''
        }
      }
    }
    throw new CanvasCliError('CLI_UNKNOWN_OPERATION', `Unsupported canvas_cli operation: ${operation}`)
  } catch (error) {
    if (error instanceof CanvasCliError) {
      return {
        ok: false,
        data: {
          ok: false,
          action: 'canvas_cli',
          operation,
          code: error.code,
          error: error.message,
          retryable: error.retryable,
          details: error.details
        }
      }
    }
    return {
      ok: false,
      data: {
        ok: false,
        action: 'canvas_cli',
        operation,
        code: 'CLI_EXECUTION_FAILED',
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }
}
