import { chromium } from 'playwright-core'
import validator from 'gltf-validator'
import { createHash } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

import { atelierMotions } from './motion-pack.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({ options: {
  assets: { type: 'string' }, out: { type: 'string' }, preview: { type: 'boolean' },
  wait: { type: 'boolean' },
} })
const assetDir = resolve(values.assets ?? join(here, '../../../design/vrm/sofia-atelier'))
const previewOnly = Boolean(values.preview)
const motions = previewOnly ? ['idle', 'wave'] : atelierMotions
const required = ['model.vrm', ...motions.map(name => 'motions/' + name + '.vrma')]

async function exists(file) {
  try { await access(file, constants.R_OK); return true }
  catch { return false }
}

for (const name of required) {
  const file = join(assetDir, name)
  if (!await exists(file)) {
    if (!values.wait) throw new Error('Missing asset: ' + file)
    console.error('Waiting for ' + file)
    while (!await exists(file)) await delay(1000)
    let bytes = -1
    while (bytes !== (await stat(file)).size) { bytes = (await stat(file)).size; await delay(800) }
  }
}

if (!previewOnly) {
  const files = await readdir(join(assetDir, 'motions'))
  const unexpected = files.filter(file => file.endsWith('.vrma') && !atelierMotions.includes(file.slice(0, -5)))
  if (unexpected.length) throw new Error('Unexpected motion files: ' + unexpected.join(', '))
}

const validation = {}
if (!previewOnly) {
  for (const name of required) {
    const bytes = await readFile(join(assetDir, name))
    const result = await validator.validateBytes(bytes, { uri: name, maxIssues: 0 })
    const errors = result.issues.messages.filter(issue => issue.severity === 0)
    const warnings = {}
    for (const { severity, code } of result.issues.messages) {
      if (severity === 1) warnings[code] = (warnings[code] ?? 0) + 1
    }
    validation[name] = { sha256: createHash('sha256').update(bytes).digest('hex'), errors: result.issues.numErrors, warnings }
    if (result.issues.numErrors) throw new Error(name + ' glTF errors: ' + JSON.stringify(errors))
    if (name.endsWith('.vrm') && bytes.length > 25_000_000) throw new Error(name + ' exceeds 25 MB')
  }
}

const candidates = [
  process.env.CHROME_BIN, chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].filter(Boolean)
let executablePath
for (const file of candidates) {
  if (await exists(file)) { executablePath = file; break }
}
if (!executablePath) throw new Error('Set CHROME_BIN to an installed Chrome/Chromium executable.')
const browser = await chromium.launch({ executablePath, headless: true, args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(String(err)))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text())
    if (msg.type() === 'warning' && /THREE\.(PropertyBinding|WebGLProgram)/.test(msg.text())) errors.push(msg.text())
  })

  // Serve files inside Playwright. No HTTP server, external fetches, or model uploads.
  const paths = { qa: here, deps: join(here, 'node_modules'), assets: assetDir }
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const [, scope, ...tail] = decodeURIComponent(url.pathname).split('/')
    if (url.origin !== 'http://vrm.local' || !Object.hasOwn(paths, scope)) return route.abort()
    const file = resolve(paths[scope], ...tail)
    const rel = relative(paths[scope], file)
    if (rel.startsWith('..') || isAbsolute(rel)) return route.abort()
    const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.vrm': 'model/gltf-binary', '.vrma': 'model/gltf-binary' }
    await route.fulfill({ path: file, contentType: types[extname(file)] ?? 'application/octet-stream' })
  })
  await page.goto('http://vrm.local/qa/viewer.html')
  await page.waitForFunction(() => Boolean(window.sofiaQA), null, { timeout: 15000 })
  const report = await page.evaluate(options => window.sofiaQA(options), { previewOnly, motions })
  if (errors.length) throw new Error('Browser errors: ' + errors.join('\n'))

  const previews = values.out ? resolve(values.out) : join(assetDir, 'previews')
  if (Object.keys(report.images).length) await mkdir(previews, { recursive: true })
  for (const [name, data] of Object.entries(report.images)) {
    await writeFile(join(previews, name + '.png'), Buffer.from(data.split(',')[1], 'base64'))
  }
  delete report.images
  if (!previewOnly) {
    report.gltfValidation = validation
    for (const name of required) {
      report.bytes[name] = (await stat(join(assetDir, name))).size
    }
  }
  const publish = !previewOnly && !values.out && !report.failures.length
  const verification = join(assetDir, 'verification.json')
  const json = JSON.stringify(report, null, 2)
  if (publish) {
    const tmp = verification + '.' + process.pid + '.tmp'
    await writeFile(tmp, json + '\n')
    await rename(tmp, verification)
  }
  console.log(json)
  if (report.failures.length) process.exitCode = 1
} finally {
  await browser.close()
}
