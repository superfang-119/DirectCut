// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.0.0 单进程统一 Studio 桥接器。
 *
 * 设计铁律：
 * 1. 严禁加载第二个原生模块（绝不加载 `directstudio_core.node`）；
 * 2. 复用主进程唯一的 `directcut_core.node` 与共享 `McpEngine` 实例，确保制片分镜与剪辑时间线 100% 共享状态且冷启动零开销；
 * 3. `callStudioTool` 先过 `mcpDesktopBridge.delegate.interceptToolCall`（让 `manage_engine` / `get_hardware_and_tela_status` 等桌面拦截工具直达真实 `TelaEngineManager`），
 *    再走 `addon.mcpDispatch`，并将 `liveProjectMutated` 等副作用实时同步到主窗口。
 */

import { MCP_SSOT_TOOL_COUNT } from '../../shared/mcpGeneratedCatalog'
import type { StudioMcpStatus, StudioToolCallResult } from '../../shared/telaIpcTypes'
import { locateCliBinary } from '../agentConnect'
import {
  getSharedGpuSerialMutex,
  shouldAcquireLocalGpuLock,
  waitForNativeRenderIdleIfNeeded
} from '../gpuSerialMutex'
import type { DesktopMcpToolDelegate, McpServerStatus } from '../mcpServer'
import { ensureNativeAddonAsync, markNativeProjectTouched } from '../nativeBridge'
import { projectSyncGate } from '../projectSyncGate'

const DEFAULT_UNIFIED_MCP_PORT = 47920
const DEFAULT_UNIFIED_MCP_URL = `http://127.0.0.1:${DEFAULT_UNIFIED_MCP_PORT}/mcp`

export interface StudioBridgeContext {
  getToolDelegate: () => DesktopMcpToolDelegate | null
  getMcpServerStatus: () => McpServerStatus | null
  onProjectMutated: (roomJson: string) => void
  onPlaybackChanged?: (action: string, time: number) => void
  onUiStatePatched?: (patch: Record<string, unknown>) => void
  onProjectMetaChanged?: (title: string, filePath: string) => void
  getDefaultWorkspaceDir: () => string
}

let bridgeCtx: StudioBridgeContext | null = null
let nextRpcId = 1
let trackedWorkspaceDir = ''

/** 绑定主进程上下文（仅存函数引用，不触发任何引擎或 Tela 懒初始化） */
export function configureStudioBridge(ctx: StudioBridgeContext): void {
  bridgeCtx = ctx
}

/** 获取当前已识别的 Studio 工作区目录（用于临时遮罩与 3D 截图落盘） */
export function getStudioWorkspaceDir(fallback = ''): string {
  if (trackedWorkspaceDir) return trackedWorkspaceDir
  return bridgeCtx?.getDefaultWorkspaceDir?.() || fallback
}

/** 返回统一 `:47920` 单实例 MCP 服务状态 */
export function getStudioMcpStatus(): StudioMcpStatus {
  const st = bridgeCtx?.getMcpServerStatus?.()
  if (st) {
    return {
      running: Boolean(st.running),
      port: st.port || DEFAULT_UNIFIED_MCP_PORT,
      url: st.endpoint || DEFAULT_UNIFIED_MCP_URL,
      toolCount: st.toolCount || MCP_SSOT_TOOL_COUNT
    }
  }
  return {
    running: false,
    port: DEFAULT_UNIFIED_MCP_PORT,
    url: DEFAULT_UNIFIED_MCP_URL,
    toolCount: MCP_SSOT_TOOL_COUNT
  }
}

