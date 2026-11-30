import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { request, type IncomingMessage } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { text as readText } from "node:stream/consumers"
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai"
import { createKernel, createModelRuntime, type HostAPI, type SofiaConfig } from "@sofia/core"
import usage from "@sofia/ext-usage"
import { afterEach, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { SUPPORTED_APIS } from "../../daemon/src/config.ts"
import trace from "../../ext-trace/src/index.ts"
import admin from "../src/index.ts"

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms))
let port = 48500 + Math.floor(Math.random() * 400)
let cleanup: (() => Promise<void>) | undefined
afterEach(async () => {
  vi.unstubAllEnvs()
  await cleanup?.()
  cleanup = undefined
})

async function boot({ diskTimeline = false, usageEnabled = false }: { diskTimeline?: boolean; usageEnabled?: boolean } = {}) {
  port++
  const home = mkdtempSync(join(tmpdir(), "sofia-admin-"))
  const staticDir = mkdtempSync(join(tmpdir(), "sofia-admin-static-"))
  writeFileSync(join(staticDir, "index.html"), "<h1>admin</h1>")
  const faux = fauxProvider()
  const models = createModels()
  models.setProvider(faux.provider)
  let stored: SofiaConfig = { model: { provider: "faux", id: "faux-1" } }
  const calls: string[] = []
  const host: HostAPI = {
    extensions: () => kernel.extensionInfos(),
    readConfig: () => stored,
    writeConfig: (c) => {
      if (!c.model?.provider || !c.model?.id) throw new Error("model must have provider and id")
      stored = c
    },
    restart: () => void calls.push("restart"),
  }
  const kernel = createKernel({
    home,
    dbPath: diskTimeline ? join(home, "timeline.db") : ":memory:",
    models: createModelRuntime(models, { model: faux.getModel() }),
    host,
    extensions: [{ def: trace }, ...(usageEnabled ? [{ def: usage }] : []), { def: admin, config: { port, staticDir } }],
  })
  await kernel.start()
  cleanup = async () => {
    await kernel.stop()
    rmSync(home, { recursive: true, force: true })
    rmSync(staticDir, { recursive: true, force: true })
  }
  const base = `http://127.0.0.1:${port}`
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    // fetch 会在发出请求前消去 ..，这里把原始路径交给服务端。
    const res = await new Promise<IncomingMessage>((done, reject) => {
      request({ method, hostname: "127.0.0.1", port, path, headers: { "content-type": "application/json", ...headers } }, done)
        .on("error", reject).end(body === undefined ? undefined : JSON.stringify(body))
    })
    const text = await readText(res)
    return { status: res.statusCode, body: res.headers["content-type"]?.includes("json") ? JSON.parse(text) : text }
  }
  return { home, staticDir, kernel, faux, call, calls, base, get config() { return stored } }
}

it("配置目录包含内置模型、daemon 支持的 API 和未启用的官方扩展表单", async () => {
  const t = await boot()
  const { status, body } = await t.call("GET", "/api/catalog")
  expect(status).toBe(200)
  expect(body.supportedApis).toEqual(SUPPORTED_APIS)
  const openai = body.builtinProviders.find((p: { id: string }) => p.id === "openai")
  expect(openai.name).toBe("OpenAI")
  expect(openai.models[0]).toEqual({
    id: expect.any(String), name: expect.any(String), contextWindow: expect.any(Number),
    maxTokens: expect.any(Number), reasoning: expect.any(Boolean),
  })
  expect(body.officialExtensions.map((ext: { use: string }) => ext.use)).toEqual([
    "@sofia/ext-persona", "@sofia/ext-memory-md", "@sofia/ext-compaction", "@sofia/ext-telegram",
    "@sofia/ext-desktop", "@sofia/ext-heartbeat", "@sofia/ext-trace", "@sofia/ext-usage", "@sofia/ext-admin",
  ])
  for (const name of ["memory-md", "compaction"]) {
    const extension = body.officialExtensions.find((ext: { name: string }) => ext.name === name)
    expect(extension?.configSchema.properties.model).toMatchObject({ type: "object", xSofia: "model-ref" })
  }
  expect(body.officialExtensions[0]).toMatchObject({ name: "persona", configSchema: { properties: { file: { type: "string" } } } })
})

