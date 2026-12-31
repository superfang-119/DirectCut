import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const version = process.version
const cacheDir = process.env.DIRECTCUT_NODE_HEADERS_DIR ||
  join(homedir(), '.cmake-js', `node-${process.arch}`, version)
const headerPath = join(cacheDir, 'include', 'node', 'node.h')
const libPath = process.platform === 'win32'
  ? join(cacheDir, `win-${process.arch}`, 'node.lib')
  : ''

function ready() {
  return existsSync(headerPath) && (!libPath || existsSync(libPath))
}

function run(command, args, input) {
  execFileSync(command, args, {
    input,
    stdio: input ? ['pipe', 'inherit', 'inherit'] : 'inherit'
  })
}

function download(url, destination) {
  run('curl', ['-fLsS', '--retry', '3', '--retry-delay', '2', '-o', destination, url])
}

function verifyChecksum(sumsPath, fileName, filePath) {
  const line = readFileSync(sumsPath, 'utf8')
    .split(/\r?\n/)
    .find((entry) => entry.trimEnd().endsWith(` ${fileName}`))
  const expected = line?.split(/\s+/)[0] || ''
  const actual = createHash('sha256').update(readFileSync(filePath)).digest('hex')
  if (!expected || actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${fileName}`)
  }
}

if (ready()) {
  console.log(`NODE_HEADERS_READY=${cacheDir}`)
} else {
  const workDir = mkdtempSync(join(tmpdir(), 'directcut-node-headers-'))
  try {
    const baseUrl = `https://nodejs.org/dist/${version}`
    const headersName = `node-${version}-headers.tar.gz`
    const sumsPath = join(workDir, 'SHASUMS256.txt')
    const headersPath = join(workDir, headersName)
    download(`${baseUrl}/SHASUMS256.txt`, sumsPath)
    download(`${baseUrl}/${headersName}`, headersPath)
    verifyChecksum(sumsPath, headersName, headersPath)

    mkdirSync(cacheDir, { recursive: true })
    run('tar', ['-xzf', '-', '-C', cacheDir.replaceAll('\\', '/'), '--strip-components=1'], readFileSync(headersPath))

    if (libPath) {
      const libName = `win-${process.arch}/node.lib`
      const downloadedLib = join(workDir, 'node.lib')
      download(`${baseUrl}/${libName}`, downloadedLib)
      verifyChecksum(sumsPath, libName, downloadedLib)
      mkdirSync(dirname(libPath), { recursive: true })
      copyFileSync(downloadedLib, libPath)
    }
    if (!ready()) throw new Error('Node.js native build files are incomplete')
    console.log(`NODE_HEADERS_READY=${cacheDir}`)
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error))
    process.exitCode = 1
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
