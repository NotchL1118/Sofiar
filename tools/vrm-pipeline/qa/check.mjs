import { chromium } from 'playwright-core'
import validator from 'gltf-validator'
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({ options: {
  assets: { type: 'string' }, out: { type: 'string' }, preview: { type: 'boolean' },
  placeholder: { type: 'boolean' }, wait: { type: 'boolean' }, 'face-review': { type: 'string' },
  'head-review': { type: 'boolean' }, 'bare-head': { type: 'boolean' },
  'hair-motion-review': { type: 'boolean' },
  'sample-source': { type: 'string' }, 'outfit-source': { type: 'string' }, 'model-only': { type: 'boolean' },
} })
const assetDir = values.assets ? resolve(values.assets) : resolve(here, '../../../design/vrm/sofia')
const baselines = [values['face-review'], values['sample-source'], values['outfit-source']].filter(Boolean)
if (baselines.length > 1) throw new Error('Select one baseline.')
const baseline = baselines[0]
const baselineFile = baseline ? resolve(baseline) : null
const headReview = Boolean(values['head-review'] || values['bare-head'])
const hairMotionReview = Boolean(values['hair-motion-review'])
if ([headReview, hairMotionReview, Boolean(baselineFile)].filter(Boolean).length > 1) throw new Error('Select one review mode.')
const previewOnly = Boolean(values.preview || baselineFile || headReview || hairMotionReview)
const placeholderOnly = Boolean(values.placeholder)
const motions = ['idle', 'think', 'crossed_arms', 'drowsy', 'wave', 'stretch', 'sigh', 'flinch']

async function exists(file) {
  try { await access(file, constants.R_OK); return true }
  catch { return false }
}

const models = placeholderOnly ? ['placeholder.vrm'] : (previewOnly || values['model-only'] ? ['model.vrm'] : ['model.vrm', 'placeholder.vrm'])
const required = [...models, ...(previewOnly ? [] : motions.map(name => 'motions/' + name + '.vrma'))]
if (baselineFile && !await exists(baselineFile)) throw new Error('Missing baseline model: ' + baselineFile)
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
    if (baselineFile && url.href === 'http://vrm.local/baseline/model.vrm') {
      return route.fulfill({ path: baselineFile, contentType: 'model/gltf-binary' })
    }
    if (url.origin !== 'http://vrm.local' || !Object.hasOwn(paths, scope)) return route.abort()
    const file = resolve(paths[scope], ...tail)
    const rel = relative(paths[scope], file)
    if (rel.startsWith('..') || isAbsolute(rel)) return route.abort()
    const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.vrm': 'model/gltf-binary', '.vrma': 'model/gltf-binary' }
    await route.fulfill({ path: file, contentType: types[extname(file)] ?? 'application/octet-stream' })
  })
  await page.goto('http://vrm.local/qa/viewer.html')
  await page.waitForFunction(() => Boolean(window.sofiaQA), null, { timeout: 15000 })
  const selectedMotions = []
  for (const name of (previewOnly ? ['idle', 'wave'] : motions)) {
    if (!previewOnly || await exists(join(assetDir, 'motions', name + '.vrma'))) selectedMotions.push(name)
  }
  let report
  if (values['outfit-source']) report = await page.evaluate(() => window.sofiaOutfitReview())
  else if (baselineFile) report = await page.evaluate(sample => window.sofiaFaceReview(sample), Boolean(values['sample-source']))
  else if (headReview) report = await page.evaluate(args => window.sofiaHeadReview(args.file, args.bare), { file: models[0], bare: Boolean(values['bare-head']) })
  else if (hairMotionReview) report = await page.evaluate(file => window.sofiaHairMotionReview(file), models[0])
  else report = await page.evaluate(options => window.sofiaQA(options), { models, previewOnly, motions: selectedMotions })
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
  console.log(JSON.stringify(report, null, 2))
  if (report.failures.length) process.exitCode = 1
} finally {
  await browser.close()
}