it("密钥接口分离供应商密钥与扩展命名密钥，保存、重命名与删除都只返回状态", async () => {
  const t = await boot()
  const file = join(t.home, "secrets.json")
  const url = "/api/secrets"
  const get = () => t.call("GET", url)
  const put = (body: unknown) => t.call("PUT", url, body)
  expect((await get()).body.keys).toEqual([{ name: "TELEGRAM_BOT_TOKEN", inFile: false, inEnv: false }])

  const config = { ...t.config, providers: { demo: { api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", models: [{ id: "m", contextWindow: 4096, maxTokens: 512 }] } }, extensions: [{ use: "@sofia/ext-telegram", config: { tokenSecret: "BOT_TEST_KEY" } }] }
  await t.call("PUT", "/api/config", config)
  vi.stubEnv("BOT_TEST_KEY", "env-fixture")
  vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-env-fixture")
  const providers = { anthropic: "ant-fixture", demo: "demo-fixture" }
  const set = { EXTRA_TEST_KEY: "extra-fixture" }
  writeFileSync(`${file}.tmp`, "interrupted", { mode: 0o644 })
  expect(await put({ providers, set })).toEqual({ status: 200, body: { ok: true } })
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ providers, secrets: set })
  expect(statSync(file).mode & 0o777).toBe(0o600)

  const state = await get()
  expect(state.status).toBe(200)
  expect(state.body.keys).toEqual([
    { name: "BOT_TEST_KEY", inFile: false, inEnv: true },
    { name: "EXTRA_TEST_KEY", inFile: true, inEnv: false },
  ])
  expect(state.body.providers).toMatchObject({
    anthropic: { inFile: true },
    deepseek: { inFile: false, env: "DEEPSEEK_API_KEY" },
    demo: { inFile: true },
  })
  expect(JSON.stringify(state)).not.toContain("fixture")

  for (const body of [
    null, [], { set: [] }, { providers: [] }, { remove: "EXTRA_TEST_KEY" },
    { renameProvider: { from: "demo", to: " " } },
    { set: { " ": "bad-fixture" } }, { providers: { " ": "bad-fixture" } },
    { set: { EXTRA_TEST_KEY: 7 } }, { providers: { demo: 7 } },
  ]) {
    const result = await put(body)
    expect(result.status).toBe(400)
    expect(JSON.stringify(result)).not.toContain("fixture")
  }
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ providers, secrets: set })
  expect(await put({ renameProvider: { from: "demo", to: "renamed" }, providers: { anthropic: "updated-fixture" } })).toEqual({ status: 200, body: { ok: true } })
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ providers: { anthropic: "updated-fixture", renamed: "demo-fixture" }, secrets: set })
  expect(await put({ providers: { anthropic: "", renamed: "" }, remove: ["EXTRA_TEST_KEY", 3] })).toEqual({ status: 200, body: { ok: true } })
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({})
})

it("密钥文件损坏或请求 JSON 无效时隐藏原文", async () => {
  const t = await boot()
  const invalid = "private-test-fixture"
  const path = join(t.home, "secrets.json")
  writeFileSync(path, invalid)
  expect(await t.call("GET", "/api/secrets")).toEqual({ status: 500, body: { error: "secrets.json: invalid JSON" } })
  expect(await t.call("PUT", "/api/secrets", { set: { KEY: "value" } })).toEqual({ status: 500, body: { error: "secrets.json: invalid JSON" } })
  expect(readFileSync(path, "utf8")).toBe(invalid)
  const badBody = await fetch(t.base + "/api/secrets", { method: "PUT", body: invalid })
  expect(badBody.status).toBe(400)
  expect(await badBody.json()).toEqual({ error: "invalid JSON body" })
})

