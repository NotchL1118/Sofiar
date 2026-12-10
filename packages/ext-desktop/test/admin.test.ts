import { once } from "node:events"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { request, type IncomingMessage } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { text as readText } from "node:stream/consumers"
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai"
import { createKernel, createModelRuntime, type ExtensionDef, type ExtensionInfo, type HostAPI, secretRefSchema, type SofiaConfig, type SofiaEvent } from "@sofia/core"
import type { PanelDef, RouteHandler } from "@sofia/panel"
import { afterEach, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { SUPPORTED_APIS } from "../../daemon/src/config.ts"
import desktop, { getCatalog, listSecrets, updateSecrets } from "../src/index.ts"
import { startDesktop } from "./server.ts"

const devOrigin = "http://localhost:5173"
let cleanup: (() => Promise<void>) | undefined
afterEach(async () => {
  vi.unstubAllEnvs()
  await cleanup?.()
  cleanup = undefined
})

async function boot({ diskTimeline = false, extensions = [], skipped = [] }: {
  diskTimeline?: boolean; extensions?: ExtensionDef[]; skipped?: ExtensionInfo[]
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "sofia-admin-"))
  const home = join(root, "home")
  mkdirSync(home)
  const faux = fauxProvider()
  const models = createModels()
  models.setProvider(faux.provider)
  let stored: SofiaConfig = { model: { provider: "faux", id: "faux-1" } }
  const calls: string[] = []
  const host: HostAPI = {
    extensions: () => [...kernel.extensionInfos(), ...skipped],
    contributions: (kind) => kernel.contributions(kind),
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
    extensions: [
      ...extensions.map(def => ({ def })),
      { def: desktop, config: { port: 0, allowedOrigins: [devOrigin, "null"] } },
    ],
  })
  const warnings: string[] = []
  kernel.events.subscribe(e => {
    if (e.type === "log" && e.ext === "desktop" && e.level === "warn") warnings.push(e.message)
  })
  cleanup = async () => {
    await kernel.stop()
    rmSync(root, { recursive: true, force: true })
  }
  const { port } = await startDesktop(kernel)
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
  return { home, kernel, faux, call, calls, base, port, warnings, get config() { return stored } }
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
    "@sofia/ext-desktop", "@sofia/ext-heartbeat", "@sofia/ext-trace", "@sofia/ext-usage", "@sofia/ext-web",
  ])
  for (const name of ["memory-md", "compaction"]) {
    const extension = body.officialExtensions.find((ext: { name: string }) => ext.name === name)
    expect(extension?.configSchema.properties.model).toMatchObject({ type: "object", xSofia: "model-ref" })
  }
  expect(body.officialExtensions[0]).toMatchObject({ name: "persona", configSchema: { properties: { file: { type: "string" } } } })
})

