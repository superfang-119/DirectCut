// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildProductionContentSecurityPolicy, isAllowedMainWindowNavigation } from '../navigationPolicy.ts'

const appFileUrl = 'file:///C:/DirectCut/resources/app/out/renderer/index.html'

describe('Main-window navigation policy', () => {
  it('allows only the packaged application document and its hash routes', () => {
    assert.equal(isAllowedMainWindowNavigation(appFileUrl, { appFileUrl }), true)
    assert.equal(isAllowedMainWindowNavigation(`${appFileUrl}#image`, { appFileUrl }), true)
    assert.equal(isAllowedMainWindowNavigation('file:///C:/Users/Public/Downloads/payload.html', { appFileUrl }), false)
    assert.equal(isAllowedMainWindowNavigation('file://server/share/payload.html', { appFileUrl }), false)
    assert.equal(isAllowedMainWindowNavigation('https://example.com/payload', { appFileUrl }), false)
  })

  it('uses the parsed development origin instead of a string prefix', () => {
    const options = { appFileUrl, devUrl: 'http://127.0.0.1:5173' }
    assert.equal(isAllowedMainWindowNavigation('http://127.0.0.1:5173/image', options), true)
    assert.equal(isAllowedMainWindowNavigation('http://127.0.0.1:5173@evil.example/', options), false)
    assert.equal(isAllowedMainWindowNavigation('http://localhost:5173/', options), false)
  })

  it('permits showcase images only from the expected download hosts', () => {
    const csp = buildProductionContentSecurityPolicy()
    const imgSrc = csp.split(';').find((rule) => rule.trim().startsWith('img-src')) || ''
    assert.ok(imgSrc.includes('https://huggingface.co'))
    assert.ok(imgSrc.includes('https://*.hf.co'))
    assert.ok(csp.includes("object-src 'none'"))
  })
})