it("人设文件可创建和更新，按当前配置选择路径", async () => {
  const t = await boot()
  const url = "/api/persona"
  expect(await t.call("GET", url)).toEqual({ status: 200, body: { file: "persona.md", exists: false, content: "" } })
  expect((await t.call("PUT", url, { content: 3 })).status).toBe(400)
  const file = "personas/test.md"
  await t.call("PUT", "/api/config", { ...t.config, extensions: [{ use: "./ext-persona/src/index.ts", config: { file } }] })
  for (const content of ["第一版\n", "第二版\n", ""]) {
    expect(await t.call("PUT", url, { content })).toEqual({ status: 200, body: { ok: true, file } })
    expect(await t.call("GET", url)).toEqual({ status: 200, body: { exists: true, file, content } })
    expect(readFileSync(join(t.home, file), "utf8")).toBe(content)
  }
})

it("人设文件不能越出数据目录或指向密钥文件", async () => {
  const t = await boot()
  symlinkSync(t.staticDir, join(t.home, "linked"))
  writeFileSync(join(t.home, "secrets.json"), '{"secrets":{"KEY":"private-fixture"}}')
  symlinkSync("secrets.json", join(t.home, "alias.md"))
  for (const file of ["../evil.md", "linked/new.md", "secrets.json", "alias.md"]) {
    await t.call("PUT", "/api/config", { ...t.config, extensions: [{ use: "@sofia/ext-persona", config: { file } }] })
    const error = file === "../evil.md" || file.startsWith("linked/") ? "persona file must be inside SOFIA_HOME" : "persona file cannot be a secrets file"
    expect(await t.call("GET", "/api/persona")).toEqual({ status: 400, body: { error } })
    expect(await t.call("PUT", "/api/persona", { content: "test" })).toEqual({ status: 400, body: { error } })
  }
})

it("托管静态文件；读写配置（校验失败 400）；扩展列表；停止 / 压缩 / 重启", async () => {
  const t = await boot()
  expect((await t.call("GET", "/progress-50%.html")).status).toBe(400)
  expect(await t.call("GET", "/")).toEqual({ status: 200, body: "<h1>admin</h1>" })
  expect((await t.call("GET", "/../../etc/passwd")).status).toBe(404)
  expect((await t.call("GET", "/api/extensions")).body.map((e: any) => [e.name, e.status])).toEqual([["trace", "loaded"], ["admin", "loaded"]])
  expect((await t.call("GET", "/api/extensions")).body[1].configSchema.properties.port.type).toBe("number")
  expect((await t.call("GET", "/api/status")).body).toMatchObject({ run: null })

  expect((await t.call("GET", "/api/config")).body).toEqual({ model: { provider: "faux", id: "faux-1" } })
  expect(await t.call("PUT", "/api/config", { model: {} })).toEqual({ status: 400, body: { error: "model must have provider and id" } })
  const next = { model: { provider: "faux", id: "faux-1" }, kernel: { maxTurnsPerRun: 9 } }
  expect((await t.call("PUT", "/api/config", next)).status).toBe(200)
  expect(t.config).toEqual(next)

  expect((await t.call("POST", "/api/stop")).body).toEqual({ ok: true })
  expect((await t.call("POST", "/api/compact")).status).toBe(200)
  expect((await t.call("POST", "/api/restart")).status).toBe(200)
  await tick(100)
  expect(t.calls).toEqual(["restart"])
  expect((await t.call("GET", "/api/nope")).status).toBe(404)
})