it("桌面宿主可以在 Daemon 未启动时读取配置目录和更新密钥状态", async () => {
  const home = mkdtempSync(join(tmpdir(), "sofia-offline-"))
  try {
    const { officialExtensions } = await getCatalog()
    expect(officialExtensions.map(ext => ext.name)).toContain("desktop")
    const config: SofiaConfig = {}
    const name = "OFFLINE_TEST_KEY"
    updateSecrets(home, { set: { [name]: "offline-fixture" } })
    const { keys } = await listSecrets(home, config)
    expect(keys.find(key => key.name === name)).toMatchObject({ name, inFile: true })
    updateSecrets(home, { remove: [name] })
    expect((await listSecrets(home, config)).keys.map(key => key.name)).not.toContain(name)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

it("从配置的扩展 schema 发现默认及自定义密钥名", async () => {
  const home = mkdtempSync(join(tmpdir(), "sofia-secret-refs-"))
  cleanup = async () => { rmSync(home, { recursive: true, force: true }) }
  const { officialExtensions } = await getCatalog()
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "")
  vi.stubEnv("DEEPSEEK_SEARCH_API_KEY", "env-fixture")
  vi.stubEnv("CUSTOM_BOT_KEY", "")
  updateSecrets(home, { set: { CUSTOM_BOT_KEY: "bot-fixture" } })
  const extensions: NonNullable<SofiaConfig["extensions"]> = [{ use: "@sofia/ext-telegram" }, { use: "@sofia/ext-web", enabled: false }]
  const state = await listSecrets(home, { extensions }, officialExtensions)
  expect(state.keys).toEqual([
    { name: "CUSTOM_BOT_KEY", inFile: true, inEnv: false },
    { name: "DEEPSEEK_SEARCH_API_KEY", inFile: false, inEnv: true },
    { name: "TELEGRAM_BOT_TOKEN", inFile: false, inEnv: false },
  ])
  extensions[0] = { use: "@sofia/ext-telegram", config: { tokenSecret: "CUSTOM_BOT_KEY" } }
  expect((await listSecrets(home, { extensions }, officialExtensions)).keys).toEqual(state.keys.slice(0, 2))
})

it("密钥接口分离供应商密钥与扩展命名密钥，保存、重命名与删除都只返回状态", async () => {
  const t = await boot({ skipped: [{
    name: "local", use: "./local.ts", status: "disabled",
    configSchema: { properties: { token: secretRefSchema("LOCAL_DEFAULT_KEY") } },
  }] })
  const file = join(t.home, "secrets.json")
  const url = "/api/secrets"
  const get = () => t.call("GET", url)
  const put = (body: unknown) => t.call("PUT", url, body)
  expect((await get()).body.keys).toEqual([])

  const config = { ...t.config, providers: { demo: { api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", models: [{ id: "m", contextWindow: 4096, maxTokens: 512 }] } }, extensions: [
    { use: "@sofia/ext-telegram", config: { tokenSecret: "BOT_TEST_KEY" } },
    { use: "./local.ts", enabled: false, config: { token: "LOCAL_TEST_KEY" } },
  ] }
  await t.call("PUT", "/api/config", config)
  vi.stubEnv("BOT_TEST_KEY", "env-fixture")
  vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-env-fixture")
  vi.stubEnv("LOCAL_TEST_KEY", "local-env-fixture")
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
    { name: "LOCAL_TEST_KEY", inFile: false, inEnv: true },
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

it("列出扩展、校验和保存配置，支持停止、压缩、开启新会话与重启", async () => {
  const t = await boot({ extensions: [{ name: "example", setup() {} }] })
  expect((await t.call("GET", "/api/extensions")).body.map((e: ExtensionInfo) => [e.name, e.status])).toEqual([["example", "loaded"], ["desktop", "loaded"]])
  expect((await t.call("GET", "/api/extensions")).body[1].configSchema.properties.port.type).toBe("number")
  expect((await t.call("GET", "/api/status")).body).toMatchObject({ run: null })

  expect((await t.call("GET", "/api/config")).body).toEqual({ model: { provider: "faux", id: "faux-1" } })
  expect(await t.call("PUT", "/api/config", { model: {} })).toEqual({ status: 400, body: { error: "model must have provider and id" } })
  const next = { model: { provider: "faux", id: "faux-1" }, kernel: { maxTurnsPerRun: 9 } }
  expect((await t.call("PUT", "/api/config", next)).status).toBe(200)
  expect(t.config).toEqual(next)

  expect((await t.call("POST", "/api/stop")).body).toEqual({ ok: true })
  expect((await t.call("POST", "/api/compact")).status).toBe(200)
  t.kernel.timeline.append({ type: "notice", data: { text: "旧会话" } })
  expect(await t.call("POST", "/api/session")).toEqual({ status: 200, body: { ok: true } })
  await t.kernel.whenIdle()
  expect(t.kernel.timeline.query({ types: ["session"] })).toMatchObject([{ data: { reason: "overview" } }])
  expect((await t.call("POST", "/api/restart")).status).toBe(200)
  await vi.waitFor(() => expect(t.calls).toEqual(["restart"]))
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

it.each([false, true])("Timeline 按图片序号返回二进制数据，拒绝无效图片与跨站请求（磁盘 %s）", async (diskTimeline) => {
  const t = await boot({ diskTimeline })
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff])
  const webp = Buffer.from("RIFF")
  const image = (mimeType: string, bytes: Buffer) => ({ type: "image", mimeType, data: bytes.toString("base64") })
  const append = (content: unknown[]) => t.kernel.timeline.append({ type: "signal", data: { content } })
  const entry = append([
    { type: "text", text: "第一张" }, image("image/png", png),
    { type: "text", text: "第二张" }, image("image/jpeg", jpeg),
  ])
  const mixed = append([image("text/html", png), image("image/webp", webp)])
  const path = (seq: number, index: number) => `/api/timeline/${seq}/images/${index}`

  for (const [seq, index, mimeType, bytes] of [
    [entry.seq, 0, "image/png", png], [entry.seq, 1, "image/jpeg", jpeg], [mixed.seq, 1, "image/webp", webp],
  ] as const) {
    const res = await fetch(t.base + path(seq, index))
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe(mimeType)
    expect(res.headers.get("content-length")).toBe(String(bytes.length))
    expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable")
    expect(res.headers.get("vary")).toBe("Origin")
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes)
  }

  for (const missing of [path(mixed.seq, 0), path(mixed.seq + 1, 0), path(entry.seq, 2), path(0, 0)]) {
    expect((await t.call("GET", missing)).status).toBe(404)
  }
  const first = path(entry.seq, 0)
  expect((await t.call("POST", first)).status).toBe(405)
  expect((await t.call("GET", first, undefined, { "sec-fetch-site": "cross-site" })).status).toBe(403)
  expect((await t.call("GET", first, undefined, { origin: "https://example.org" })).status).toBe(403)
  for (const origin of ["file://", devOrigin]) {
    const res = await fetch(t.base + first, { headers: { origin, "sec-fetch-site": "cross-site" } })
    expect(res.status).toBe(200)
    expect(res.headers.get("access-control-allow-origin")).toBe(origin)
    expect(Buffer.from(await res.arrayBuffer())).toEqual(png)
  }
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

it("同一端口接收聊天、推送脱敏事件并提供 Timeline，停机关闭两条连接", async () => {
  const t = await boot()
  const wsBase = `ws://127.0.0.1:${t.port}`
  const chat = new WebSocket(wsBase + "/", { origin: "file://" })
  const stream = new WebSocket(wsBase + "/api/events", { origin: devOrigin })
  const events: SofiaEvent[] = []
  stream.on("message", data => events.push(JSON.parse(data.toString())))
  await Promise.all([once(chat, "open"), once(stream, "open")])

  t.faux.setResponses([fauxAssistantMessage("[[NO_REPLY]]")])
  const echoed = once(chat, "message")
  chat.send(JSON.stringify({ type: "say", text: "看图", images: [{ data: "QUJDREVGRw==", mimeType: "image/png" }] }))
  const [frame] = await echoed
  expect(JSON.parse(frame.toString())).toMatchObject({ type: "user_message", item: { text: "看图" } })
  await vi.waitFor(() => expect(events.some(event => event.type === "run_end")).toBe(true))

  const types = events.map(e => e.type)
  for (const type of ["signal_received", "run_start", "message_end", "run_end"]) expect(types).toContain(type)
  expect(types).not.toContain("message_update")
  expect(JSON.stringify(events)).not.toContain("QUJDREVGRw==")
  const omittedImage = { type: "image", mimeType: "image/png", data: "", omitted: 12 }
  expect(events.find(e => e.type === "signal_received")?.signal.content[1]).toEqual(omittedImage)

  const timeline = (await t.call("GET", "/api/timeline?types=signal,assistant&limit=10")).body
  expect(timeline.map((e: { type: string }) => e.type)).toEqual(["signal", "assistant"])
  expect(timeline[0].data.content[1]).toEqual(omittedImage)

  await Promise.all([once(chat, "close"), once(stream, "close"), t.kernel.stop()])
  const afterStop = request(t.base + "/api/status", { agent: false }).end()
  await expect(once(afterStop, "response")).rejects.toMatchObject({ code: "ECONNREFUSED" })
})

it("HTTP 根目录与旧管理页路径返回 404", async () => {
  const t = await boot()
  for (const path of ["/", "/index.html", "/timeline", "/config", "/rooms/recent", "/package.json", "/missing.js", "/..%2findex.html"]) {
    expect((await t.call("GET", path)).status).toBe(404)
  }
  expect((await t.call("OPTIONS", "/timeline")).status).toBe(404)
})

it("同源、Electron 和开发服务器可访问 API 并预检 API 与 Panel", async () => {
  const launcherOrigin = "http://127.0.0.1:5174"
  vi.stubEnv("SOFIA_DESKTOP_DEV_ORIGIN", launcherOrigin)
  const t = await boot()
  for (const origin of [t.base, "file://", devOrigin, launcherOrigin]) {
    const response = await fetch(t.base + "/api/status", { headers: { origin } })
    expect(response.status).toBe(200)
    expect(response.headers.get("access-control-allow-origin")).toBe(origin)
    expect(response.headers.get("vary")).toBe("Origin")
    for (const path of ["/api/config", "/panels/demo/index.js"]) {
      const preflight = await fetch(t.base + path, {
        method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get("access-control-allow-origin")).toBe(origin)
      expect(preflight.headers.get("vary")).toBe("Origin")
      expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, HEAD, POST, PUT, DELETE, OPTIONS")
      expect(preflight.headers.get("access-control-allow-headers")).toBe("Content-Type")
    }
  }
  const host = `localhost:${t.port}`
  expect((await t.call("GET", "/api/status", undefined, { host, origin: `http://${host}` })).status).toBe(200)
})

it("HTTP 与两条 WebSocket 均拒绝不受信的 Host 和 Origin，其他路径无法升级", async () => {
  const t = await boot()
  const wsBase = `ws://127.0.0.1:${t.port}`
  const rejected: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: "null" }, { host: "example.org", origin: "file://" }]
  for (const headers of rejected) {
    expect((await t.call("POST", "/api/stop", undefined, headers)).status).toBe(403)
    expect((await t.call("OPTIONS", "/panels/demo/index.js", undefined, headers)).status).toBe(403)
    for (const path of ["/", "/api/events"]) {
      const ws = new WebSocket(wsBase + path, { headers })
      await expect(once(ws, "open")).rejects.toMatchObject({ code: "ECONNRESET" })
    }
  }
  const ws = new WebSocket(wsBase + "/api/status", { origin: t.base })
  await expect(once(ws, "open")).rejects.toMatchObject({ code: "ECONNRESET" })
})

it("Panel 路由按方法和路径分发，保留重复查询参数，仅解析非 GET 请求体", async () => {
  const echo: RouteHandler = ({ method, path, query, body }) => ({ method, path, tags: query.getAll("tag"), body })
  const t = await boot({ extensions: [{
    name: "tools",
    setup(s) {
      s.contribute("panel", { routes: {
        "GET /echo": echo,
        "POST /echo": echo,
        "PUT /empty": () => undefined,
        "DELETE /conflict": async () => { throw Object.assign(new Error("conflict"), { status: 409 }) },
        "GET /failed": () => { throw new Error("failed") },
      } })
    },
  }] })
  const route = "/api/ext/tools/echo?tag=a&tag=b"
  const data = { type: "image", mimeType: "image/png", data: "YWJj" }
  expect(await t.call("POST", route, data)).toEqual({
    status: 200, body: { method: "POST", path: "/echo", tags: ["a", "b"], body: { ...data, data: "", omitted: 4 } },
  })
  expect(await t.call("GET", route, 42, { "content-length": "2" })).toEqual({
    status: 200, body: { method: "GET", path: "/echo", tags: ["a", "b"] },
  })
  expect(await t.call("POST", route)).toEqual({ status: 200, body: { method: "POST", path: "/echo", tags: ["a", "b"] } })
  expect(await t.call("PUT", "/api/ext/tools/empty")).toEqual({ status: 200, body: null })
  expect(await t.call("DELETE", "/api/ext/tools/conflict")).toEqual({ status: 409, body: { error: "conflict" } })
  expect(await t.call("GET", "/api/ext/tools/failed")).toEqual({ status: 500, body: { error: "failed" } })
  for (const [method, path] of [["PUT", route], ["GET", "/api/ext/tools/echo/"], ["GET", "/api/ext/unknown/echo"]] as const) {
    expect((await t.call(method, path)).status).toBe(404)
  }
  expect((await t.call("POST", route, {}, { origin: "https://example.org" })).status).toBe(403)
  expect((await t.call("GET", "/api/panels")).body).toEqual([])
})

it("Panel 列表按加载顺序返回已构建页面与可选样式，两者使用入口文件的 mtime", async () => {
  const modified = new Date("2025-01-15T12:00:00Z")
  const page = (name: string, css: boolean): ExtensionDef => ({
    name,
    setup(s) {
      const entry = join(s.dataDir, "view.js")
      writeFileSync(entry, "export default {}")
      utimesSync(entry, modified, modified)
      if (css) writeFileSync(join(s.dataDir, "index.css"), ".test {}")
      s.contribute("panel", { page: { title: name, entry, ...(css && { icon: "puzzle" }) } })
    },
  })
  const failed = page("failed", true)
  const t = await boot({
    extensions: [page("zulu", true), {
      name: failed.name,
      async setup(s) {
        await failed.setup(s)
        throw new Error("setup failed")
      },
    }, page("bravo", false)],
    skipped: [{ name: "disabled", status: "disabled" }],
  })
  const version = "?v=" + modified.getTime()
  const entry = "/panels/zulu/view.js" + version
  const css = "/panels/zulu/index.css" + version
  expect(await t.call("GET", "/api/panels")).toEqual({ status: 200, body: [
    { name: "zulu", title: "zulu", icon: "puzzle", entry, css },
    { name: "bravo", title: "bravo", entry: "/panels/bravo/view.js" + version },
  ] })
  expect(await t.call("GET", entry)).toEqual({ status: 200, body: "export default {}" })
  expect(await t.call("GET", css)).toEqual({ status: 200, body: ".test {}" })
  for (const method of ["GET", "HEAD"]) {
    const asset = await fetch(t.base + entry, { method, headers: { origin: "file://" } })
    expect(asset.status).toBe(200)
    expect(asset.headers.get("access-control-allow-origin")).toBe("file://")
    expect(asset.headers.get("content-type")).toBe("text/javascript; charset=utf-8")
    expect(await asset.text()).toBe(method === "HEAD" ? "" : "export default {}")
  }
  expect((await t.call("POST", entry)).status).toBe(405)
  expect((await t.call("GET", "/panels/zulu/progress-50%.html")).status).toBe(400)
  for (const [ext, mime] of [
    ["woff2", "font/woff2"], ["woff", "font/woff"], ["ttf", "font/ttf"],
    ["webp", "image/webp"], ["map", "application/json; charset=utf-8"],
  ]) {
    writeFileSync(join(t.home, "ext", "zulu", `asset.${ext}`), "asset")
    const res = await fetch(`${t.base}/panels/zulu/asset.${ext}`)
    expect(res.headers.get("content-type")).toBe(mime)
    expect(await res.text()).toBe("asset")
  }
  for (const path of ["zulu/unknown", "zulu/%2e%2e/bravo/view.js", "failed/view.js", "disabled/view.js"]) {
    expect((await t.call("GET", "/panels/" + path)).status).toBe(404)
  }
})

it("Panel 的入口目录是 home 或其祖先时只挂路由", async () => {
  const extensions = ["home", "parent"].map((name): ExtensionDef => ({
    name,
    setup(s) {
      const entry = join(name === "home" ? s.home : dirname(s.home), "index.js")
      writeFileSync(entry, "export default {}")
      s.contribute("panel", { page: { title: name, entry }, routes: { "GET /ok": () => true } })
    },
  }))
  const t = await boot({ extensions })
  expect((await t.call("GET", "/api/panels")).body).toEqual([])
  for (const { name } of extensions) {
    expect((await t.call("GET", "/panels/" + name + "/index.js")).status).toBe(404)
    expect(await t.call("GET", "/api/ext/" + name + "/ok")).toEqual({ status: 200, body: true })
  }
  expect(t.warnings).toHaveLength(2)
})

it("Panel 入口缺失只警告一次，路由仍可用", async () => {
  const t = await boot({ extensions: [{
    name: "missing",
    setup(s) {
      s.contribute("panel", { page: { entry: join(s.dataDir, "missing.js"), title: "Missing" }, routes: { "GET /ok": () => true } })
    },
  }] })
  for (let i = 0; i < 2; i++) expect((await t.call("GET", "/api/panels")).body).toEqual([])
  expect(await t.call("GET", "/api/ext/missing/ok")).toEqual({ status: 200, body: true })
  expect(t.warnings).toHaveLength(1)
})

it("Panel 在启动后首次构建、重建或移除时，刷新即可看到当前产物", async () => {
  const t = await boot({ extensions: [{
    name: "watch",
    setup(s) {
      s.contribute("panel", { page: { entry: join(s.dataDir, "dist", "index.js"), title: "Watch" } })
    },
  }] })
  const list = async () => (await t.call("GET", "/api/panels")).body
  const root = join(t.home, "ext", "watch", "dist")
  const entry = join(root, "index.js")
  const css = join(root, "index.css")
  const url = "/panels/watch/"
  expect(await list()).toEqual([])
  mkdirSync(root)
  const first = new Date("2025-01-01")
  writeFileSync(entry, "export default 1")
  utimesSync(entry, first, first)
  expect(await t.call("GET", url + "index.js")).toEqual({ status: 200, body: "export default 1" })
  expect(await list()).toEqual([{ name: "watch", title: "Watch", entry: url + "index.js?v=" + first.getTime() }])

  const next = new Date("2025-01-02")
  writeFileSync(entry, "export default 2")
  utimesSync(entry, next, next)
  writeFileSync(css, ".watch {}")
  expect(await list()).toEqual([{
    name: "watch", title: "Watch", entry: url + "index.js?v=" + next.getTime(), css: url + "index.css?v=" + next.getTime(),
  }])
  rmSync(css)
  expect(await list()).toEqual([{ name: "watch", title: "Watch", entry: url + "index.js?v=" + next.getTime() }])
  rmSync(entry)
  writeFileSync(css, ".remaining {}")
  expect((await t.call("GET", url + "index.css")).status).toBe(404)
  expect(await list()).toEqual([])
  expect(t.warnings).toHaveLength(1)
})

it("Panel 校验拒绝无效投递、路由键、相对入口及空标题，其他扩展仍正常", async () => {
  const invalid: unknown[] = [null, { routes: { "PATCH /bad": () => true } }, { page: { title: "Relative", entry: "index.js" } }]
  const extensions = invalid.map((value, i): ExtensionDef => ({
    name: "invalid-" + i, setup: s => s.contribute("panel", value as PanelDef),
  }))
  const t = await boot({ extensions: [...extensions, {
    name: "untitled",
    setup(s) {
      const entry = join(s.dataDir, "index.js")
      writeFileSync(entry, "export default {}")
      s.contribute("panel", { page: { title: "  ", entry } })
    },
  }, { name: "healthy", setup: s => s.contribute("panel", { routes: { "GET /ok": () => 1 } }) }] })
  expect((await t.call("GET", "/api/panels")).body).toEqual([])
  expect((await t.call("PATCH", "/api/ext/invalid-1/bad")).status).toBe(404)
  expect((await t.call("GET", "/panels/untitled/index.js")).status).toBe(404)
  expect(await t.call("GET", "/api/ext/healthy/ok")).toEqual({ status: 200, body: 1 })
  expect(t.warnings.length).toBeGreaterThanOrEqual(invalid.length + 1)
})
