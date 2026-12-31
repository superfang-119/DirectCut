// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CanvasCliClient, CanvasCliError, buildCanvasImageArgs } from '../canvasCliClient.ts'
import { handleCanvasCliAction } from '../canvasCliActions.ts'

const imageRequest = {
  title: 'Test Image',
  mode: 't2i' as const,
  prompt: 'A precise technical illustration',
  model: 'seedream_5.5',
  resolution: '2K',
  ratio: '16:9'
}

describe('Canvas CLI argument and response handling', () => {
  it('builds a side-effect-free dry-run by default', () => {
    const args = buildCanvasImageArgs(imageRequest)
    assert.ok(args.includes('--dry-run'))
    assert.ok(args.includes('--non-interactive'))
    assert.equal(args.includes('--run'), false)
    assert.equal(args.includes('--credit-ceiling'), false)
    assert.deepEqual(args.slice(0, 4), ['node', 'create', 'image', '--title'])
  })

  it('builds real generation arguments with explicit budget and stable references', () => {
    const args = buildCanvasImageArgs({
      ...imageRequest,
      dryRun: false,
      wait: true,
      creditCeiling: 25,
      canvasId: '830d231e-efcd-48cd-8672-d2dc5b6968cc',
      refs: ['node:node_reference', 'res:01234567-aaaa-bbbb-cccc-ddddeeeeffff'],
      count: 2
    })
    assert.ok(args.includes('--run'))
    assert.ok(args.includes('--wait'))
    assert.deepEqual(args.slice(args.indexOf('--credit-ceiling'), args.indexOf('--credit-ceiling') + 2), ['--credit-ceiling', '25'])
    assert.deepEqual(args.slice(args.indexOf('--ref'), args.indexOf('--ref') + 2), ['--ref', 'node:node_reference,res:01234567-aaaa-bbbb-cccc-ddddeeeeffff'])
    assert.deepEqual(args.slice(args.indexOf('--count'), args.indexOf('--count') + 2), ['--count', '2'])
  })

  it('rejects incomplete generation input and relative download paths', async () => {
    assert.throws(() => buildCanvasImageArgs({ ...imageRequest, title: ' ' }), /title/i)
    assert.throws(() => buildCanvasImageArgs({ ...imageRequest, prompt: '' }), /prompt/i)
    const client = new CanvasCliClient({ command: 'unused' })
    await assert.rejects(client.download('resource-id', 'relative/output.png'), /absolute/i)
  })

  it('runs status, model and dry-run calls through the injected executor', async () => {
    const calls: Array<{ command: string; args: string[] }> = []
    const client = new CanvasCliClient({
      command: 'canvas-cli',
      profile: 'test-profile',
      executor: async (command, args) => {
        calls.push({ command, args })
        const operation = args[0]
        if (operation === '--version') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { version: '1.1.1' } }) }
        if (operation === 'auth') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { loggedIn: true } }) }
        if (operation === 'canvas') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { currentCanvas: null } }) }
        if (operation === 'model') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { items: [{ model: 'seedream_5.5' }] } }) }
        if (operation === 'node') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { dryRun: true, sideEffects: [] } }) }
        throw new Error(`unexpected operation ${operation}`)
      }
    })
    const status = await client.status()
    assert.equal(status.available, true)
    assert.equal(status.version, '1.1.1')
    assert.deepEqual((await client.listModels('image')).items, [{ model: 'seedream_5.5' }])
    assert.equal((await client.createImage(imageRequest)).dryRun, true)
    assert.ok(calls.every((call) => call.command === 'canvas-cli'))
    assert.ok(calls.every((call) => call.args.includes('--non-interactive')))
    assert.ok(calls.every((call) => call.args.includes('--profile') && call.args.includes('test-profile')))
  })

  it('turns structured CLI failures into a typed error', async () => {
    const client = new CanvasCliClient({
      executor: async () => ({
        stdout: JSON.stringify({
          schemaVersion: '1', ok: false,
          error: { code: 'cli.invalid_node_input', class: 'invalid_input', message: 'Invalid node input', retryable: false }
        })
      })
    })
    await assert.rejects(client.listModels('image'), (error: unknown) => {
      assert.ok(error instanceof CanvasCliError)
      assert.equal(error.code, 'cli.invalid_node_input')
      return true
    })
  })
})

