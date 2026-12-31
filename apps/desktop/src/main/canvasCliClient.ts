// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { execFile } from 'node:child_process'
import { isAbsolute, normalize } from 'node:path'

export interface CanvasCliImageRequest {
  title: string
  mode: 't2i' | 'i2i'
  prompt: string
  model: string
  resolution: string
  ratio?: string
  count?: number
  refs?: string[]
  canvasId?: string
  dryRun?: boolean
  wait?: boolean
  creditCeiling?: number
  creditToken?: string
  submitId?: string
}

export interface CanvasCliExecution {
  stdout: string
  stderr?: string
}

export type CanvasCliExecutor = (command: string, args: string[]) => Promise<CanvasCliExecution>

export interface CanvasCliClientOptions {
  command?: string
  profile?: string
  executor?: CanvasCliExecutor
}

export class CanvasCliError extends Error {
  readonly code: string
  readonly retryable: boolean
  readonly details: Record<string, unknown>

  constructor(code: string, message: string, retryable = false, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'CanvasCliError'
    this.code = code
    this.retryable = retryable
    this.details = details
  }
}

const defaultExecutor: CanvasCliExecutor = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error && !stdout) {
      reject(error)
      return
    }
    resolve({ stdout, stderr })
  })
})

function requiredText(value: unknown, field: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new CanvasCliError('CLI_INPUT_REQUIRED', `${field} is required`)
  return text
}

function optionalText(value: unknown): string {
  return String(value ?? '').trim()
}

export function buildCanvasImageArgs(request: CanvasCliImageRequest): string[] {
  const title = requiredText(request.title, 'title')
  const mode = requiredText(request.mode, 'mode')
  if (mode !== 't2i' && mode !== 'i2i') throw new CanvasCliError('CLI_INVALID_MODE', `Unsupported image mode: ${mode}`)
  const prompt = requiredText(request.prompt, 'prompt')
  const model = requiredText(request.model, 'model')
  const resolution = requiredText(request.resolution, 'resolution')
  const args = ['node', 'create', 'image', '--title', title, '--mode', mode, '--prompt', prompt, '--model', model, '--resolution', resolution]
  const ratio = optionalText(request.ratio)
  if (ratio) args.push('--ratio', ratio)
  if (request.canvasId) args.push('--project-id', requiredText(request.canvasId, 'canvasId'))
  if (request.refs && request.refs.length > 0) args.push('--ref', request.refs.map((ref) => requiredText(ref, 'ref')).join(','))
  if (request.count !== undefined) {
    if (!Number.isSafeInteger(request.count) || request.count <= 0) {
      throw new CanvasCliError('CLI_INVALID_COUNT', 'count must be a positive integer')
    }
    args.push('--count', String(request.count))
  }
  if (request.creditCeiling !== undefined && request.creditToken) {
    throw new CanvasCliError('CLI_CREDIT_CONFLICT', 'creditCeiling and creditToken are mutually exclusive')
  }
  if (request.creditCeiling !== undefined) {
    if (!Number.isSafeInteger(request.creditCeiling) || request.creditCeiling < 0) {
      throw new CanvasCliError('CLI_INVALID_CREDIT_CEILING', 'creditCeiling must be a non-negative integer')
    }
  }
  const dryRun = request.dryRun !== false
  if (dryRun) {
    args.push('--dry-run')
  } else {
    args.push('--run')
    if (request.wait !== false) args.push('--wait')
    if (request.creditCeiling !== undefined) args.push('--credit-ceiling', String(request.creditCeiling))
    if (request.creditToken) args.push('--credit-token', requiredText(request.creditToken, 'creditToken'))
    if (request.submitId) args.push('--submit-id', requiredText(request.submitId, 'submitId'))
  }
  args.push('--non-interactive')
  return args
}

export class CanvasCliClient {
  readonly command: string
  readonly profile: string
  private readonly executor: CanvasCliExecutor