/** 生成统一 `:47920` / `directcut` 服务名的 HTTP 与 Stdio MCP 配置代码片段 */
export function buildUnifiedAgentMcpConfigs(lang?: string): Record<string, string> {
  const st = getStudioMcpStatus()
  const url = st.url || DEFAULT_UNIFIED_MCP_URL
  const cliPath = locateCliBinary()
  const isZh = (lang || '').toLowerCase().startsWith('zh')

  const httpConfig = {
    mcpServers: {
      directcut: { url }
    }
  }
  const stdioConfig = {
    mcpServers: {
      directcut: {
        command: cliPath || 'directcut-cli.exe',
        args: ['--mcp']
      }
    }
  }
  return {
    [isZh ? 'Streamable HTTP（推荐 · 统一 :47920）' : 'Streamable HTTP (Recommended · :47920)']: JSON.stringify(
      httpConfig,
      null,
      2
    ),
    [isZh ? 'Stdio 本地桥接（directcut-cli）' : 'Stdio Local Bridge (directcut-cli)']: JSON.stringify(
      stdioConfig,
      null,
      2
    )
  }
}

interface ParsedRpcResponse {
  error?: { code?: number; message?: string }
  result?: {
    isError?: boolean
    content?: Array<{
      type?: string
      text?: string
      data?: string
      mimeType?: string
    }>
  }
}

/**
 * 通过唯一 `directcut_core.node` 的 `mcpDispatch` 调用任意 Studio / DirectCut 工具，
 * 并先经过桌面代理拦截（`manage_engine`、`get_hardware_and_tela_status` 等）。
 */
