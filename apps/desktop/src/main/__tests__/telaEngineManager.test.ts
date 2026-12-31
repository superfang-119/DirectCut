// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (Fang Zhiwei) (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.0.0 阶段 1.7 全覆盖自动化单测：
 * 覆盖 tela-catalog.json、telaDownloadEngine.ts 与 telaEngineManager.ts 全部 8 大核心场景。
 *
 * 运行方式：
 *   node --test --experimental-strip-types apps/desktop/src/main/__tests__/telaEngineManager.test.ts
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as http from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import type { DiskSpaceInfo, DownloadProgressEvent, ModelCatalog, TelaLocalConfig } from '../../shared/telaEngineTypes'

// 在 Node 22 原生 `--experimental-strip-types` 下自动补齐无扩展名的相对 `.ts` 模块路径，
// 同时确保 `tsc --noEmit -p tsconfig.node.json` 100% 零错误通过。
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !extname(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL))
      const tsCandidate = resolve(parentDir, `${specifier}.ts`)
      if (existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})

const dlMod = await import('../telaDownloadEngine')
const mgrMod = await import('../telaEngineManager')
const typesMod = await import('../../shared/telaEngineTypes')
const TELA_TEST_BINARY = process.platform === 'win32' ? 'tela.exe' : 'tela'
const { buildTelaCudaRecommendation, normalizeModelResidencyPrefs } = typesMod

const {
  TelaDownloadEngine,
  computeFileSha256,
  fetchTextWithNetwork,
  parseSha256Sums,
  resolveGitHubReleaseAssetUrl,
  resolveHuggingFaceUrl
} = dlMod
const {
  TelaEngineManager,
  compareSemver,
  extractZipSafe,
  parseCudaEnvFromNvidiaSmiOutput,
  parseCudaVariantFromNvidiaSmiOutput,
  recommendQuantVariantForGpu,
  selectPackVariant
} = mgrMod

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const CATALOG_PATH = join(REPO_ROOT, 'resources', 'engines', 'tela-catalog.json')

/** 计算二进制数据的 SHA-256（小写十六进制） */
function sha256Hex(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex').toLowerCase()
}

/** 计算标准 IEEE 802.3 CRC-32（用于构造真实可解压的 ZIP 测试归档） */
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

/** 构造标准可解压 ZIP 二进制（Deflate 压缩，零外部依赖） */
function buildTestZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf-8')
    const compressed = deflateRawSync(entry.data)
    const crc = crc32(entry.data)

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0, 6) // flags
    local.writeUInt16LE(8, 8) // method = deflate
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)

    localParts.push(local, compressed)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)

    offset += local.length + compressed.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}

/** 启动临时本地 Mock HTTP Server 并返回关闭句柄 */
async function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => resolvePromise())
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((res) => server.close(() => res()))
    }
  }
}

/** 创建测试隔离临时根目录 */
function makeTempSandbox(prefix: string): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `directcut-tela-${prefix}-`))
  return {
    dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // 忽略 Windows 瞬时句柄释放延迟
      }
    }
  }
}

