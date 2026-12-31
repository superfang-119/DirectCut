// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { assertUpdateDownloadAllowed } from '../updatePolicy.ts'

const sha512 = Buffer.alloc(64, 7).toString('base64')

describe('Updater download integrity policy', () => {
  it('rejects executable downloads without SHA-512 metadata', () => {
    assert.throws(() => assertUpdateDownloadAllowed('https://github.com/example/setup.exe', undefined), /SHA-512/)
  })

  it('rejects insecure URLs and malformed hashes', () => {
    assert.throws(() => assertUpdateDownloadAllowed('http://github.com/example/setup.exe', sha512), /HTTPS/)
    assert.throws(() => assertUpdateDownloadAllowed('https://github.com/example/setup.exe', 'not-a-hash'), /SHA-512/)
  })

  it('accepts an HTTPS download with a valid SHA-512 digest', () => {
    assert.doesNotThrow(() => assertUpdateDownloadAllowed('https://github.com/example/setup.exe', sha512))
  })
})