it.each([false, true])("Timeline 向前翻页，保留筛选、顺序与图片脱敏（磁盘 %s）", async (diskTimeline) => {
  const t = await boot({ diskTimeline })
  const append = (at: number, room = "a", runId = "r", type = "notice", data: unknown = { text: "消息" }) =>
    t.kernel.timeline.append({ at, room, runId, type, data })
  append(90)
  const first = append(100)
  append(101, "b")
  append(102, "a", "other")
  const otherType = append(103, "a", "r", "user")
  const image = append(110, "a", "r", "assistant", { type: "image", data: "QUJD", mimeType: "image/png" })
  const tooLate = append(111)
  const cursor = append(109)
  const filters = "room=a&runId=r&types=notice,assistant&since=100&until=110"
  expect(await t.call("GET", `/api/timeline?${filters}&beforeSeq=${cursor.seq}&limit=2`)).toEqual({
    status: 200, body: [first, { ...image, data: { type: "image", data: "", omitted: 4, mimeType: "image/png" } }],
  })
  const page = (beforeSeq: number) => t.call("GET", `/api/timeline?limit=2&beforeSeq=${beforeSeq}`)
  expect((await page(cursor.seq)).body.map((e: { seq: number }) => e.seq)).toEqual([image.seq, tooLate.seq])
  expect((await page(image.seq)).body[1]).toEqual(otherType)
  expect((await page(0)).body).toEqual([])
  const notice = t.kernel.timeline.append({ type: "notice", data: { text: "没有 Room 和 Run" } })
  expect((await t.call("GET", `/api/timeline?beforeSeq=${notice.seq + 1}&limit=1`)).body).toEqual([notice])
})

it.each([false, true])("Timeline 元数据列出 Room 和活动 Run，磁盘保留历史 Run（磁盘 %s）", async (diskTimeline) => {
  const t = await boot({ diskTimeline })
  const timeline = t.kernel.timeline
  const room = { channel: "test", kind: "direct" as const, id: "b", label: "B" }
  timeline.startRun({ id: "past", startedAt: 1 })
  timeline.endRun("past", "ok", 2)
  timeline.append({ type: "notice", room: "a", data: { text: "历史" } })
  const responding = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  t.faux.setResponses([async () => {
    responding.resolve()
    await finish.promise
    return fauxAssistantMessage("[[NO_REPLY]]")
  }])
  t.kernel.signal({ source: { kind: "internal", from: "test", room }, priority: "high", content: [{ type: "text", text: "你好" }] })
  await responding.promise
  const id = t.kernel.currentRun()!.id
  const pastRuns = diskTimeline ? { past: { id: "past", startedAt: 1, endedAt: 2, status: "ok" } } : {}
  try {
    expect(await t.call("GET", "/api/timeline/meta")).toEqual({
      status: 200, body: { rooms: ["a", "b"], runs: { ...pastRuns, [id]: timeline.getRun(id) } },
    })
  } finally {
    finish.resolve()
    await t.kernel.whenIdle()
  }
  expect((await t.call("GET", "/api/timeline/meta")).body.runs).toEqual(diskTimeline ? { ...pastRuns, [id]: timeline.getRun(id) } : {})
})