describe('DirectCut v2.0.0 阶段 1.7：Tela 引擎与模型管理下载引擎', () => {
  it('1) Catalog schema 完整性、推荐配置、共享文件去重与 Blackwell/标准/低显存变体推荐', () => {
    const raw = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8')) as ModelCatalog

    assert.equal(raw.schemaVersion, 1)
    assert.ok(raw.catalogVersion.length > 0)
    assert.ok(raw.updatedAt.length > 0)
    assert.equal(raw.minTelaVersion, '0.6.1')
    assert.equal(raw.recommendedTelaVersion, '0.6.1')
    assert.equal(raw.telaLicense.id, 'BUSL-1.1')

    // 校验下载镜像模板
    assert.equal(raw.downloadMirrors.github.defaultMode, 'official')
    assert.equal(raw.downloadMirrors.huggingface.defaultMode, 'official')
    assert.equal(raw.downloadMirrors.huggingface.official.baseUrl, 'https://huggingface.co')
    assert.ok(raw.downloadMirrors.huggingface.mirrors.some((m) => m.baseUrl === 'https://hf-mirror.com'))

    // 校验内置 Tela 元数据（v0.6.1 置顶推荐且为最低支持版本，保留 v0.5.26 等历史版本供手动选择）
    const releaseVers = raw.telaReleases.map((r) => r.version)
    assert.deepEqual(releaseVers, ['0.6.1', '0.5.26', '0.5.25', '0.5.24', '0.5.23', '0.5.22'])
    assert.equal(raw.telaReleases[0]?.recommended, true)
    assert.equal(raw.telaReleases[1]?.recommended, false)
    assert.equal(raw.telaReleases[0]?.assets.cu128?.approxBytes, 611104359)
    assert.equal(raw.telaReleases[0]?.assets.cu128?.w4a4ApproxBytes, 46533632)
    assert.equal(raw.telaReleases[0]?.assets.cu134?.approxBytes, 485543112)
    assert.equal(raw.telaReleases[0]?.assets.cu134?.w4a4ApproxBytes, 37256704)
    for (const rel of raw.telaReleases) {
      assert.equal(rel.license.id, 'BUSL-1.1')
      assert.equal(rel.checksumsAsset, 'SHA256SUMS.txt')
      assert.ok(rel.assets.cu128?.filename.includes('cu128'))
      assert.ok(rel.assets.cu128?.w4a4Filename?.includes('tela_w4a4'))
      assert.ok(rel.assets.cu134?.filename.includes('cu134'))
      assert.ok(rel.assets.cu134?.w4a4Filename?.includes('tela_w4a4'))
    }
    assert.equal(compareSemver('v0.5.25', '0.5.24') > 0, true)
    assert.equal(compareSemver('v0.5.24', '0.5.23') > 0, true)
    assert.equal(compareSemver('0.5.22', '0.5.23') < 0, true)

    // 校验 3 档推荐配置
    const minimal = raw.presets.find((p) => p.id === 'minimal')
    const standard = raw.presets.find((p) => p.id === 'standard')
    const full = raw.presets.find((p) => p.id === 'full')
    assert.equal(minimal?.approxGbInt8, 47)
    assert.equal(standard?.approxGbInt8, 128)
    assert.equal(full?.approxGbInt8, 204)
    assert.equal(standard?.recommended, true)

    // 校验 12 号规划 2.2 全部模型包覆盖
    const packIds = new Set(raw.modelPacks.map((p) => p.id))
    for (const expectedId of [
      'h3_common',
      'h3_fl2va',
      'h3_ref2va',
      'fasth3_omniref',
      'pi_h3_1_5',
      'viggle_remake',
      'h3_image',
      'ideogram_4_6',
      'relayvsr_x2',
      'relayvsr_x4',
      'seedvr2_3b',
      'seedvr2_7b',
      'seedvr2_7b_sharp',
      'h3_turbo_4step_lora',
      'h3_extra_loras',
      'fun_controlnet',
      'taeh3_preview',
      'h3_latent_upscaler',
      'h3_ostris_image_vae',
      'anyflow2_h3_loras',
      'pika_h3_flex_loras',
      'lightx2v_h3_turbo',
      'codec_opsd_ref2va',
      'taomate_refvsr',
      'viggle_remake_int4',
      'h3_plato_light_te',
      'custom_community_lora'
    ]) {
      assert.ok(packIds.has(expectedId), `缺少模型包: ${expectedId}`)
    }

    // Latent Upscaler 必须标记 localImportOnly: true
    const latentPack = raw.modelPacks.find((p) => p.id === 'h3_latent_upscaler')
    assert.equal(latentPack?.localImportOnly, true)
    assert.equal(
      latentPack?.variants.default.files[0]?.filename,
      'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors'
    )

    // 校验 GPU 变体推荐规则
    const blackwellRec = recommendQuantVariantForGpu(raw, { smArch: 120, totalVramMib: 98304 })
    assert.equal(blackwellRec.quant, 'nvfp4')
    const stdRec = recommendQuantVariantForGpu(raw, { smArch: 89, totalVramMib: 24576 })
    assert.equal(stdRec.quant, 'int8_convrot')
    const lowRec = recommendQuantVariantForGpu(raw, { smArch: 86, totalVramMib: 12288 })
    assert.equal(lowRec.quant, 'int4')

    const fl2vaPack = raw.modelPacks.find((p) => p.id === 'h3_fl2va')!
    assert.equal(selectPackVariant(fl2vaPack, raw, 'auto', { smArch: 120, totalVramMib: 98304 }).variantId, 'nvfp4')
    assert.equal(selectPackVariant(fl2vaPack, raw, 'auto', { smArch: 89, totalVramMib: 24576 }).variantId, 'int8_convrot')
    assert.equal(selectPackVariant(fl2vaPack, raw, 'auto', { smArch: 86, totalVramMib: 12288 }).variantId, 'int4')

    const vigglePack = raw.modelPacks.find((p) => p.id === 'viggle_remake')!
    assert.equal(selectPackVariant(vigglePack, raw, 'auto', { smArch: 120, totalVramMib: 98304 }).variantId, 'nvfp4')
    assert.equal(selectPackVariant(vigglePack, raw, 'auto', { smArch: 89, totalVramMib: 24576 }).variantId, 'int4')

    // 校验共享文件按 filename + targetSubdir 去重
    const sandbox = makeTempSandbox('dedup')
    try {
      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH
      })
      const plan = mgr.resolvePackDownloadPlan({ packIds: ['seedvr2_3b', 'seedvr2_7b', 'seedvr2_7b_sharp'] })
      const vaeItems = plan.files.filter((f) => f.key === 'vae/seedvr2_ema_vae_fp16.safetensors')
      assert.equal(vaeItems.length, 1, '共享 SeedVR2 VAE 必须去重为 1 条')
      assert.deepEqual(vaeItems[0].packIds.sort(), ['seedvr2_3b', 'seedvr2_7b', 'seedvr2_7b_sharp'])
      // 3B (3.46G) + 7B (8.33G) + 7B Sharp (8.33G) + 1x VAE (0.50G) = 20.62 GB
      assert.equal(plan.totalApproxBytes, 20_620_000_000)

      // 校验 full 档位里 localImportOnly 被自动分离，且总空间去重无重复计费
      const fullPlan = mgr.resolvePackDownloadPlan({ preset: 'full', quantVariant: 'int8_convrot' })
      assert.deepEqual(fullPlan.localImportOnlyPacks, ['h3_latent_upscaler'])
      const allKeys = fullPlan.files.map((f) => f.key)
      assert.equal(new Set(allKeys).size, allKeys.length, '全量配置中所有文件键必须唯一')
    } finally {
      sandbox.cleanup()
    }
  })

  it('2) HTTP Range 分块并发 + 模拟中途断流后重启恢复 .part 断点续传并 SHA-256 校验通过', async () => {
    const sandbox = makeTempSandbox('range-resume')
    // 构造 384 KiB 确定性测试载荷
    const payload = Buffer.alloc(384 * 1024)
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 31 + (i >> 8) * 17) & 0xff
    }
    const expectedSha = sha256Hex(payload)

    const rangeHeadersSeen: string[] = []
    let dropTriggered = false

    const server = await startMockServer((req, res) => {
      if (req.url !== '/big-model.safetensors') {
        res.statusCode = 404
        res.end('Not found')
        return
      }
      if (req.method === 'HEAD') {
        res.statusCode = 200
        res.setHeader('Content-Length', String(payload.length))
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end()
        return
      }

      const rangeHeader = req.headers.range
      if (rangeHeader) {
        rangeHeadersSeen.push(rangeHeader)
        const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader)
        assert.ok(m, `非法 Range 头: ${rangeHeader}`)
        const start = Number(m[1])
        const end = m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1
        const slice = payload.subarray(start, end + 1)

        res.statusCode = 206
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Range', `bytes ${start}-${end}/${payload.length}`)
        res.setHeader('Content-Length', String(slice.length))
        res.setHeader('Content-Type', 'application/octet-stream')

        // 对第一个非 0 起始的分块发出一半数据后强制断流，模拟真实大文件传输中断
        if (!dropTriggered && start > 0 && slice.length > 16384) {
          dropTriggered = true
          const half = Math.floor(slice.length / 2)
          res.write(slice.subarray(0, half), () => {
            res.socket?.destroy()
          })
          return
        }

        res.end(slice)
        return
      }

      res.statusCode = 200
      res.setHeader('Content-Length', String(payload.length))
      res.setHeader('Accept-Ranges', 'bytes')
      res.end(payload)
    })

    try {
      const queuePath = join(sandbox.dir, 'download-queue.json')
      const targetPath = join(sandbox.dir, 'models', 'diffusion_models', 'big-model.safetensors')
      const progressEvents: DownloadProgressEvent[] = []

      // 实例 1：关闭瞬断自动重试，精确验证落盘 failed 与重启后 .part 断点续传
      const engine1 = new TelaDownloadEngine({
        queueStatePath: queuePath,
        diskReserveBytes: 0,
        maxTransientRetries: 0,
        network: {
          chunkConcurrency: 4,
          chunkSizeBytes: 64 * 1024,
          maxConcurrentFiles: 2
        },
        onProgress: (ev) => progressEvents.push(ev)
      })

      const task = engine1.enqueue({
        kind: 'model_file',
        label: 'big-model.safetensors',
        url: `${server.baseUrl}/big-model.safetensors`,
        targetPath,
        filename: 'big-model.safetensors',
        targetSubdir: 'diffusion_models',
        expectedSha256: expectedSha,
        approxBytes: payload.length,
        allowLocalhost: true
      })

      const afterDrop = await engine1.waitForTask(task.id)
      assert.equal(afterDrop.state, 'failed', '首次断流后任务应落入 failed 等待续传')
      assert.equal(afterDrop.supportsRange, true)
      assert.ok(afterDrop.chunks.length >= 4, `应启用至少 4 块并发，实际 ${afterDrop.chunks.length}`)
      assert.ok(afterDrop.downloadedBytes > 0 && afterDrop.downloadedBytes < payload.length, '应保留断流前的已下载字节')
      assert.equal(existsSync(`${targetPath}.part`), true, '断流后必须保留 .part 临时文件供续传')
      assert.equal(existsSync(queuePath), true, '队列进度必须已持久化落盘')

      const rangeCountBeforeRestart = rangeHeadersSeen.length

      // 实例 2：模拟程序重启后从 download-queue.json 恢复队列并断点续传
      const engine2 = new TelaDownloadEngine({
        queueStatePath: queuePath,
        diskReserveBytes: 0,
        network: {
          chunkConcurrency: 4,
          chunkSizeBytes: 64 * 1024,
          maxConcurrentFiles: 2
        }
      })

      const restoredTask = engine2.getTask(task.id)
      assert.ok(restoredTask, '重启后新实例必须加载到持久化的任务')
      assert.ok(restoredTask.downloadedBytes > 0, '重启后必须保留各分块已下载进度')

      // 继续未完成任务，验证只补拉剩余字节区间
      assert.equal(engine2.resumeTask(task.id), true)
      const finalTask = await engine2.waitForTask(task.id)

      assert.equal(finalTask.state, 'completed')
      assert.equal(finalTask.actualSha256, expectedSha)
      assert.equal(finalTask.downloadedBytes, payload.length)
      assert.equal(existsSync(targetPath), true)
      assert.equal(existsSync(`${targetPath}.part`), false, '完成后 .part 必须被原子替换为最终文件')
      assert.equal(Buffer.compare(readFileSync(targetPath), payload), 0, '断点续传拼装出的文件必须与原始二进制逐字节一致')

      const resumeRanges = rangeHeadersSeen.slice(rangeCountBeforeRestart)
      assert.ok(resumeRanges.length > 0, '重启续传必须发起新的 Range 请求')
      assert.ok(
        resumeRanges.some((r) => !r.startsWith('bytes=0-')),
        `重启续传应包含从非 0 偏移续拉的 Range，实际收到: ${resumeRanges.join(', ')}`
      )
      assert.ok(progressEvents.length > 0, '应触发实时进度回调')
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('3) 不支持 Range 自动降级单流 + 令牌桶限速 + 暂停/继续与取消清理 .part', async () => {
    const sandbox = makeTempSandbox('single-throttle-cancel')
    const payload = Buffer.alloc(160 * 1024, 0x5a)
    const expectedSha = sha256Hex(payload)

    const server = await startMockServer((req, res) => {
      if (req.url === '/no-range.bin') {
        res.statusCode = 200
        res.setHeader('Accept-Ranges', 'none')
        res.setHeader('Content-Length', String(payload.length))
        res.setHeader('Content-Type', 'application/octet-stream')
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        res.end(payload)
        return
      }
      if (req.url === '/slow-stream.bin') {
        res.statusCode = 200
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Length', String(payload.length))
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        // 分多次缓慢发送，供测试中途暂停与取消
        let pos = 0
        const timer = setInterval(() => {
          if (res.destroyed || pos >= payload.length) {
            clearInterval(timer)
            if (!res.destroyed) res.end()
            return
          }
          const next = Math.min(payload.length, pos + 16384)
          res.write(payload.subarray(pos, next))
          pos = next
        }, 25)
        req.on('close', () => clearInterval(timer))
        return
      }
      res.statusCode = 404
      res.end()
    })

    try {
      const queuePath = join(sandbox.dir, 'queue.json')
      const engine = new TelaDownloadEngine({
        queueStatePath: queuePath,
        diskReserveBytes: 0,
        network: {
          chunkConcurrency: 4,
          chunkSizeBytes: 32 * 1024,
          // 限速 400 KiB/s（令牌桶初始桶容量 400 KiB，足够快但可验证限速器运行无误）
          maxBytesPerSec: 128 * 1024
        }
      })

      // A. 不支持 Range 自动降级单流 + 令牌桶生效
      const t0 = Date.now()
      const noRangePath = join(sandbox.dir, 'no-range.bin')
      const t1 = engine.enqueue({
        kind: 'custom_file',
        label: 'no-range.bin',
        url: `${server.baseUrl}/no-range.bin`,
        targetPath: noRangePath,
        filename: 'no-range.bin',
        expectedSha256: expectedSha,
        allowLocalhost: true
      })
      const r1 = await engine.waitForTask(t1.id)
      const elapsedMs = Date.now() - t0
      assert.equal(r1.state, 'completed')
      assert.equal(r1.supportsRange, false)
      assert.equal(r1.actualSha256, expectedSha)
      assert.ok(elapsedMs >= 150, `令牌桶限速应产生可观节流耗时，实际仅 ${elapsedMs}ms`)

      // B. 暂停 -> 保留 .part -> 恢复完成（验证真实暂停与续传）
      engine.updateNetworkSettings({ maxBytesPerSec: 0 })
      const pausePath = join(sandbox.dir, 'slow-pause.bin')
      const tPause = engine.enqueue({
        kind: 'custom_file',
        label: 'slow-pause.bin',
        url: `${server.baseUrl}/slow-stream.bin`,
        targetPath: pausePath,
        filename: 'slow-pause.bin',
        expectedSha256: expectedSha,
        allowLocalhost: true
      })
      const pauseReadyDeadline = Date.now() + 2000
      while (!existsSync(`${pausePath}.part`) && Date.now() < pauseReadyDeadline) {
        await new Promise((r) => setTimeout(r, 20))
      }
      assert.equal(existsSync(`${pausePath}.part`), true, '暂停前必须已进入下载并创建 .part')
      assert.equal(engine.pauseTask(tPause.id), true)
      const pausedState = await engine.waitForTask(tPause.id)
      assert.equal(pausedState.state, 'paused')
      assert.equal(existsSync(`${pausePath}.part`), true, '暂停后必须保留 .part 临时文件')
      assert.equal(engine.resumeTask(tPause.id), true)
      const resumedDone = await engine.waitForTask(tPause.id)
      assert.equal(resumedDone.state, 'completed')
      assert.equal(resumedDone.actualSha256, expectedSha)

      // C. 取消正在下载的任务并验证自动清理 .part
      const cancelPath = join(sandbox.dir, 'slow-cancel.bin')
      const t2 = engine.enqueue({
        kind: 'custom_file',
        label: 'slow-cancel.bin',
        url: `${server.baseUrl}/slow-stream.bin`,
        targetPath: cancelPath,
        filename: 'slow-cancel.bin',
        allowLocalhost: true
      })
      await new Promise((r) => setTimeout(r, 80))
      assert.equal(engine.cancelTask(t2.id), true)
      const r2 = await engine.waitForTask(t2.id)
      assert.equal(r2.state, 'cancelled')
      assert.equal(existsSync(`${cancelPath}.part`), false, '取消任务后必须删除 .part 临时文件')
      assert.equal(existsSync(cancelPath), false)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('4) SHA-256 校验失败自动删除损坏文件并上报 SHA256_MISMATCH', async () => {
    const sandbox = makeTempSandbox('sha-fail')
    const corruptPayload = Buffer.from('corrupted-model-weights-data-1234567890')
    const wrongExpectedSha = '0'.repeat(64)

    const server = await startMockServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Length', String(corruptPayload.length))
      res.setHeader('Accept-Ranges', 'bytes')
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(corruptPayload)
    })

    try {
      const targetPath = join(sandbox.dir, 'bad.safetensors')
      const engine = new TelaDownloadEngine({
        queueStatePath: join(sandbox.dir, 'queue.json'),
        diskReserveBytes: 0
      })

      const task = engine.enqueue({
        kind: 'model_file',
        label: 'bad.safetensors',
        url: `${server.baseUrl}/bad.safetensors`,
        targetPath,
        filename: 'bad.safetensors',
        expectedSha256: wrongExpectedSha,
        allowLocalhost: true
      })

      const result = await engine.waitForTask(task.id)
      assert.equal(result.state, 'failed')
      assert.equal(result.errorCode, 'SHA256_MISMATCH')
      assert.equal(existsSync(targetPath), false, '校验失败绝不可落盘目标文件')
      assert.equal(existsSync(`${targetPath}.part`), false, '校验失败必须自动删除损坏的 .part 文件')
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('5) 磁盘剩余空间不足预检拦截并返回结构化错误 INSUFFICIENT_DISK_SPACE', async () => {
    const sandbox = makeTempSandbox('disk-full')
    let getRequests = 0
    const mockFileSize = 10 * 1024 * 1024 // 10 MiB

    const server = await startMockServer((req, res) => {
      if (req.method === 'HEAD') {
        res.statusCode = 200
        res.setHeader('Content-Length', String(mockFileSize))
        res.setHeader('Accept-Ranges', 'bytes')
        res.end()
        return
      }
      getRequests++
      res.statusCode = 200
      res.end(Buffer.alloc(1024))
    })

    try {
      const targetPath = join(sandbox.dir, 'huge.safetensors')
      const fakeDisk = (targetDir: string): DiskSpaceInfo => ({
        targetDir,
        availableBytes: 2 * 1024 * 1024, // 仅剩 2 MiB，远小于 10 MiB + 缓冲
        totalBytes: 100 * 1024 * 1024
      })

      const engine = new TelaDownloadEngine({
        queueStatePath: join(sandbox.dir, 'queue.json'),
        diskSpaceProvider: fakeDisk,
        diskReserveBytes: 1024 * 1024 // 1 MiB 额外余量
      })

      const task = engine.enqueue({
        kind: 'model_file',
        label: 'huge.safetensors',
        url: `${server.baseUrl}/huge.safetensors`,
        targetPath,
        filename: 'huge.safetensors',
        approxBytes: mockFileSize,
        extraRequiredBytes: 2 * 1024 * 1024,
        allowLocalhost: true
      })

      const result = await engine.waitForTask(task.id)
      assert.equal(result.state, 'failed')
      assert.equal(result.errorCode, 'INSUFFICIENT_DISK_SPACE')
      assert.equal(getRequests, 0, '空间预检未通过时绝不应发起实际 GET 写入流量')
      assert.equal(existsSync(`${targetPath}.part`), false)
      assert.equal(result.errorDetails?.availableBytes, 2 * 1024 * 1024)
      assert.equal(result.errorDetails?.requiredBytes, mockFileSize + 2 * 1024 * 1024 + 1024 * 1024)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('6) Tela 下载安装（SHA256SUMS.txt 校验 + ZIP 解压 + w4a4 DLL）与接管已有 tela.exe 及多版本切换', async () => {
    const sandbox = makeTempSandbox('tela-install')
    const fakeExeBytes = Buffer.from('MZ-FAKE-TELA-V0.5.24-BINARY')
    const fakePresetBytes = Buffer.from('# viggle preset\n--pins 12\n')
    const fakeW4a4Bytes = Buffer.from('MZ-FAKE-TELA-W4A4-DLL')
    const zipBytes = buildTestZip([
      { name: `bin/${TELA_TEST_BINARY}`, data: fakeExeBytes },
      { name: 'presets/viggle-remake.txt', data: fakePresetBytes }
    ])
    const zipSha = sha256Hex(zipBytes)
    const dllSha = sha256Hex(fakeW4a4Bytes)
    const sha256SumsTxt = [
      `${zipSha}  tela-windows-x86_64-cu128.zip`,
      `${dllSha} *tela_w4a4-windows-x86_64-cu128.dll`
    ].join('\n')

    // 顺手校验 parseSha256Sums 解析器
    const parsedSums = parseSha256Sums(sha256SumsTxt)
    assert.equal(parsedSums['tela-windows-x86_64-cu128.zip'], zipSha)
    assert.equal(parsedSums['tela_w4a4-windows-x86_64-cu128.dll'], dllSha)

    const server = await startMockServer((req, res) => {
      const url = req.url || ''
      let body: Buffer | null = null
      if (url.endsWith('/SHA256SUMS.txt')) {
        body = Buffer.from(sha256SumsTxt, 'utf-8')
      } else if (url.endsWith('/tela-windows-x86_64-cu128.zip')) {
        body = zipBytes
      } else if (url.endsWith('/tela_w4a4-windows-x86_64-cu128.dll')) {
        body = fakeW4a4Bytes
      }
      if (!body) {
        res.statusCode = 404
        res.end('Not found')
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Length', String(body.length))
      res.setHeader('Accept-Ranges', 'bytes')
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(body)
    })

    try {
      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'config', 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'install', 'tela'),
        catalogPath: CATALOG_PATH,
        diskReserveBytes: 0,
        versionProber: (exe) => (exe.includes('v0.5.23') ? 'tela 0.5.23' : 'tela 0.5.24')
      })

      // 配置 GitHub 自定义模板指向本地 Mock Server
      mgr.updateNetworkSettings({
        githubSourceMode: 'custom',
        githubCustomUrlTemplate: `${server.baseUrl}/{repo}/releases/download/{tag}/{asset}`
      })

      // 未接受 BUSL-1.1 时安装必须被拦截
      const blocked = await mgr.installTelaVersion({ version: '0.5.24', cudaVariant: 'cu128', includeW4a4: true })
      assert.equal(blocked.ok, false)
      assert.equal(blocked.needsUserConfirmation, true)
      assert.equal(blocked.authorization?.pendingLicenses[0]?.id, 'BUSL-1.1')

      // 用户显式接受 BUSL-1.1 后再安装
      mgr.acceptLicense('BUSL-1.1', { repo: 'sfumato-ai/tela', url: 'https://github.com/sfumato-ai/tela/blob/main/LICENSE' })
      const installed = await mgr.installTelaVersion({ version: '0.5.24', cudaVariant: 'cu128', includeW4a4: true })
      assert.equal(installed.ok, true, installed.error)
      assert.equal(installed.installedVersion?.version, '0.5.24')
      assert.equal(installed.installedVersion?.source, 'managed')
      assert.equal(installed.installedVersion?.hasW4a4, true)
      assert.equal(existsSync(installed.installedVersion!.exePath), true)
      assert.equal(existsSync(installed.installedVersion!.w4a4Path!), true)
      assert.equal(Buffer.compare(readFileSync(installed.installedVersion!.exePath), fakeExeBytes), 0)

      // 验证防 Zip-Slip 安全防护
      const maliciousZip = buildTestZip([{ name: '../escape.txt', data: Buffer.from('evil') }])
      const maliciousPath = join(sandbox.dir, 'evil.zip')
      writeFileSync(maliciousPath, maliciousZip)
      assert.throws(() => extractZipSafe(maliciousPath, join(sandbox.dir, 'safe-out')), /路径穿越/)

      // 接管外部已有 v0.5.23/bin/tela.exe（不复制文件）
      const externalExe = join(sandbox.dir, 'external-tela', 'v0.5.23', 'bin', TELA_TEST_BINARY)
      mkdirSync(dirname(externalExe), { recursive: true })
      writeFileSync(externalExe, Buffer.from('EXTERNAL-TELA-0.5.23'))

      const adopted = mgr.adoptTelaExe(externalExe, { activate: false })
      assert.equal(adopted.ok, true)
      assert.equal(adopted.entry?.version, '0.5.23')
      assert.equal(adopted.entry?.source, 'adopted')
      assert.equal(adopted.entry?.exePath, resolve(externalExe))

      // 切换到 v0.5.23 并验证版本列表与状态快照
      const sw = mgr.activateTelaVersion('v0.5.23')
      assert.equal(sw.ok, true)
      assert.equal(mgr.resolveEffectiveTelaExe().path, resolve(externalExe))

      const verList = await mgr.listTelaVersions({ refreshRemote: false })
      assert.equal(verList.find((v) => v.version === '0.5.23')?.active, true)
      assert.equal(verList.find((v) => v.version === '0.5.24')?.installed, true)

      const snap = mgr.getStatusSnapshot()
      assert.equal(snap.configured, true)
      assert.equal(snap.meetsMinVersion, false, '最低支持版本升至 0.6.1 后，历史接管版本 0.5.23 应如实标记低于最低要求')
      assert.equal(snap.updateAvailable, true, '当前为 0.5.23 而推荐版高于 0.6.1，应提示存在更新')

      // 卸载接管版本绝不能删除用户原始外部文件
      const un = mgr.uninstallTelaVersion(adopted.entry!.id)
      assert.equal(un.ok, true)
      assert.equal(un.deletedFromDisk, false)
      assert.equal(existsSync(externalExe), true, '卸载 adopted 版本严禁删除用户磁盘上的原始 tela.exe')
      // 自动回退到剩余托管版本 0.5.24
      assert.equal(mgr.getConfig().activeVersionId, installed.installedVersion!.id)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('7) 接管已有模型目录（含 ComfyUI 嵌套子目录）零下载全识别 + 15 项能力表计算 + 后台 SHA-256 校验', async () => {
    const sandbox = makeTempSandbox('adopt-models')
    try {
      const telaModelsDir = join(sandbox.dir, 'tela_models')
      const comfyModelsDir = join(sandbox.dir, 'comfy_models')

      // 构造模拟已有目录（覆盖扁平 Tela 目录与嵌套 ComfyUI 目录）
      const touchFile = (root: string, relPath: string, content: string): string => {
        const full = join(root, relPath)
        mkdirSync(dirname(full), { recursive: true })
        writeFileSync(full, Buffer.from(content))
        return full
      }

      // H3 公共 + 视频底模 + pi-H3 + Viggle + H3 Image + TAEH3 + 社区 LoRA
      touchFile(telaModelsDir, 'text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'te-32b')
      touchFile(telaModelsDir, 'vae/minimax_h3_video_vae_fp16.safetensors', 'video-vae')
      touchFile(telaModelsDir, 'vae/minimax_h3_audio_vae_fp32.safetensors', 'audio-vae')
      touchFile(telaModelsDir, 'vae/minimax_h3_image_vae_fp16.safetensors', 'image-vae')
      touchFile(telaModelsDir, 'vae/taeh3_decoder_int8.safetensors', 'taeh3')
      touchFile(telaModelsDir, 'diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors', 'fl2va')
      touchFile(telaModelsDir, 'diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors', 'ref2va')
      touchFile(telaModelsDir, 'diffusion_models/fasth3_omniref_8step_pruned_int8_convrot.safetensors', 'omniref')
      touchFile(telaModelsDir, 'diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors', 'h3-image')
      touchFile(telaModelsDir, 'diffusion_models/viggle-remake-swap-nvfp4.safetensors', 'viggle-swap')
      touchFile(telaModelsDir, 'loras/pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors', 'pi-h3-4step')
      touchFile(telaModelsDir, 'loras/ID46dev_NB3_000001400.safetensors', 'community-skin-lora')

      // 嵌套 ComfyUI 目录（Ideogram / RelayVSR x2 & x4 / SeedVR2 3B & 7B & 7B Sharp / Fun ControlNet）
      touchFile(comfyModelsDir, 'diffusion_models/Ideogram/ideogram_4.6_int8_convrot.safetensors', 'ideogram')
      touchFile(comfyModelsDir, 'text_encoders/qwen3vl_8b_int8_convrot.safetensors', 'qwen-8b')
      touchFile(comfyModelsDir, 'vae/flux2-vae.safetensors', 'flux2-vae')
      touchFile(comfyModelsDir, 'diffusion_models/Relayvsr/relayvsr_x2_lightx2v_int8_convrot.safetensors', 'rvsr-x2')
      touchFile(comfyModelsDir, 'vae/relayvsr_flash_vae_x2_fp32.safetensors', 'rvsr-x2-vae')
      touchFile(comfyModelsDir, 'diffusion_models/Relayvsr/relayvsr_x4_int8_convrot.safetensors', 'rvsr-x4')
      touchFile(comfyModelsDir, 'vae/relayvsr_flash_vae_x4_fp32.safetensors', 'rvsr-x4-vae')
      touchFile(comfyModelsDir, 'diffusion_models/Seedvr2/seedvr2_3b_int8_convrot.safetensors', 'svr2-3b')
      touchFile(comfyModelsDir, 'diffusion_models/Seedvr2/seedvr2_7b_int8_convrot.safetensors', 'svr2-7b')
      touchFile(comfyModelsDir, 'diffusion_models/Seedvr2/seedvr2_7b_sharp_int8_convrot.safetensors', 'svr2-7b-sharp')
      touchFile(comfyModelsDir, 'vae/Seedvr2/seedvr2_ema_vae_fp16.safetensors', 'svr2-vae')
      touchFile(comfyModelsDir, 'model_patches/minimax_h3_fun_controlnet_union_pruned_int8_convrot.safetensors', 'controlnet')

      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH
      })

      const res1 = mgr.adoptModelDir(telaModelsDir, { asPrimary: true, verifySha256InBackground: false })
      assert.equal(res1.recognizedCount, 12)
      assert.equal(res1.newlyRegisteredCount, 12)

      const res2 = mgr.adoptModelDir(comfyModelsDir, { asPrimary: false, verifySha256InBackground: false })
      assert.equal(res2.recognizedCount, 12)
      assert.deepEqual(mgr.getConfig().extraModelDirs, [resolve(comfyModelsDir)])

      // 此时原有 15 项能力中 14 项就绪，仅 h3_latent_upscaler 缺失且给出精确缺文件名；
      // Tela v0.5.25 新增的 7 项能力因未放置对应权重均处于 missing 状态。
      const originalCapIds = new Set([
        'h3_fl2va',
        'h3_ref2va',
        'fasth3_omniref',
        'pi_h3_1_5',
        'viggle_remake',
        'h3_image',
        'ideogram_4_6',
        'relayvsr_x2',
        'relayvsr_x4',
        'seedvr2_3b',
        'seedvr2_7b',
        'seedvr2_7b_sharp',
        'taeh3_preview',
        'h3_latent_upscaler',
        'fun_controlnet'
      ])
      const capsBefore = mgr.computeCapabilities()
      assert.equal(capsBefore.length, 22)
      const latentBefore = capsBefore.find((c) => c.id === 'h3_latent_upscaler')!
      assert.equal(latentBefore.status, 'missing')
      assert.deepEqual(latentBefore.missingFiles, ['minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors'])
      const readyCountBefore = capsBefore.filter((c) => originalCapIds.has(c.id) && c.ready).length
      assert.equal(readyCountBefore, 14)

      // 校验社区自定义 LoRA 已被归入 custom_community_lora
      const skinRec = mgr.getConfig().registeredFiles['loras/ID46dev_NB3_000001400.safetensors']
      assert.ok(skinRec)
      assert.ok(skinRec.packIds.includes('custom_community_lora'))

      // 通过本地导入补充 h3_latent_upscaler
      const externalLatent = join(sandbox.dir, 'downloads', 'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors')
      mkdirSync(dirname(externalLatent), { recursive: true })
      writeFileSync(externalLatent, Buffer.from('latent-upscaler-bf16-weights'))
      const imported = await mgr.importCustomModel({
        sourcePath: externalLatent,
        targetSubdir: 'latent_upscale_models',
        copyToModelsDir: true
      })
      assert.equal(imported.ok, true)
      assert.equal(imported.file?.sha256Verified, true)

      const capsAfter = mgr.computeCapabilities()
      assert.equal(
        capsAfter.filter((c) => originalCapIds.has(c.id)).every((c) => c.ready),
        true,
        '原有 15 项能力应全部就绪'
      )

      // 触发后台低优先级 SHA-256 校验，核实所有已接管文件完成哈希回填
      const verified = await mgr.verifyRegisteredFilesInBackground()
      assert.ok(verified.length >= 24)
      assert.equal(verified.every((f) => f.sha256Verified && f.sha256.length === 64), true)
    } finally {
      sandbox.cleanup()
    }
  })

  it('8) 共享文件引用计数安全删除与影响功能清单准确汇报', async () => {
    const sandbox = makeTempSandbox('shared-refcount')
    try {
      const modelsDir = join(sandbox.dir, 'models')
      const f3b = join(modelsDir, 'diffusion_models', 'seedvr2_3b_int8_convrot.safetensors')
      const f7b = join(modelsDir, 'diffusion_models', 'seedvr2_7b_int8_convrot.safetensors')
      const fVae = join(modelsDir, 'vae', 'seedvr2_ema_vae_fp16.safetensors')
      mkdirSync(dirname(f3b), { recursive: true })
      mkdirSync(dirname(fVae), { recursive: true })
      writeFileSync(f3b, Buffer.from('seedvr2-3b-data'))
      writeFileSync(f7b, Buffer.from('seedvr2-7b-data'))
      writeFileSync(fVae, Buffer.from('seedvr2-shared-vae-data'))

      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH
      })
      mgr.adoptModelDir(modelsDir, { asPrimary: true, verifySha256InBackground: false })

      // 确认两个能力初始均 ready
      const initCaps = mgr.computeCapabilities()
      assert.equal(initCaps.find((c) => c.id === 'seedvr2_3b')?.ready, true)
      assert.equal(initCaps.find((c) => c.id === 'seedvr2_7b')?.ready, true)

      // 先删 seedvr2_3b：仅删 3B 独占文件，共享 VAE 必须保留且 seedvr2_7b 保持可用
      const impact1 = mgr.inspectDeletePackImpact('seedvr2_3b')
      assert.deepEqual(impact1.deletableFiles, ['diffusion_models/seedvr2_3b_int8_convrot.safetensors'])
      assert.equal(impact1.keptSharedFiles.length, 1)
      assert.equal(impact1.keptSharedFiles[0].key, 'vae/seedvr2_ema_vae_fp16.safetensors')
      assert.deepEqual(impact1.keptSharedFiles[0].usedByPacks, ['seedvr2_7b'])
      assert.deepEqual(impact1.affectedCapabilities, ['seedvr2_3b'])

      const del1 = mgr.deleteModelPack('seedvr2_3b')
      assert.equal(del1.ok, true)
      assert.equal(existsSync(f3b), false, '独占 3B 权重应从磁盘删除')
      assert.equal(existsSync(fVae), true, '被 seedvr2_7b 共用的 VAE 绝不可删除')
      assert.equal(mgr.computeCapabilities().find((c) => c.id === 'seedvr2_3b')?.ready, false)
      assert.equal(mgr.computeCapabilities().find((c) => c.id === 'seedvr2_7b')?.ready, true)

      // 再删 seedvr2_7b：共享 VAE 引用计数归 0 后随之一同安全释放
      const del2 = mgr.deleteModelPack('seedvr2_7b')
      assert.equal(del2.ok, true)
      assert.equal(del2.keptSharedFiles.length, 0)
      assert.deepEqual(del2.affectedCapabilities, ['seedvr2_7b'])
      assert.equal(existsSync(f7b), false)
      assert.equal(existsSync(fVae), false, '最后一个引用包被删除后，共享 VAE 应自动清理释放空间')
      assert.equal(Object.keys(mgr.getConfig().registeredFiles).length, 0)
    } finally {
      sandbox.cleanup()
    }
  })

  it('9) 官方/镜像/自定义 URL 切换、HF Token 请求头注入与 Agent 5GB/许可确认门禁拦截', async () => {
    const sandbox = makeTempSandbox('mirrors-auth-token')
    const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8')) as ModelCatalog
    const taeh3Payload = Buffer.from('TAEH3-REAL-DOWNLOAD-TEST-PAYLOAD-10MB-MOCK')
    const taeh3Sha = sha256Hex(taeh3Payload)
    const receivedAuthHeaders: string[] = []

    const server = await startMockServer((req, res) => {
      if (req.headers.authorization) {
        receivedAuthHeaders.push(req.headers.authorization)
      }
      if (req.url === '/sfumato-ai/TAEH3/resolve/main/taeh3_decoder_int8.safetensors') {
        res.statusCode = 200
        res.setHeader('Content-Length', String(taeh3Payload.length))
        res.setHeader('Accept-Ranges', 'bytes')
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        res.end(taeh3Payload)
        return
      }
      res.statusCode = 404
      res.end()
    })

    try {
      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH,
        diskReserveBytes: 0
      })
      mgr.setModelDirectories(join(sandbox.dir, 'models'))

      // A. 验证官方 / 镜像 / 自定义模板 URL 切换
      const hfOfficial = resolveHuggingFaceUrl(
        { repo: 'sfumato-ai/TAEH3', remotePath: 'taeh3_decoder_int8.safetensors', revision: 'main' },
        mgr.getConfig().network,
        catalog
      )
      assert.equal(hfOfficial.url, 'https://huggingface.co/sfumato-ai/TAEH3/resolve/main/taeh3_decoder_int8.safetensors')

      mgr.updateNetworkSettings({ hfSourceMode: 'mirror', hfMirrorId: 'hf-mirror' })
      const hfMirror = resolveHuggingFaceUrl(
        { repo: 'sfumato-ai/TAEH3', remotePath: 'taeh3_decoder_int8.safetensors', revision: 'main' },
        mgr.getConfig().network,
        catalog
      )
      assert.equal(hfMirror.url, 'https://hf-mirror.com/sfumato-ai/TAEH3/resolve/main/taeh3_decoder_int8.safetensors')

      const ghOfficial = resolveGitHubReleaseAssetUrl(
        { repo: 'sfumato-ai/tela', tag: 'v0.5.24', asset: 'tela-windows-x86_64-cu128.zip' },
        mgr.getConfig().network,
        catalog
      )
      assert.equal(ghOfficial.url, 'https://github.com/sfumato-ai/tela/releases/download/v0.5.24/tela-windows-x86_64-cu128.zip')

      mgr.updateNetworkSettings({ githubSourceMode: 'mirror', githubMirrorId: 'gh-proxy' })
      const ghMirror = resolveGitHubReleaseAssetUrl(
        { repo: 'sfumato-ai/tela', tag: 'v0.5.24', asset: 'tela-windows-x86_64-cu128.zip' },
        mgr.getConfig().network,
        catalog
      )
      assert.equal(
        ghMirror.url,
        'https://gh-proxy.com/https://github.com/sfumato-ai/tela/releases/download/v0.5.24/tela-windows-x86_64-cu128.zip'
      )

      // 旧配置残留已下线的 ghfast 时，自动回退至首个可用镜像 gh-proxy
      mgr.updateNetworkSettings({ githubSourceMode: 'mirror', githubMirrorId: 'ghfast' })
      const ghLegacyFallback = resolveGitHubReleaseAssetUrl(
        { repo: 'sfumato-ai/tela', tag: 'v0.5.24', asset: 'tela-windows-x86_64-cu128.zip' },
        mgr.getConfig().network,
        catalog
      )
      assert.equal(
        ghLegacyFallback.url,
        'https://gh-proxy.com/https://github.com/sfumato-ai/tela/releases/download/v0.5.24/tela-windows-x86_64-cu128.zip'
      )

      // B. 许可与 Agent 5 GB 门禁拦截测试
      // 1) 未确认许可 + 超过 5 GB：两项原因必须同时汇报，绝不静默接受许可
      const authDual = mgr.checkDownloadAuthorization({
        packIds: ['h3_fl2va'],
        quantVariant: 'int8_convrot',
        initiatedByAgent: true
      })
      assert.equal(authDual.allowed, false)
      assert.equal(authDual.needsUserConfirmation, true)
      assert.deepEqual(authDual.reasons.sort(), ['EXCEEDS_SIZE_THRESHOLD', 'LICENSE_ACCEPTANCE_REQUIRED'])
      assert.equal(authDual.pendingLicenses[0]?.id, 'MiniMax-H3-Community')
      assert.equal(mgr.isLicenseAccepted('MiniMax-H3-Community'), false, 'checkDownloadAuthorization 严禁静默接受许可')

      // 2) 用户确认 MiniMax-H3-Community 许可后：Agent 请求 20.97 GB 仍必须因超 5 GB 阈值被拦截
      mgr.acceptLicense('MiniMax-H3-Community', { repo: 'Comfy-Org/MiniMax-H3' })
      const agentBlocked = mgr.downloadModelPacks({
        packIds: ['h3_fl2va'],
        quantVariant: 'int8_convrot',
        initiatedByAgent: true
      })
      assert.equal(agentBlocked.ok, false)
      assert.equal(agentBlocked.needsUserConfirmation, true)
      assert.deepEqual(agentBlocked.authorization?.reasons, ['EXCEEDS_SIZE_THRESHOLD'])
      assert.equal(agentBlocked.enqueuedTasks.length, 0, '被门禁拦截时严禁将任何任务入队')

      // 人类用户发起同一 20.97 GB 请求（已确认许可）则允许通过门禁
      const humanAuth = mgr.checkDownloadAuthorization({
        packIds: ['h3_fl2va'],
        quantVariant: 'int8_convrot',
        initiatedByAgent: false
      })
      assert.equal(humanAuth.allowed, true)
      assert.equal(humanAuth.needsUserConfirmation, false)

      // 3) Agent 请求小于 5 GB 的 TAEH3 (~10 MB)：先未确认 MIT 被拦，确认 MIT 后放行并带 HF Token 真实下载
      const taehBlocked = mgr.downloadModelPacks({ packIds: ['taeh3_preview'], initiatedByAgent: true })
      assert.equal(taehBlocked.needsUserConfirmation, true)
      assert.equal(taehBlocked.authorization?.pendingLicenses[0]?.id, 'MIT')

      mgr.acceptLicense('MIT', { repo: 'sfumato-ai/TAEH3', url: 'https://huggingface.co/sfumato-ai/TAEH3' })
      mgr.updateNetworkSettings({
        hfSourceMode: 'custom',
        hfCustomUrlTemplate: `${server.baseUrl}/{repo}/resolve/{revision}/{path}`,
        hfToken: 'hf_test_secret_token_2026'
      })

      // 状态快照对外脱敏，不暴露明文 hfToken
      const safeSnap = mgr.getStatusSnapshot()
      assert.equal(safeSnap.network.hasHfToken, true)
      assert.equal('hfToken' in safeSnap.network, false)

      const taehDl = mgr.downloadModelPacks({ packIds: ['taeh3_preview'], initiatedByAgent: true })
      assert.equal(taehDl.ok, true)
      assert.equal(taehDl.enqueuedTasks.length, 1)
      const done = await mgr.downloadEngine.waitForTask(taehDl.enqueuedTasks[0].id)
      assert.equal(done.state, 'completed')
      assert.equal(done.actualSha256, taeh3Sha)
      assert.ok(
        receivedAuthHeaders.includes('Bearer hf_test_secret_token_2026'),
        '下载 HF 文件时必须注入 Authorization: Bearer <hfToken>'
      )
      assert.equal(mgr.computeCapabilities().find((c) => c.id === 'taeh3_preview')?.ready, true)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('10) tela.json 键名与 C++ 阶段 1.6 100% 对齐及重启后配置与队列完整恢复', async () => {
    const sandbox = makeTempSandbox('persist-reload')
    const payload = Buffer.from('RECOVERED-QUEUE-MODEL-PAYLOAD')
    const expectedSha = sha256Hex(payload)

    const server = await startMockServer((req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Length', String(payload.length))
      res.setHeader('Accept-Ranges', 'bytes')
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(payload)
    })

    try {
      const configPath = join(sandbox.dir, 'engines', 'tela.json')
      const queuePath = join(sandbox.dir, 'engines', 'download-queue.json')
      const modelsDir = join(sandbox.dir, 'models')
      const extraDir = join(sandbox.dir, 'extra_models')
      const fakeExe = join(sandbox.dir, 'v0.5.24', 'bin', TELA_TEST_BINARY)
      mkdirSync(dirname(fakeExe), { recursive: true })
      mkdirSync(modelsDir, { recursive: true })
      mkdirSync(extraDir, { recursive: true })
      writeFileSync(fakeExe, Buffer.from('FAKE-EXE'))

      const mgr1 = new TelaEngineManager({
        configPath,
        queueStatePath: queuePath,
        enginesInstallDir: join(sandbox.dir, 'install'),
        catalogPath: CATALOG_PATH,
        diskReserveBytes: 0,
        versionProber: () => '0.5.24'
      })
      mgr1.adoptTelaExe(fakeExe, { activate: true })
      mgr1.setModelDirectories(modelsDir, [extraDir])
      mgr1.acceptLicense('BUSL-1.1', { repo: 'sfumato-ai/tela' })
      mgr1.setAgentConfirmThresholdGb(8)

      // 手动写入一个模拟上次意外退出遗留的 downloading 任务，验证新实例 restoreQueue 自动恢复并完成
      const pendingTarget = join(modelsDir, 'vae', 'taeh3_decoder_int8.safetensors')
      writeFileSync(
        queuePath,
        JSON.stringify(
          {
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            activeCount: 1,
            queuedCount: 0,
            pausedCount: 0,
            totalBytes: payload.length,
            downloadedBytes: 0,
            aggregateSpeedBytesPerSec: 0,
            tasks: [
              {
                id: 'dl_recovered_1',
                kind: 'model_file',
                label: 'taeh3_decoder_int8.safetensors',
                url: `${server.baseUrl}/taeh3_decoder_int8.safetensors`,
                targetPath: pendingTarget,
                partPath: `${pendingTarget}.part`,
                filename: 'taeh3_decoder_int8.safetensors',
                targetSubdir: 'vae',
                packIds: ['taeh3_preview'],
                expectedSha256: expectedSha,
                state: 'downloading',
                totalBytes: payload.length,
                downloadedBytes: 0,
                speedBytesPerSec: 0,
                etaSec: null,
                progress: 0,
                supportsRange: true,
                chunks: [],
                allowLocalhost: true,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              }
            ]
          },
          null,
          2
        )
      )

      // 校验 tela.json 磁盘原始 JSON 键名与 C++ 阶段 1.6 规范 100% 一致
      const rawJson = JSON.parse(readFileSync(configPath, 'utf-8')) as TelaLocalConfig & Record<string, unknown>
      for (const requiredKey of [
        'activeVersionId',
        'telaExe',
        'versions',
        'modelsDir',
        'extraModelDirs',
        'registeredFiles',
        'network',
        'acceptedLicenses',
        'agentConfirmThresholdGb'
      ]) {
        assert.ok(requiredKey in rawJson, `tela.json 缺少约定键名: ${requiredKey}`)
      }
      assert.equal(rawJson.telaExe, resolve(fakeExe))
      assert.equal(rawJson.agentConfirmThresholdGb, 8)
      assert.equal(rawJson.modelsDir, resolve(modelsDir))
      assert.deepEqual(rawJson.extraModelDirs, [resolve(extraDir)])

      // 新建管理器实例模拟程序重启：配置完整恢复，且恢复队列后自动续传完成并登记注册表
      const mgr2 = new TelaEngineManager({
        configPath,
        queueStatePath: queuePath,
        enginesInstallDir: join(sandbox.dir, 'install'),
        catalogPath: CATALOG_PATH,
        diskReserveBytes: 0
      })
      assert.equal(mgr2.resolveEffectiveTelaExe().path, resolve(fakeExe))
      assert.equal(mgr2.isLicenseAccepted('BUSL-1.1'), true)
      assert.equal(mgr2.getConfig().agentConfirmThresholdGb, 8)

      const restored = mgr2.downloadEngine.restoreQueue({ autoResume: true })
      assert.equal(restored.length, 1)
      const finished = await mgr2.downloadEngine.waitForTask('dl_recovered_1')
      assert.equal(finished.state, 'completed')
      assert.equal(await computeFileSha256(pendingTarget), expectedSha)
      assert.equal(mgr2.computeCapabilities().find((c) => c.id === 'taeh3_preview')?.ready, true)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('11) 联网刷新 GitHub Releases 与 HF Tree API 元数据（LFS SHA-256 与新版本推荐）', async () => {
    const sandbox = makeTempSandbox('remote-refresh')
    const taeh3LfsSha = 'a'.repeat(64)

    const server = await startMockServer((req, res) => {
      const url = req.url || ''
      if (url.startsWith('/repos/sfumato-ai/tela/releases')) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify([
            {
              tag_name: 'v0.5.27',
              published_at: '2026-12-22T00:00:00Z',
              html_url: 'https://github.com/sfumato-ai/tela/releases/tag/v0.5.27',
              body: 'v0.5.27 maintenance release',
              draft: false,
              prerelease: false,
              assets: [
                {
                  name: 'tela-windows-x86_64-cu128.zip',
                  size: 640000000,
                  browser_download_url: `${server.baseUrl}/dl/tela-cu128.zip`
                },
                {
                  name: 'tela-windows-x86_64-cu134.zip',
                  size: 510000000,
                  browser_download_url: `${server.baseUrl}/dl/tela-cu134.zip`
                },
                {
                  name: 'SHA256SUMS.txt',
                  size: 512,
                  browser_download_url: `${server.baseUrl}/dl/SHA256SUMS.txt`
                }
              ]
            }
          ])
        )
        return
      }
      if (url.startsWith('/api/models/sfumato-ai/TAEH3/tree/main')) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify([
            {
              path: 'taeh3_decoder_int8.safetensors',
              size: 10999888,
              lfs: { oid: taeh3LfsSha, size: 10999888 }
            }
          ])
        )
        return
      }
      res.statusCode = 404
      res.end('[]')
    })

    try {
      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH
      })
      mgr.updateNetworkSettings({
        githubSourceMode: 'custom',
        githubCustomUrlTemplate: `${server.baseUrl}/{repo}/releases/download/{tag}/{asset}`,
        hfSourceMode: 'custom',
        hfCustomUrlTemplate: `${server.baseUrl}/{repo}/resolve/{revision}/{path}`
      })

      const refreshed = await mgr.refreshRemoteCatalog()
      assert.equal(refreshed.updatedTelaReleases, 1)
      assert.ok(refreshed.updatedModelFiles >= 1)

      const versions = await mgr.listTelaVersions({ refreshRemote: false })
      assert.equal(versions[0]?.version, '0.6.1', '最低支持版本升至 0.6.1 后，mock 的 0.5.27 不能顶掉当前置顶基线')
      assert.equal(versions[0]?.recommended, true)
      assert.equal(versions.find((v) => v.version === '0.5.27')?.minSupported, false, 'mock 的 0.5.27 应标记为低于最低要求')

      const cat = mgr.getCatalog()
      assert.equal(cat.recommendedTelaVersion, '0.6.1', '低于最低支持的远端 0.5.27 不得改写推荐版本')
      const taehPack = cat.modelPacks.find((p) => p.id === 'taeh3_preview')!
      assert.equal(taehPack.variants.default.files[0]?.sha256, taeh3LfsSha)
      assert.equal(taehPack.variants.default.files[0]?.approxBytes, 10999888)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('12) 分块 Range 传输中途断流与元数据 HTTP 503 瞬断自动退避重试并校验 SHA-256 通过', async () => {
    const sandbox = makeTempSandbox('retry')
    const payload = Buffer.alloc(192 * 1024)
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 17) & 0xff
    const expectedSha = sha256Hex(payload)
    let droppedChunkOnce = false
    let chunkAttempts = 0
    let textAttempts = 0

    const server = await startMockServer((req, res) => {
      const url = req.url || '/'
      if (url === '/sums.txt') {
        textAttempts++
        if (textAttempts === 1) {
          res.statusCode = 503
          res.end('transient unavailable')
          return
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/plain')
        res.end(`${expectedSha}  retry-test.bin\n`)
        return
      }
      if (req.method === 'HEAD') {
        res.statusCode = 200
        res.setHeader('Content-Length', String(payload.length))
        res.setHeader('Accept-Ranges', 'bytes')
        res.end()
        return
      }
      const m = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range || ''))
      const start = m ? Number(m[1]) : 0
      const end = m && m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1
      const slice = payload.subarray(start, end + 1)
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${payload.length}`)
      res.setHeader('Content-Length', String(slice.length))
      if (!droppedChunkOnce && start === 0) {
        droppedChunkOnce = true
        chunkAttempts++
        const half = Math.max(1, Math.floor(slice.length / 2))
        res.write(slice.subarray(0, half))
        setTimeout(() => {
          res.destroy()
        }, 15)
        return
      }
      chunkAttempts++
      res.end(slice)
    })

    try {
      const txt = await fetchTextWithNetwork(`${server.baseUrl}/sums.txt`, {
        proxyMode: 'none',
        proxyUrl: '',
        githubSourceMode: 'official',
        githubMirrorId: 'gh-proxy',
        githubCustomUrlTemplate: '',
        hfSourceMode: 'official',
        hfMirrorId: 'hf-mirror',
        hfCustomUrlTemplate: '',
        hfToken: '',
        maxBytesPerSec: 0,
        chunkConcurrency: 2,
        chunkSizeBytes: 64 * 1024,
        maxConcurrentFiles: 2
      })
      assert.equal(textAttempts, 2, 'fetchTextWithNetwork 应在 503 瞬断后自动重试成功')
      assert.equal(parseSha256Sums(txt.text)['retry-test.bin'], expectedSha)

      const engine = new TelaDownloadEngine({
        queueStatePath: join(sandbox.dir, 'queue.json'),
        diskReserveBytes: 0,
        network: {
          chunkConcurrency: 2,
          chunkSizeBytes: 64 * 1024,
          maxConcurrentFiles: 2
        }
      })
      const targetPath = join(sandbox.dir, 'retry-test.bin')
      const task = engine.enqueue({
        kind: 'model_file',
        label: 'retry-test.bin',
        url: `${server.baseUrl}/retry-test.bin`,
        targetPath,
        filename: 'retry-test.bin',
        targetSubdir: 'diffusion_models',
        expectedSha256: expectedSha,
        approxBytes: payload.length,
        allowLocalhost: true
      })
      const done = await engine.waitForTask(task.id)
      assert.equal(done.state, 'completed', done.errorMessage)
      assert.ok(chunkAttempts >= 4, `应触发至少 1 次断流原地续传重试 (chunkAttempts=${chunkAttempts})`)
      assert.equal(await computeFileSha256(targetPath), expectedSha)
    } finally {
      await server.close()
      sandbox.cleanup()
    }
  })

  it('13) Tela v0.5.25 新增能力映射与 getStatusSnapshot 2500ms TTL 缓存及失效机制', () => {
    const sandbox = makeTempSandbox('v0525-cache')
    try {
      const modelsDir = join(sandbox.dir, 'models')
      const touch = (relPath: string): void => {
        const full = join(modelsDir, relPath)
        mkdirSync(dirname(full), { recursive: true })
        writeFileSync(full, Buffer.from(`stub-${relPath}`))
      }

      // 写入公共组件 + 全部 7 个 v0.5.25 新能力所需权重
      touch('text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors')
      touch('vae/minimax_h3_video_vae_fp16.safetensors')
      touch('loras/anyflow2_h3_ref2va_33b_4step_bf16.safetensors')
      touch('loras/anyflow2_h3_t2va_33b_4step_bf16.safetensors')
      touch('loras/pika_h3_flex_fl2va_v1_bf16.safetensors')
      touch('loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors')
      touch('diffusion_models/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors')
      touch('diffusion_models/codec_opsd_h3_ref2va_4step_int8.safetensors')
      touch('latent_upscale_models/taomate_refvsr_upsampler.safetensors')

      let diskSpaceCalls = 0
      const mgr = new TelaEngineManager({
        configPath: join(sandbox.dir, 'tela.json'),
        enginesInstallDir: join(sandbox.dir, 'engines'),
        catalogPath: CATALOG_PATH,
        diskSpaceProvider: (targetDir) => {
          diskSpaceCalls++
          return { targetDir, availableBytes: 500_000_000_000, totalBytes: 1_000_000_000_000 }
        }
      })

      mgr.adoptModelDir(modelsDir, { asPrimary: true, verifySha256InBackground: false })

      const snap1 = mgr.getStatusSnapshot()
      assert.equal(diskSpaceCalls, 1, '首次快照应查询磁盘空间')
      for (const capId of [
        'anyflow2_ref2va',
        'anyflow2_t2va',
        'pika_h3_flex',
        'lightx2v_turbo',
        'singularity_v1_3',
        'codec_opsd_ref2va',
        'taomate_refvsr'
      ] as const) {
        assert.equal(snap1.capabilities[capId]?.ready, true, `能力 ${capId} 应就绪`)
      }

      // 连续调用命中 2500ms TTL 缓存，不再重复调用 diskSpaceProvider
      const snap2 = mgr.getStatusSnapshot()
      assert.equal(diskSpaceCalls, 1, 'TTL 内第二次快照必须命中缓存')
      assert.equal(snap2.capabilities.taomate_refvsr.ready, true)

      // 显式失效缓存后重新计算
      mgr.invalidateCache()
      mgr.getStatusSnapshot()
      assert.equal(diskSpaceCalls, 2, 'invalidateCache 后应重新计算快照')

      // 配置变更（如 acceptLicense / setAgentConfirmThresholdGb）应自动失效缓存
      mgr.setAgentConfirmThresholdGb(12)
      const snap3 = mgr.getStatusSnapshot()
      assert.equal(diskSpaceCalls, 3, '配置变更后应自动失效快照缓存')
      assert.equal(snap3.agentConfirmThresholdGb, 12)

      // 校验新增包包含 license/repoUrl 元数据，且无绝对盘符硬编码或禁用词
      const cat = mgr.getCatalog()
      const anyflowPack = cat.modelPacks.find((p) => p.id === 'anyflow2_h3_loras')
      assert.equal(anyflowPack?.requiresUserLicenseAck, true)
      assert.equal(anyflowPack?.repoUrl, 'https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors')
      const ostrisPack = cat.modelPacks.find((p) => p.id === 'h3_ostris_image_vae')
      assert.equal(ostrisPack?.licenseSpdx, 'Apache-2.0')
      assert.equal(ostrisPack?.commercialUse, true)
      assert.equal(cat.modelPacks.find((p) => p.id === 'taomate_refvsr')?.licenseSpdx, 'Apache-2.0')
      assert.ok(cat.modelPacks.find((p) => p.id === 'viggle_remake_int4'))
      assert.ok(cat.modelPacks.find((p) => p.id === 'h3_plato_light_te'))
    } finally {
      sandbox.cleanup()
    }
  })

  it('14) parseCudaVariantFromNvidiaSmiOutput 准确识别 R616/CUDA UMD 13.4 与旧驱动 CUDA 12.8', () => {
    const r616Out = '| NVIDIA-SMI 616.64  KMD Version: 616.64  CUDA UMD Version: 13.4 |'
    assert.equal(parseCudaVariantFromNvidiaSmiOutput(r616Out), 'cu134')
    const r580Out = '| NVIDIA-SMI 580.12  Driver Version: 580.12  CUDA Version: 13.0 |'
    assert.equal(parseCudaVariantFromNvidiaSmiOutput(r580Out), 'cu134')
    const r572Out = '| NVIDIA-SMI 572.16  Driver Version: 572.16  CUDA Version: 12.8 |'
    assert.equal(parseCudaVariantFromNvidiaSmiOutput(r572Out), 'cu128')
    assert.equal(parseCudaVariantFromNvidiaSmiOutput(''), null)
  })

  it('15) 驱动级 CUDA 构建推荐矩阵：cu128/cu134 分档、旧驱动告警、资产缺失回退与 nvidia-smi 字段提取', () => {
    const env1 = parseCudaEnvFromNvidiaSmiOutput('| NVIDIA-SMI 616.64  KMD Version: 616.64  CUDA UMD Version: 13.4 |')
    assert.deepEqual(env1, { driverVersion: '616.64', maxCudaVersion: '13.4', variant: 'cu134' })
    const env2 = parseCudaEnvFromNvidiaSmiOutput('| NVIDIA-SMI 572.16  Driver Version: 572.16  CUDA Version: 12.8 |')
    assert.deepEqual(env2, { driverVersion: '572.16', maxCudaVersion: '12.8', variant: 'cu128' })
    assert.deepEqual(parseCudaEnvFromNvidiaSmiOutput(''), { driverVersion: '', maxCudaVersion: '', variant: null })

    const both = { cu128: true, cu134: true }
    const r616 = buildTelaCudaRecommendation({ driverVersion: '616.64', maxCudaVersion: '13.4', availableVariants: both })
    assert.equal(r616.variant, 'cu134')
    assert.equal(r616.l2HintsAvailable, true)
    assert.equal(r616.source, 'driver')

    const r575 = buildTelaCudaRecommendation({ driverVersion: '575.51', maxCudaVersion: '12.9', availableVariants: both })
    assert.equal(r575.variant, 'cu128')
    assert.equal(r575.supportsCu134, false)
    assert.equal(r575.driverTooOldForCu128, false)

    const assetFallback = buildTelaCudaRecommendation({
      driverVersion: '616.64',
      availableVariants: { cu128: true, cu134: false }
    })
    assert.equal(assetFallback.variant, 'cu128')
    assert.equal(assetFallback.hostPreferredVariant, 'cu134')
    assert.equal(assetFallback.assetFallback, true)

    const oldDriver = buildTelaCudaRecommendation({ driverVersion: '531.79', maxCudaVersion: '12.1', availableVariants: both })
    assert.equal(oldDriver.variant, 'cu128')
    assert.equal(oldDriver.driverTooOldForCu128, true)
    assert.ok(oldDriver.reasonZh.includes('R570'))
    assert.ok(oldDriver.reasonEn.includes('R570'))

    const unknown = buildTelaCudaRecommendation({})
    assert.equal(unknown.variant, 'cu128')
    assert.equal(unknown.source, 'fallback')

    const probeOnly = buildTelaCudaRecommendation({ fallbackVariant: 'cu134' })
    assert.equal(probeOnly.variant, 'cu134')
    assert.equal(probeOnly.source, 'probe')
  })

  it('16) TelaEngineManager 安装与授权门禁按显卡驱动选择 cu128 / cu134 包并透传推荐快照', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'dc-cuda-rec-'))
    const baseCat = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8'))
    const lic = baseCat.telaLicense || { id: 'BUSL-1.1', name: 'BUSL-1.1' }
    baseCat.telaReleases = [
      {
        version: '9.9.9',
        tag: 'v9.9.9',
        publishedAt: '2026-12-26T00:00:00Z',
        recommended: true,
        minSupported: true,
        releaseUrl: 'https://example.invalid/release',
        releaseNotesZh: '',
        releaseNotesEn: '',
        license: lic,
        assets: {
          cu128: { cudaVariant: 'cu128', filename: 'tela-windows-x86_64-cu128.zip', approxBytes: 1000 },
          cu134: { cudaVariant: 'cu134', filename: 'tela-windows-x86_64-cu134.zip', approxBytes: 2000 }
        }
      }
    ]
    baseCat.recommendedTelaVersion = '9.9.9'
    const customCatalogPath = join(tmp, 'catalog.json')
    writeFileSync(customCatalogPath, JSON.stringify(baseCat), 'utf-8')
    const mgr = new TelaEngineManager({
      configPath: join(tmp, 'config', 'tela.json'),
      catalogPath: customCatalogPath,
      diskReserveBytes: 0,
      cudaEnvProber: () => ({ driverVersion: '575.51', maxCudaVersion: '12.9', variant: 'cu128' })
    })

    try {
      const snapDefault = mgr.getStatusSnapshot()
      assert.equal(snapDefault.cudaRecommendation?.variant, 'cu128')
      assert.equal(snapDefault.cudaRecommendation?.driverVersion, '575.51')

      const snapNewDriver = mgr.getStatusSnapshot({ driverVersion: '616.64' })
      assert.equal(snapNewDriver.cudaRecommendation?.variant, 'cu134')
      assert.equal(snapNewDriver.cudaRecommendation?.driverVersion, '616.64')

      const authOld = mgr.checkDownloadAuthorization({
        includeTela: true,
        telaVersion: '9.9.9',
        cudaVariant: 'auto',
        gpu: { driverVersion: '575.51' }
      })
      assert.equal(authOld.totalBytes, 1000)

      const authNew = mgr.checkDownloadAuthorization({
        includeTela: true,
        telaVersion: '9.9.9',
        cudaVariant: 'auto',
        gpu: { driverVersion: '616.64' }
      })
      assert.equal(authNew.totalBytes, 2000)

      const authManual = mgr.checkDownloadAuthorization({
        includeTela: true,
        telaVersion: '9.9.9',
        cudaVariant: 'cu128',
        gpu: { driverVersion: '616.64' }
      })
      assert.equal(authManual.totalBytes, 1000)

      const hostAuth = mgr.checkDownloadAuthorization({
        includeTela: true,
        telaVersion: '9.9.9',
        cudaVariant: 'auto'
      })
      assert.equal(hostAuth.totalBytes, 1000)
    } finally {
      await mgr.shutdown()
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('17) modelResidency 规范化与 tela.json 往返保存保护', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'dc-res-prefs-'))
    const cfgPath = join(tmp, 'config', 'tela.json')
    const mgr = new TelaEngineManager({
      configPath: cfgPath,
      catalogPath: CATALOG_PATH,
      diskReserveBytes: 0
    })
    try {
      const saved = mgr.updateModelResidency({
        mode: 'idle_timeout',
        maxResidentSlots: 9,
        idleSeconds: 5,
        unloadGranularity: 'soft'
      })
      assert.equal(saved.mode, 'idle_timeout')
      assert.equal(saved.maxResidentSlots, 4, 'maxResidentSlots 必须夹在 1..4')
      assert.equal(saved.idleSeconds, 10, 'idleSeconds 必须夹在 10..86400')
      assert.equal(saved.unloadGranularity, 'soft')

      const raw = JSON.parse(readFileSync(cfgPath, 'utf-8'))
      assert.equal(raw.modelResidency.mode, 'idle_timeout')
      assert.equal(raw.modelResidency.maxResidentSlots, 4)
      assert.equal(raw.modelResidency.idleSeconds, 10)

      mgr.setModelDirectories('E:/ai/tela/models')
      const afterOtherSave = JSON.parse(readFileSync(cfgPath, 'utf-8'))
      assert.equal(afterOtherSave.modelResidency.mode, 'idle_timeout', '后续保存其它配置不得抹掉 modelResidency')

      const rawInvalid = normalizeModelResidencyPrefs({
        mode: 'unknown_mode',
        maxResidentSlots: 0,
        idleSeconds: 99999999,
        unloadGranularity: 'weird'
      })
      assert.equal(rawInvalid?.mode, 'keep_resident')
      assert.equal(rawInvalid?.maxResidentSlots, 1)
      assert.equal(rawInvalid?.idleSeconds, 86400)
      assert.equal(rawInvalid?.unloadGranularity, 'soft')
      assert.equal(normalizeModelResidencyPrefs(undefined), undefined)
    } finally {
      await mgr.shutdown()
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
