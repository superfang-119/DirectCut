// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { randomUUID } from 'node:crypto'

export interface TrackedMcpClient {
  id: string
  name: string
  lastSeen: number
  calls: number
}

export interface SessionResolution {
  sessionId: string
  clientName: string
  recovered: boolean
}

/**
 * Seamless local MCP session resolution & auto-renewal (v3.1.0 DC-F37).
 * Allows long batch pipelines to survive server restarts or stale session headers
 * without manual re-initialize loops while preserving loopback-only security.
 */
export function resolveOrRecoverMcpSession(params: {
  method: string
  headerSessionId: string
  clientQuery: string
  draftToken: string
  initClientInfoName: string
  clients: Map<string, TrackedMcpClient>
  draftOwners: Map<string, string>
  normalizeClientName: (raw: string) => string
  pruneClientsIfNeeded: () => void
}): SessionResolution {
  const {
    method,
    headerSessionId,
    clientQuery,
    draftToken,
    initClientInfoName,
    clients,
    draftOwners,
    normalizeClientName,
    pruneClientsIfNeeded
  } = params

  let sessionId = headerSessionId.trim()
  let clientName = 'Agent'
  let recovered = false

  if (method === 'initialize') {
    sessionId = randomUUID().toUpperCase()
    clientName = clientQuery || normalizeClientName(initClientInfoName || 'Agent')
    clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
    pruneClientsIfNeeded()
  } else if (sessionId) {
    const existing = clients.get(sessionId)
    if (existing) {
      existing.lastSeen = Date.now()
      clientName = clientQuery || existing.name
      if (clientQuery && existing.name !== clientQuery) existing.name = clientQuery
    } else {
      // Transparently re-adopt stale or post-restart session id for loopback callers
      clientName = clientQuery || 'Agent'
      recovered = true
      if (!draftToken) {
        clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
        pruneClientsIfNeeded()
      }
    }
  } else {
    // Stateless loopback caller omitted Mcp-Session-Id: mint and return a fresh session token
    sessionId = randomUUID().toUpperCase()
    clientName = clientQuery || 'Agent'
    recovered = true
    if (!draftToken) {
      clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
      pruneClientsIfNeeded()
    }
  }

  if (draftToken && clientName === 'Agent') {
    const owner = draftOwners.get(draftToken)
    if (owner) clientName = owner
  }

  return { sessionId, clientName, recovered }
}