export async function callStudioTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {}
): Promise<StudioToolCallResult<T>> {
  const cleanName = typeof name === 'string' ? name.trim() : ''
  if (!cleanName) {
    return { ok: false, error: 'Tool name is required' }
  }
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const delegate = bridgeCtx?.getToolDelegate?.() ?? null
  const callCtx = { clientName: 'DirectCut-UI', draftToken: '' }

  // 1. 先过桌面拦截器（让 manage_engine / get_hardware_and_tela_status 等直达 TelaEngineManager）
  if (delegate?.interceptToolCall) {
    try {
      const intercepted = await delegate.interceptToolCall(cleanName, safeArgs, callCtx)
      if (intercepted) {
        if (!intercepted.ok) {
          const errMsg =
            typeof intercepted.data?.error === 'string' && intercepted.data.error
              ? intercepted.data.error
              : 'Tool call failed'
          return { ok: false, data: intercepted.data as T, error: errMsg }
        }
        return { ok: true, data: intercepted.data as T }
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  // 2. 复用唯一已加载的 directcut_core.node 分发 JSON-RPC 2.0 tools/call
  try {
    const addon = await ensureNativeAddonAsync()
    if (!addon || !addon.mcpDispatch) {
      return { ok: false, error: 'Native DirectCut MCP engine not loaded' }
    }

    const reqBody = JSON.stringify({
      jsonrpc: '2.0',
      id: nextRpcId++,
      method: 'tools/call',
      params: { name: cleanName, arguments: safeArgs }
    })
    const runNative = async () => {
      await projectSyncGate.waitForIdle({ propagateFailure: cleanName !== 'open_project' })
      return addon.mcpDispatchAsync
        ? await addon.mcpDispatchAsync(reqBody, 'DirectCut-UI', '')
        : addon.mcpDispatch(reqBody, 'DirectCut-UI', '')
    }
    const needsGpuLock = shouldAcquireLocalGpuLock(cleanName, safeArgs)
    const res = needsGpuLock
      ? await getSharedGpuSerialMutex().runExclusive(
          { holder: 'DirectCut-UI', tool: cleanName },
          async () => {
            const disp = await runNative()
            try {
              const pRpc = JSON.parse(disp.responseJson) as ParsedRpcResponse
              const txt = pRpc.result?.content?.[0]?.text
              const parsedObj = txt ? (JSON.parse(txt) as Record<string, unknown>) : null
              await waitForNativeRenderIdleIfNeeded(
                cleanName,
                safeArgs,
                pRpc.result?.isError ? null : parsedObj,
                async () => {
                  const qReq = JSON.stringify({
                    jsonrpc: '2.0',
                    id: 0,
                    method: 'tools/call',
                    params: { name: 'get_job_queue', arguments: {} }
                  })
                  const qRes = addon.mcpDispatchAsync
                    ? await addon.mcpDispatchAsync(qReq, 'GpuMutexPoll', '')
                    : addon.mcpDispatch(qReq, 'GpuMutexPoll', '')
                  const qRpc = JSON.parse(qRes.responseJson) as ParsedRpcResponse
                  const qt = qRpc.result?.content?.[0]?.text
                  return qt ? (JSON.parse(qt) as { jobs?: Array<{ status?: string }> }) : null
                }
              )
            } catch {
              // ignore poll parse error
            }
            return disp
          }
        )
      : await runNative()
    if (res.liveProjectMutated) markNativeProjectTouched()

    // 3. 将原生引擎的时间线/工程变更同步给主窗口（与 mcpServer.ts 保持一致）
    if (res.liveProjectMutated && res.updatedRoomJson) {
      bridgeCtx?.onProjectMutated?.(res.updatedRoomJson)
    }
    if (res.projectMetaChanged) {
      bridgeCtx?.onProjectMetaChanged?.(res.projectTitle || 'Untitled.room', res.projectFilePath || '')
    }
    if (res.uiChanged && res.uiPatchJson) {
      try {
        const patch = JSON.parse(res.uiPatchJson) as Record<string, unknown>
        bridgeCtx?.onUiStatePatched?.(patch)
      } catch {
        // ignore invalid uiPatchJson
      }
    }
    if (res.playbackChanged) {
      bridgeCtx?.onPlaybackChanged?.(res.playbackAction, res.playbackTime)
    }

    // 4. 解析 JSON-RPC result.content（含文本 JSON 与可选 base64 image 块）
    const parsed = JSON.parse(res.responseJson) as ParsedRpcResponse
    if (parsed.error) {
      return { ok: false, error: parsed.error.message || 'MCP error' }
    }

    const blocks = Array.isArray(parsed.result?.content) ? parsed.result.content : []
    const textParts: string[] = []
    let imageBase64: string | undefined
    let imageMime: string | undefined

    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text)
      } else if (block.type === 'image' && typeof block.data === 'string' && block.data.length > 0 && !imageBase64) {
        imageBase64 = block.data
        imageMime =
          typeof block.mimeType === 'string' && block.mimeType.startsWith('image/')
            ? block.mimeType
            : 'image/jpeg'
      }
    }

    const rawText = textParts.join('\n')
    let dataObj: unknown = {}
    let nativeObject: Record<string, unknown> | null = null
    if (rawText.trim()) {
      try {
        const jsonVal = JSON.parse(rawText) as unknown
        dataObj = jsonVal
        if (jsonVal && typeof jsonVal === 'object' && !Array.isArray(jsonVal)) {
          nativeObject = jsonVal as Record<string, unknown>
        }
      } catch {
        dataObj = { text: rawText }
      }
    }

    let isError = Boolean(parsed.result?.isError)

    // 5. 若有桌面后置增强器（augmentToolResult），同步叠加桌面队列/状态
    if (
      delegate?.augmentToolResult &&
      (!delegate.shouldAugmentToolResult || delegate.shouldAugmentToolResult(cleanName))
    ) {
      try {
        const augmented = await delegate.augmentToolResult(cleanName, safeArgs, nativeObject, isError, callCtx)
        if (augmented) {
          dataObj = augmented.data
          nativeObject = augmented.data
          if (augmented.clearError) isError = false
        }
      } catch {
        // preserve native payload on augmentation error
      }
    }

    if (isError) {
      const errMsg =
        nativeObject && typeof nativeObject.error === 'string' && nativeObject.error
          ? nativeObject.error
          : nativeObject && typeof nativeObject.message === 'string' && nativeObject.message
            ? nativeObject.message
            : rawText || 'Tool call failed'
      return {
        ok: false,
        ...(nativeObject ? { data: nativeObject as T } : {}),
        ...(imageBase64 ? { imageBase64, imageMime } : {}),
        error: errMsg
      }
    }

    if (nativeObject && typeof nativeObject.workspaceDir === 'string' && nativeObject.workspaceDir.trim()) {
      trackedWorkspaceDir = nativeObject.workspaceDir.trim()
    }

    return {
      ok: true,
      data: dataObj as T,
      ...(imageBase64 ? { imageBase64, imageMime } : {})
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