it("事件流 WebSocket、Timeline 浏览（不带图片数据）、Trace 查询", async () => {
  const t = await boot()
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/events`)
  const events: any[] = []
  ws.on("message", (d) => events.push(JSON.parse(d.toString())))
  await new Promise((r) => ws.once("open", r))

  t.faux.setResponses([fauxAssistantMessage("[[NO_REPLY]]")])
  t.kernel.signal({ source: { kind: "internal", from: "test" }, priority: "low", content: [{ type: "text", text: "看图" }, { type: "image", data: "QUJDREVGRw==", mimeType: "image/png" }] })
  await tick()
  await t.kernel.whenIdle()
  await tick()
  ws.close()

  const types = events.map((e) => e.type)
  for (const type of ["signal_received", "run_start", "message_end", "run_end"]) expect(types).toContain(type)
  expect(types).not.toContain("message_update")
  expect(JSON.stringify(events)).not.toContain("QUJDREVGRw==")

  const timeline = (await t.call("GET", "/api/timeline?types=signal,assistant&limit=10")).body
  expect(timeline.map((e: any) => e.type)).toEqual(["signal", "assistant"])
  expect(timeline[0].data.content[1]).toEqual({ type: "image", mimeType: "image/png", data: "", omitted: 12 })

  const runs = (await t.call("GET", "/api/trace?kinds=run_start,run_end")).body
  expect(runs.map((r: any) => r.kind)).toEqual(["run_start", "run_end"])
  expect((await t.call("GET", `/api/trace?runId=${runs[0].run_id}&limit=5`)).body).toHaveLength(5)
  expect((await t.call("GET", "/api/trace?since=99999999999999")).body).toEqual([])
})

it("未启用用量统计时，接口返回空的近七日报表", async () => {
  const t = await boot()
  expect(await t.call("GET", "/api/usage")).toMatchObject({
    status: 200,
    body: { enabled: false, hasDb: false, range: "7d", summary: { requests: 0 }, series: [], byModel: [], bySource: [] },
  })
})

it("用量统计按起止时间筛选请求，并按浏览器本地日期聚合", async () => {
  const t = await boot({ usageEnabled: true })
  const midnight = Date.UTC(2026, 3, 11, 16) // UTC+8 的 4 月 12 日零点
  for (const at of [midnight - 1, midnight, midnight + 1]) {
    t.kernel.events.emit({ type: "llm_request", at, model: "test", tokens: 30, cost: 0.25 })
  }
  expect(await t.call("GET", `/api/usage?range=all&tzOffsetMin=-480&since=${midnight}&until=${midnight}`)).toMatchObject({
    status: 200,
    body: {
      enabled: true, hasDb: true, range: "all", summary: { requests: 1, totalTokens: 30, costUsd: 0.25 },
      series: [{ label: "04-12", requests: 1 }], byModel: [{ model: "test", requests: 1 }], bySource: [{ source: "main" }],
    },
  })
  expect((await t.call("GET", "/api/usage?range=unknown")).status).toBe(400)
})

it("前端路由回退至首页，静态资源使用对应的 MIME 类型", async () => {
  const t = await boot()
  mkdirSync(join(t.staticDir, "dist"))
  writeFileSync(join(t.staticDir, "dist", "index.html"), "nested")
  for (const path of ["/", "/timeline", "/config", "/rooms/recent", "/%E9%85%8D%E7%BD%AE"]) {
    expect(await t.call("GET", path)).toEqual({ status: 200, body: "<h1>admin</h1>" })
  }
  writeFileSync(join(t.staticDir, "package.json"), "{}")
  for (const path of ["/package.json", "/missing.js", "/missing%2Ejs", "/api/missing", "/foo/../config", "/..%2findex.html"]) {
    expect((await t.call("GET", path)).status).toBe(404)
  }
  for (const [ext, mime] of [
    ["woff2", "font/woff2"], ["woff", "font/woff"], ["ttf", "font/ttf"],
    ["webp", "image/webp"], ["map", "application/json; charset=utf-8"],
  ] as const) {
    writeFileSync(join(t.staticDir, `asset.${ext}`), "asset")
    const res = await fetch(`${t.base}/asset.${ext}`)
    expect(res.headers.get("content-type")).toBe(mime)
    expect(await res.text()).toBe("asset")
  }
})

it("拒绝跨站请求与非本机 Host", async () => {
  const t = await boot()
  expect((await t.call("POST", "/api/stop", undefined, { origin: "https://evil.example" })).status).toBe(403)
  expect((await t.call("GET", "/api/config", undefined, { origin: `http://127.0.0.1:${port}` })).status).toBe(200)
  const status = await new Promise<number>((resolve) => {
    request({ host: "127.0.0.1", port, path: "/api/config", headers: { host: "evil.example" } }, (res) => resolve(res.statusCode!)).end()
  })
  expect(status).toBe(403)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/events`, { origin: "https://evil.example" })
  await expect(new Promise((resolve, reject) => (ws.once("open", resolve), ws.once("error", reject)))).rejects.toThrow()
})