describe('Canvas CLI MCP action', () => {
  it('keeps dry-run free of downloads and asset imports', async () => {
    let imports = 0
    const result = await handleCanvasCliAction(
      { action: 'canvas_cli', operation: 'create_image', ...imageRequest },
      {
        client: new CanvasCliClient({
          executor: async () => ({
            stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { dryRun: true, sideEffects: [] } })
          })
        }),
        importAsset: async () => { imports += 1; return { ok: true, data: {} } }
      }
    )
    assert.equal(result.ok, true)
    assert.equal(imports, 0)
    assert.equal(result.data.dryRun, true)
  })

  it('downloads a finished resource and imports it into Studio assets', async () => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const result = await handleCanvasCliAction(
      { action: 'canvas_cli', operation: 'create_image', ...imageRequest, dryRun: false, outputPath: 'C:/temp/result.png' },
      {
        client: new CanvasCliClient({
          executor: async (command, args) => {
            const tool = args[0]
            calls.push({ tool, args: Object.fromEntries(args.map((value, index) => [index, value])) })
            if (tool === 'resource') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { filePath: 'C:/temp/result.png' } }) }
            if (tool === 'node') return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { selectedResourceId: 'resource-1', nodeId: 'node-1' } }) }
            throw new Error(`unexpected ${tool}`)
          }
        }),
        importAsset: async (args) => {
          calls.push({ tool: 'import_asset', args })
          return { ok: true, data: { assetId: 'asset-1' } }
        }
      }
    )
    assert.equal(result.ok, true)
    assert.equal(result.data.assetId, 'asset-1')
    assert.equal(result.data.resourceId, 'resource-1')
    assert.deepEqual(calls.map((call) => call.tool), ['node', 'resource', 'import_asset'])
    assert.equal(calls[2].args.path, 'C:/temp/result.png')
    assert.equal(calls[2].args.kind, 'scene')
  })

  it('recovers a missing resource ID from the same operation without resubmitting', async () => {
    const commands: string[][] = []
    let imports = 0
    const result = await handleCanvasCliAction(
      {
        action: 'canvas_cli', operation: 'create_image', ...imageRequest,
        dryRun: false, outputPath: 'C:/temp/recovered.png',
        submitId: 'submit-live-1', canvasId: '830d231e-efcd-48cd-8672-d2dc5b6968cc'
      },
      {
        client: new CanvasCliClient({
          executor: async (command, args) => {
            commands.push(args)
            const tool = args[0]
            if (tool === 'node') {
              return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { items: [{ nodeId: 'node-live-1', submitId: 'submit-live-1', state: 'succeeded' }] } }) }
            }
            if (tool === 'operation') {
              return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { operationRef: 'submit-live-1', state: 'succeeded', resources: [{ resourceId: 'resource-live-1', state: 'succeeded' }] } }) }
            }
            if (tool === 'resource') {
              return { stdout: JSON.stringify({ schemaVersion: '1', ok: true, data: { filePath: 'C:/temp/recovered.png' } }) }
            }
            throw new Error(`unexpected ${tool}`)
          }
        }),
        importAsset: async () => { imports += 1; return { ok: true, data: { assetId: 'asset-live-1' } } }
      }
    )
    assert.equal(result.ok, true)
    assert.equal(result.data.resourceId, 'resource-live-1')
    assert.equal(result.data.assetId, 'asset-live-1')
    assert.deepEqual(commands.map((args) => args[0]), ['node', 'operation', 'resource'])
    assert.ok(commands[1].includes('--project-id'))
    assert.ok(commands[2].includes('--project-id'))
    assert.equal(imports, 1)
  })
})