  constructor(options: CanvasCliClientOptions = {}) {
    this.command = options.command || 'dreamina-canvas'
    this.profile = options.profile || 'default'
    this.executor = options.executor || defaultExecutor
  }

  private async request(args: string[]): Promise<Record<string, unknown>> {
    const fullArgs = [...args, '--profile', this.profile, '--format', 'json', '--non-interactive']
    const { stdout } = await this.executor(this.command, fullArgs)
    let envelope: { ok?: boolean; data?: Record<string, unknown>; error?: { code?: string; message?: string; retryable?: boolean } }
    try {
      envelope = JSON.parse(stdout)
    } catch {
      throw new CanvasCliError('CLI_INVALID_JSON', `Canvas CLI returned invalid JSON: ${stdout.slice(0, 240)}`)
    }
    if (envelope.ok === false) {
      const failure = envelope.error || {}
      throw new CanvasCliError(
        failure.code || 'CLI_EXECUTION_FAILED',
        failure.message || 'Canvas CLI operation failed',
        Boolean(failure.retryable),
        failure as Record<string, unknown>
      )
    }
    return envelope.data || {}
  }

  async status(): Promise<Record<string, unknown>> {
    try {
      const [version, auth, current] = await Promise.all([
        this.request(['--version']),
        this.request(['auth', 'status']),
        this.request(['canvas', 'current']).catch(() => ({}))
      ])
      return {
        available: true,
        version: version.version,
        loggedIn: auth.loggedIn === true,
        expiresAt: auth.expiresAt,
        profile: auth.profile || this.profile,
        region: auth.region,
        currentCanvas: (current as { currentCanvas?: unknown }).currentCanvas ?? null
      }
    } catch (error) {
      const cliError = error as { code?: string; message?: string }
      return {
        available: false,
        code: cliError.code === 'ENOENT' ? 'CLI_NOT_AVAILABLE' : (cliError.code || 'CLI_STATUS_FAILED'),
        message: cliError.message || String(error)
      }
    }
  }

  async listModels(type: 'image' | 'video' | 'audio'): Promise<Record<string, unknown>> {
    return this.request(['model', 'list', '--type', type])
  }

  async listCanvases(limit = 50): Promise<Record<string, unknown>> {
    return this.request(['canvas', 'ls', '--limit', String(Math.max(1, Math.min(100, Math.floor(limit))))])
  }

  async createCanvas(name: string): Promise<Record<string, unknown>> {
    return this.request(['canvas', 'create', requiredText(name, 'name'), '--use'])
  }

  async useCanvas(canvasId: string): Promise<Record<string, unknown>> {
    return this.request(['canvas', 'use', requiredText(canvasId, 'canvasId')])
  }

  async createImage(request: CanvasCliImageRequest): Promise<Record<string, unknown>> {
    return this.request(buildCanvasImageArgs(request))
  }

  async operationStatus(submitId: string, canvasId?: string): Promise<Record<string, unknown>> {
    const args = ['operation', 'status', requiredText(submitId, 'submitId')]
    if (canvasId) args.push('--project-id', requiredText(canvasId, 'canvasId'))
    return this.request(args)
  }

  async download(resourceId: string, outputPath: string, canvasId?: string): Promise<Record<string, unknown>> {
    const resource = requiredText(resourceId, 'resourceId')
    const output = requiredText(outputPath, 'outputPath')
    const isAbsoluteOutput = isAbsolute(output) || /^[A-Za-z]:[\\/]/.test(output) || /^(?:\\\\|\/\/)/.test(output)
    if (!isAbsoluteOutput) throw new CanvasCliError('CLI_OUTPUT_NOT_ABSOLUTE', 'outputPath must be absolute')
    const args = ['resource', 'download', resource, '--output', normalize(output)]
    if (canvasId) args.push('--project-id', requiredText(canvasId, 'canvasId'))
    return this.request(args)
  }
}
