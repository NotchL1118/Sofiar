import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai"
import { formatTime, type ExtensionDef, type HookMap, type Signal } from "@sofia/core"
import { afterEach, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { deferred, fakeChannel, room, say, setup, userText } from "../../core/test/harness.ts"
import type { AvatarCue } from "../src/cue.ts"
import type { DesktopChatItem } from "../src/history.ts"
import desktop, { ROOM, type DesktopConfig } from "../src/index.ts"
import { startDesktop } from "./server.ts"

type Frame =
  | { type: "history"; items: DesktopChatItem[]; hasMore: boolean; reset: boolean }
  | { type: "run_state"; status: "thinking" | "speaking" | "idle"; silenced?: boolean }
  | { type: "reply_delta"; text: string }
  | { type: "reply_end"; text: string; proactive?: boolean; at?: number }
  | { type: "user_message"; item: DesktopChatItem; clientId?: string }
  | { type: "error"; message: string }
  | { type: "cue"; cue: AvatarCue }
  | { type: "glance_request"; id: string }

let cleanup: (() => Promise<void>) | undefined
afterEach(async () => {
  await cleanup?.()
  vi.useRealTimers()
  vi.restoreAllMocks()
  cleanup = undefined
})

async function boot(onDisk = false, beforeDesktop: ExtensionDef[] = [], config: DesktopConfig = {}) {
  const home = mkdtempSync(join(tmpdir(), "sofia-desktop-"))
  const t = setup({
    home,
    dbPath: onDisk ? join(home, "timeline.db") : ":memory:",
    faux: { tokenSize: { min: 1, max: 1 } },
    extensions: [...beforeDesktop, { def: desktop, config: { port: 0, pacing: { enabled: false }, maxImageChars: 12, allowedOrigins: ["http://localhost:5173"], ...config } }],
  })
  const { kernel } = t
  cleanup = async () => {
    await kernel.stop()
    rmSync(home, { recursive: true, force: true })
  }
  const { server, port } = await startDesktop(kernel)

  const connect = async (origin?: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {})
    const received: Frame[] = []
    ws.on("message", (d) => received.push(JSON.parse(d.toString())))
    await once(ws, "open")
    // 同一连接的 pong 是屏障：之前的帧已由服务端处理，之前的广播也已抵达客户端。
    const flush = async () => {
      const pong = once(ws, "pong")
      ws.ping()
      await pong
    }
    const send = (m: object) => ws.send(JSON.stringify(m))
    const history = async (query: { beforeSeq?: unknown; limit?: unknown } = {}) => {
      send({ type: "history", ...query })
      await flush()
      const page = received.at(-1)
      if (page?.type !== "history") throw new Error("expected history")
      return page
    }
    const settle = async () => {
      await flush()
      await kernel.whenIdle()
      await flush()
    }
    const close = async () => {
      const closed = once(ws, "close")
      ws.close()
      await closed
    }
    return { ws, received, send, settle, flush, history, close }
  }
  const heartbeat = (focusDesktop: boolean) => kernel.signal({
    source: { kind: "internal", from: "heartbeat", ...(focusDesktop ? { room: ROOM } : {}) },
    priority: "low",
    content: [{ type: "text", text: "内部提醒" }],
  })
  const signals = () => kernel.timeline.query({ types: ["signal"] }).map(e => e.data as Signal)
  return { ...t, connect, heartbeat, server, signals }
}

const capabilities = { emotions: ["happy", "angry"], postures: ["idle", "drowsy", "crossed_arms"], gestures: ["wave"] }

const screenImage = { data: "AA==", mimeType: "image/jpeg" }
const screenAt = Date.UTC(2026, 10, 10, 12)
const screenGlance = { type: "glance", image: screenImage, app: "Visual Studio Code", title: "index.ts — Sofia", at: screenAt }
const glanceHello = { type: "glance_hello", available: true, intervalMinutes: 10 }

it("独立连接上报屏幕感知，连接可用时添加工具和说明，窗口关闭时单独撤销形象工具", async () => {
  const t = await boot()
  const windowConnection = once(t.server, "connection")
  const c = await t.connect()
  const [windowSocket] = await windowConnection
  const provider = await t.connect()
  const spareConnection = once(t.server, "connection")
  const spare = await t.connect()
  const [spareSocket] = await spareConnection
  c.send({ type: "hello", capabilities })
  await c.flush()
  provider.send(glanceHello)
  await provider.flush()
  spare.send({ ...glanceHello, intervalMinutes: 20 })
  await spare.flush()
  t.reply("[[NO_REPLY]]", "[[NO_REPLY]]", "[[NO_REPLY]]", "[[NO_REPLY]]")
  async function section() {
    t.heartbeat(true)
    await t.kernel.whenIdle()
    return t.entries(["system"]).at(-1)!.data as {
      sections: Record<string, string>
      toolsAdded?: { name: string }[]
      toolsRemoved?: { name: string }[]
    }
  }
  const first = await section()
  expect(first.toolsAdded?.map(tool => tool.name)).toEqual(expect.arrayContaining(["desktop_act", "desktop_glance"]))
  expect(first.sections["channel:desktop"]).toContain("每 10 分钟")

  const windowClosed = once(windowSocket, "close")
  await c.close()
  await windowClosed
  const hidden = await section()
  expect(hidden.toolsRemoved?.map(tool => tool.name)).toEqual(["desktop_act"])
  expect(hidden.sections["channel:desktop"]).toContain("desktop_glance")

  provider.send({ ...glanceHello, available: false })
  await provider.flush()
  expect((await section()).sections["channel:desktop"]).toContain("每 20 分钟")

  const spareClosed = once(spareSocket, "close")
  await spare.close()
  await spareClosed
  const stopped = await section()
  expect(stopped.toolsRemoved?.map(tool => tool.name)).toEqual(["desktop_glance"])
  expect(stopped.sections["channel:desktop"]).not.toContain("desktop_glance")
})

it("自动看屏幕把自定义提示词与原图写入桌面 internal Signal", async () => {
  const t = await boot(false, [], { glancePrompt: "{time}：{app} / {title}" })
  const provider = await t.connect()
  const c = await t.connect()
  provider.send(glanceHello)
  provider.send({ ...screenGlance, source: "auto", image: { ...screenImage, data: "A".repeat(16) } })
  await provider.settle()
  expect(t.signals()).toEqual([])

  t.reply("[[NO_REPLY]]")
  provider.send({ ...screenGlance, source: "auto" })
  await provider.settle()
  await c.flush()
  expect(t.signals()).toMatchObject([{
    at: screenAt, source: { kind: "internal", from: "desktop", room: ROOM }, priority: "low",
    content: [
      { type: "text", text: `${formatTime(screenAt)}：Visual Studio Code / index.ts — Sofia` },
      { type: "image", ...screenImage },
    ],
  }])
  expect(c.received).not.toContainEqual(expect.objectContaining({ type: "user_message" }))
  expect((await c.history()).items).toEqual([])
})

it("Owner 看屏幕沿用图片发言、形象说明和聊天广播", async () => {
  const t = await boot()
  const provider = await t.connect()
  const c = await t.connect()
  c.send({ type: "hello", presence: { mode: "overlay" } })
  await c.flush()
  t.reply("[[NO_REPLY]]")
  provider.send(glanceHello)
  provider.send({ ...screenGlance, source: "owner" })
  await provider.settle()
  await c.flush()
  const [signal] = t.signals()
  expect(signal).toMatchObject({
    at: screenAt, source: { kind: "room", room: ROOM, sender: { id: "owner", name: "Owner", isOwner: true } },
    priority: "high", content: [{ type: "image", ...screenImage }],
    notes: [expect.stringContaining("Overlay"), "Owner 请你看一眼屏幕（前台：Visual Studio Code — index.ts — Sofia）"],
  })
  expect(c.received).toContainEqual({
    type: "user_message", item: { seq: 0, id: signal!.id, role: "me", text: "", images: [screenImage], at: screenAt },
  })
  expect(provider.received).toEqual([])
})

it.each([
  {
    reply: { image: screenImage, app: "Safari", title: "Sofia" }, isError: false,
    content: [{ type: "text", text: "前台：Safari — Sofia" }, { type: "image", ...screenImage }],
  },
  {
    reply: { blocked: true, app: "Safari" }, isError: false,
    content: [{ type: "text", text: expect.stringContaining("在 Owner 的不看名单里，没有截图") }],
  },
  {
    reply: { error: "截屏失败" }, isError: true,
    content: [{ type: "text", text: "截屏失败" }],
  },
  {
    reply: { image: { ...screenImage, data: "A".repeat(16) }, app: "Safari", title: "Sofia" }, isError: true,
    content: [{ type: "text", text: expect.stringContaining("无效的截图") }],
  },
  {
    reply: undefined, isError: true,
    content: [{ type: "text", text: "看屏幕请求超时" }],
  },
])("desktop_glance 回合处理提供端结果 $reply", async ({ reply, isError, content }) => {
  const t = await boot()
  const provider = await t.connect()
  const c = await t.connect()
  provider.send(glanceHello)
  await provider.flush()
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_glance", {})], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  const requested = once(provider.ws, "message")
  c.send({ type: "say", text: "看一眼" })
  const [raw] = await requested
  const { id } = JSON.parse(raw.toString())
  expect(provider.received).toEqual([{ type: "glance_request", id: expect.any(String) }])
  c.send({ type: "glance_result", id, error: "另一个连接的结果" })
  await c.flush()
  if (reply) provider.send({ type: "glance_result", id, ...reply })
  else await vi.advanceTimersByTimeAsync(15_000)
  await provider.settle()
  expect(t.entries(["toolResult"]).map(entry => entry.data)).toMatchObject([{ toolName: "desktop_glance", isError, content }])
})

it("say 广播给所有窗口并创建高优先级的 Owner Signal；回复从思考到说话再到空闲", async () => {
  const t = await boot()
  const c = await t.connect()
  const other = await t.connect()
  const image = { data: "AAAA", mimeType: "image/png" }
  t.faux.setResponses([fauxAssistantMessage("在的，Owner")])
  c.send({ type: "say", text: " 在吗 ", images: [image, { data: "x", mimeType: "text/html" }, { data: "x".repeat(13), mimeType: "image/png" }], clientId: "optimistic" })
  await c.settle()
  await other.flush()
  const [signal] = t.kernel.timeline.query({ types: ["signal"] }).map((e) => e.data as Signal)
  expect(signal).toMatchObject({ priority: "high", source: { kind: "room", room: ROOM, sender: { id: "owner", name: "Owner", isOwner: true } } })
  expect(signal!.content).toEqual([{ type: "text", text: "在吗" }, { type: "image", ...image }])
  expect(c.received[0]).toEqual({ type: "user_message", clientId: "optimistic", item: { id: signal!.id, at: signal!.at, seq: 0, role: "me", text: "在吗", images: [image] } })
  expect(c.received.some((m) => m.type === "reply_delta")).toBe(false)
  expect(c.received.at(-2)).toEqual({ type: "reply_end", at: expect.any(Number), text: "在的，Owner" })
  expect(c.received.filter((m) => m.type === "run_state").map((m) => m.status)).toEqual(["thinking", "speaking", "idle"])
  expect(other.received).toEqual(c.received)
  const page = await c.history()
  expect(page.items[0]).toMatchObject({ id: signal!.id, at: signal!.at, images: [image] })
  expect(other.received.some((m) => m.type === "history")).toBe(false)

  c.send({ type: "say", text: " ", images: [null, 3] })
  await c.settle()
  expect(t.kernel.timeline.query({ types: ["signal"] })).toHaveLength(1)

  t.faux.setResponses([fauxAssistantMessage("[[NO_REPLY]]")])
  c.send({ type: "say", images: Array(9).fill(image), clientId: 32 })
  await c.settle()
  const last = c.received.filter((m) => m.type === "user_message").at(-1)!
  expect(last.item).toMatchObject({ role: "me", text: "", images: Array(8).fill(image) })
  expect(last).not.toHaveProperty("clientId")
  expect((await c.history({ limit: 1 })).items[0]).toMatchObject({ text: "", images: Array(8).fill(image) })
})

it("hello 返回历史与当前状态，最近的形象能力生效，最后一扇窗口关闭后仅撤销形象工具", async () => {
  const t = await boot()
  // 客户端收到关闭握手时，服务端的 close 回调可能尚未触发。等待两端，才启动离线回合。
  const connected = once(t.server, "connection")
  const c = await t.connect()
  const [serverSocket] = await connected
  const disconnected = once(serverSocket, "close")
  c.send({ type: "hello", capabilities: { gestures: ["obsolete-gesture"] } })
  c.send({ type: "hello", capabilities })
  await c.flush()
  expect(c.received.slice(-2)).toEqual([
    { type: "history", items: [], hasMore: false, reset: true },
    { type: "run_state", status: "idle" },
  ])
  t.faux.setResponses([
    fauxAssistantMessage([{ type: "text", text: "在呢" }, fauxToolCall("desktop_act", { emotion: "happy", gesture: "wave" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("嘿"),
  ])
  c.send({ type: "say", text: "笑一个" })
  await c.settle()
  expect(c.received.filter((m) => m.type === "cue")).toEqual([{ type: "cue", cue: { emotion: "happy", gesture: "wave" } }])
  expect(t.entries(["toolResult"])[0]?.data).toMatchObject({ toolName: "desktop_act", isError: false })
  expect(c.received.filter((m) => m.type === "reply_end").map((m) => m.text)).toEqual(["在呢", "嘿"])
  expect(c.received.filter((m) => m.type === "run_state").slice(2).map((m) => m.status)).toEqual(["thinking", "speaking", "thinking", "speaking", "idle"])
  type Patch = { sections: Record<string, string>; toolsRemoved?: { name: string }[] }
  const patch = () => t.kernel.timeline.query({ types: ["system"] }).at(-1)!.data as Patch
  const active = patch().sections["channel:desktop"]
  for (const word of ["desktop_act", "happy", "drowsy", "wave", "[act:", "[[NO_REPLY]]"]) expect(active).toContain(word)
  expect(active).not.toContain("obsolete-gesture")
  await c.close()
  await disconnected

  t.faux.setResponses([fauxAssistantMessage("有人吗")])
  t.heartbeat(true)
  await t.kernel.whenIdle()
  const offline = patch().sections["channel:desktop"]!
  expect(offline).toContain("desktop_send")
  expect(offline).toContain("messages")
  expect(offline).toContain("空一行")
  expect(offline).not.toContain("desktop_act")
  expect(patch().toolsRemoved?.map((x) => x.name)).toEqual(["desktop_act"])
  expect(t.events.filter((e) => e.type === "delivery").at(-1)).toMatchObject({ ok: true })
  const reopened = await t.connect()
  reopened.send({ type: "hello", historyLimit: 1 })
  await reopened.flush()
  expect(reopened.received[0]).toMatchObject({ type: "history", items: [{ text: "有人吗", role: "her" }], hasMore: true, reset: true })
})

it("desktop_send 在窗口开关时都把正文保存在工具结果中；重新打开窗口可读留言", async () => {
  const t = await boot(true)
  const sendFromOtherRoom = async (args: Parameters<typeof fauxToolCall>[1]) => {
    t.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("desktop_send", args)], { stopReason: "toolUse" }),
      fauxAssistantMessage("内部回合结束"),
    ])
    t.heartbeat(false)
    await t.kernel.whenIdle()
  }
  // 首次启动就没有窗口，也没有任何 hello。
  await sendFromOtherRoom({ messages: ["  离线留言  ", "   ", "第二条"] })
  const first = t.kernel.timeline.query({ types: ["toolResult"] })[0]!
  expect(first.data).toMatchObject({
    toolName: "desktop_send", isError: false,
    details: { room: ROOM.id, messages: [{ text: "离线留言", at: expect.any(Number) }, { text: "第二条", at: expect.any(Number) }] },
  })
  const c = await t.connect()
  const history = await c.history()
  const { messages } = (first.data as { details: { messages: { text: string; at: number }[] } }).details
  expect(history.items).toEqual(messages.map((message, index) => ({ seq: first.seq, id: `${first.id}#${index}`, role: "her", proactive: true, ...message })))
  await sendFromOtherRoom({ messages: [" 在线留言 "] })
  await c.flush()
  expect(c.received.at(-1)).toEqual({ type: "reply_end", proactive: true, text: "在线留言", at: expect.any(Number) })
  expect((await c.history()).items.map((item) => item.text)).toEqual(["离线留言", "第二条", "在线留言"])
})

it("desktop_act 拒绝空指令、未声明的能力和多余字段", async () => {
  const t = await boot()
  const c = await t.connect()
  c.send({ type: "hello", capabilities })
  const invalid: Parameters<typeof fauxToolCall>[1][] = [{}, { gesture: "unknown" }, { gesture: "wave", speed: 2 }]
  t.reply(fauxAssistantMessage(invalid.map(cue => fauxToolCall("desktop_act", cue)), { stopReason: "toolUse" }), "[[NO_REPLY]]")
  c.send({ type: "say", text: "挥挥手" })
  await c.settle()
  expect(t.entries(["toolResult"]).map(e => e.data)).toMatchObject(invalid.map(() => ({ toolName: "desktop_act", isError: true })))
  expect(c.received.filter(m => m.type === "cue")).toEqual([])
})

it("动作工具和气泡指令都更新下一句的状态，新表情可以清除脸红", async () => {
  const t = await boot()
  const c = await t.connect()
  c.send({ type: "hello", capabilities, presence: { mode: "stage", posture: "idle", blush: false } })
  t.reply(
    fauxAssistantMessage([fauxToolCall("desktop_act", { posture: "crossed_arms", emotion: "happy", blush: true })], { stopReason: "toolUse" }),
    "[[NO_REPLY]]", "[act: angry] 嗯。", "[[NO_REPLY]]",
  )
  c.send({ type: "say", text: "做个动作" })
  await c.settle()
  c.send({ type: "say", text: "现在呢" })
  await c.settle()
  const note = () => t.signals().at(-1)?.notes?.join("\n")
  expect(note()).toContain("crossed_arms")
  expect(note()).toContain("happy（脸红）")
  c.send({ type: "say", text: "然后呢" })
  await c.settle()
  expect(note()).toContain("angry")
  expect(note()).toContain("crossed_arms")
  expect(note()).not.toContain("脸红")
})

it.each([false, true])("历史只展示桌面聊天，跨不可见条目向前翻页（文件数据库 %s）", async (onDisk) => {
  const t = await boot(onDisk)
  const append = (type: string, data: unknown, room: string = ROOM.id) => t.kernel.timeline.append({ type, data, room })
  const image = { data: "AA==", mimeType: "image/png" }
  const me = append("signal", { id: "signal-id", at: 100, source: { kind: "room" }, content: [{ type: "text", text: "看" }, { type: "image", ...image }] })
  const reply = append("assistant", { content: [{ type: "thinking", thinking: "想法" }, { type: "text", text: "好" }, { type: "toolCall", name: "test" }] })
  append("signal", { source: { kind: "internal" }, content: [{ type: "text", text: "heartbeat" }] })
  append("signal", { source: { kind: "room" }, content: [{ type: "text", text: "别处" }] }, "elsewhere")
  append("signal", { source: { kind: "room" }, content: [] })
  append("assistant", { content: [{ type: "text", text: "别处" }] }, "elsewhere")
  append("assistant", { content: [{ type: "thinking", thinking: "私事" }] })
  for (const stopReason of ["error", "aborted"]) append("assistant", { stopReason, content: [{ type: "text", text: "半截话" }] })
  for (const type of ["recall", "system", "notice", "compaction"]) append(type, { text: "内部" })
  for (const details of [{}, { text: "旧格式" }, { messages: [null, { text: 3 }, { text: " " }] }]) append("toolResult", { toolName: "desktop_send", details })
  append("toolResult", { toolName: "telegram_send", details: { messages: [{ text: "其他", at: 200 }] } })
  append("toolResult", { toolName: "desktop_send", isError: true, details: { messages: [{ text: "失败", at: 200 }] } })
  for (let i = 0; i < 205; i++) {
    append("assistant", { content: [{ type: "text", text: ["[[NO_REPLY]]", " no_reply ", "[ no_REPLY ]"][i % 3] }] })
  }
  const proactive = append("toolResult", { toolName: "desktop_send", details: { messages: [{ text: "想你", at: 300 }] } }, "elsewhere")
  const c = await t.connect()
  const newest = await c.history({ limit: 2 })
  expect(newest).toEqual({ type: "history", reset: true, hasMore: true, items: [
    { seq: reply.seq, id: reply.id + "#0", at: reply.at, role: "her", text: "好" },
    { seq: proactive.seq, id: proactive.id + "#0", at: 300, role: "her", text: "想你", proactive: true },
  ] })
  expect(await c.history({ beforeSeq: reply.seq, limit: 2 })).toEqual({
    type: "history", reset: false, hasMore: false, items: [{ seq: me.seq, id: "signal-id", at: 100, role: "me", text: "看", images: [image] }],
  })
  expect(await c.history({ beforeSeq: me.seq })).toMatchObject({ reset: false, items: [], hasMore: false })
  expect(await c.history({ beforeSeq: -3, limit: 0 })).toMatchObject({ reset: true, hasMore: true, items: [{ text: "想你" }] })
})

it("hello 和 history 使用相同的页大小边界，非正整数游标会重置历史", async () => {
  const t = await boot(true)
  for (let i = 0; i < 106; i++) {
    t.kernel.timeline.append({ type: "assistant", room: ROOM.id, data: { content: [{ type: "text", text: String(i) }] } })
  }
  const c = await t.connect()
  c.send({ type: "hello", historyLimit: 150 })
  await c.flush()
  expect(c.received[0]).toMatchObject({ reset: true, hasMore: true })
  const hello = c.received.find((m) => m.type === "history")!
  expect(hello.items).toHaveLength(100)
  expect(hello.items[0]?.text).toBe("6")
  const page = await c.history({ beforeSeq: 1.2, limit: "5" })
  expect(page.items).toHaveLength(40)
  expect(page.reset).toBe(true)
})

it("只有 Owner 参与的成功静默回合发出 silenced，后台心跳保持安静", async () => {
  const t = await boot()
  const c = await t.connect()
  t.faux.setResponses([fauxAssistantMessage("[[NO_REPLY]]"), fauxAssistantMessage("[[NO_REPLY]]")])
  c.send({ type: "say", text: "你听听就好" })
  await c.settle()
  expect(c.received.at(-1)).toEqual({ type: "run_state", status: "idle", silenced: true })
  t.heartbeat(true)
  await c.settle()
  expect(c.received.at(-1)).toEqual({ type: "run_state", status: "idle" })
  expect(c.received.some((m) => m.type === "reply_delta" || m.type === "reply_end")).toBe(false)
})

it("轻触随下一句桌面发言进入 notes，姿态、触摸和后续 Run 都不修改 Section", async () => {
  const t = await boot()
  const c = await t.connect()
  c.send({ type: "hello", capabilities, presence: { mode: "stage", posture: "idle" } })
  t.reply("[[NO_REPLY]]", "[[NO_REPLY]]", "[[NO_REPLY]]")
  c.send({ type: "say", text: "你好" })
  await c.settle()
  const initialPatches = t.of("section_patch").length
  expect(initialPatches).toBeGreaterThan(0)

  c.send({ type: "presence", mode: "overlay", posture: "crossed_arms" })
  c.send({ type: "touch", zone: "head", kind: "tap", count: 2 })
  await c.settle()
  expect(t.signals()).toHaveLength(1)
  c.send({ type: "say", text: "摸到了吗" })
  await c.settle()
  const latest = t.signals().at(-1)!
  const notes = latest.notes?.join("\n") ?? ""
  expect(notes).toContain("Overlay")
  expect(notes).toContain("crossed_arms")
  expect(notes).toContain("轻点头顶×2")
  expect(latest.content).toEqual([{ type: "text", text: "摸到了吗" }])
  const prompt = userText(t.requests.at(-1)!.slice(-1))
  for (const note of latest.notes!) expect(prompt.split(note)).toHaveLength(2)
  expect(prompt).not.toContain("[桌面状态")
  expect((await c.history()).items.at(-1)?.text).toBe("摸到了吗")

  c.send({ type: "say", text: "还有吗" })
  await c.settle()
  expect(t.signals().at(-1)!.notes?.join("\n")).not.toContain("头顶")
  expect(t.of("section_patch")).toHaveLength(initialPatches)
})

it("连续抚摸唤起桌面内部 Signal，纯动作后静默；对 Owner 发言做同样动作则回报 silenced", async () => {
  const t = await boot()
  const c = await t.connect()
  const act = fauxAssistantMessage([fauxToolCall("desktop_act", { gesture: "wave" })], { stopReason: "toolUse" })
  t.reply(act, "[[NO_REPLY]]", act, "[[NO_REPLY]]")
  c.send({ type: "hello", capabilities, presence: { mode: "stage", posture: "idle" } })
  c.send({ type: "touch", zone: "head", kind: "stroke", count: 2 })
  await c.settle()
  expect(t.signals()).toMatchObject([{ source: { kind: "internal", from: "desktop", room: ROOM } }])
  const prompt = userText(t.requests[0]!)
  expect(prompt).toContain("抚摸头顶×2")
  expect(prompt).not.toContain("[桌面状态")
  expect(t.of("run_start")[0]?.run.focusRoom).toEqual(ROOM)
  expect(c.received.filter(m => m.type === "cue")).toEqual([{ type: "cue", cue: { gesture: "wave" } }])
  expect(c.received.at(-1)).toEqual({ type: "run_state", status: "idle" })
  expect((await c.history()).items).toEqual([])

  c.send({ type: "say", text: "再挥挥手" })
  await c.settle()
  expect(c.received.filter(m => m.type === "cue")).toHaveLength(2)
  expect(c.received.at(-1)).toEqual({ type: "run_state", status: "idle", silenced: true })
  expect(c.received.some(m => m.type === "reply_end")).toBe(false)
})

it.each([{ posture: "drowsy" }, { emotion: "angry" }])("处于 %o 时，一次轻触就能唤起空闲的 Sofia", async (state) => {
  const t = await boot()
  const c = await t.connect()
  t.reply("[[NO_REPLY]]")
  c.send({ type: "hello", capabilities, presence: { mode: "overlay", ...state } })
  c.send({ type: "touch", zone: "face", kind: "tap" })
  await c.settle()
  expect(t.signals()).toMatchObject([{ source: { kind: "internal", from: "desktop", room: ROOM } }])
})

it("其他 Room 的 Run 可控制桌面形象，期间的重触留给下次桌面发言", async () => {
  const t = await boot(false, [fakeChannel().ext])
  const c = await t.connect()
  c.send({ type: "hello", capabilities })
  await c.flush()
  const entered = deferred()
  const resume = deferred()
  t.reply(async () => {
    entered.resolve()
    await resume.promise
    return fauxAssistantMessage([fauxToolCall("desktop_act", { gesture: "wave" })], { stopReason: "toolUse" })
  }, "[[NO_REPLY]]", "[[NO_REPLY]]")
  t.kernel.signal(say(room("别处"), "挥手"))
  await entered.promise
  c.send({ type: "touch", zone: "head", kind: "stroke", count: 2 })
  await c.flush()
  resume.resolve()
  await c.settle()
  expect(t.signals()).toHaveLength(1)
  expect(c.received).toContainEqual({ type: "cue", cue: { gesture: "wave" } })
  c.send({ type: "say", text: "摸到了吗" })
  await c.settle()
  expect(t.signals().at(-1)?.notes?.join("\n")).toContain("抚摸头顶×2")
})

it("重复轻触只统计近 15 秒，唤醒后默认冷却 45 秒，勿扰时保持安静", async () => {
  const t = await boot()
  const c = await t.connect()
  const start = Date.now()
  const clock = vi.spyOn(Date, "now").mockReturnValue(start)
  t.reply("[[NO_REPLY]]", "[[NO_REPLY]]")
  c.send({ type: "hello", capabilities, presence: { mode: "stage", posture: "idle" } })
  const tap = (count: number) => c.send({ type: "touch", zone: "head", kind: "tap", count })
  tap(2)
  await c.settle()
  clock.mockReturnValue(start + 16_000)
  tap(1)
  await c.settle()
  expect(t.signals()).toHaveLength(0)
  tap(1)
  tap(1)
  await c.settle()
  expect(t.signals()).toMatchObject([{ source: { kind: "internal", room: ROOM } }])
  clock.mockReturnValue(start + 16_000 + 44_999)
  tap(3)
  await c.settle()
  expect(t.signals()).toHaveLength(1)
  clock.mockReturnValue(start + 16_000 + 45_001)
  c.send({ type: "presence", mode: "stage", dnd: true })
  tap(3)
  await c.settle()
  expect(t.signals()).toHaveLength(1)
  c.send({ type: "presence", mode: "stage", dnd: false })
  tap(3)
  await c.settle()
  expect(t.signals()).toHaveLength(2)
})

it("超过五分钟的触碰过期，单帧次数默认 1 并限制在 1 到 20 之间", async () => {
  const t = await boot()
  const c = await t.connect()
  const start = Date.now()
  const clock = vi.spyOn(Date, "now").mockReturnValue(start)
  c.send({ type: "hello", capabilities, presence: { mode: "stage", posture: "idle", dnd: true } })
  c.send({ type: "touch", zone: "head", kind: "tap" })
  await c.flush()
  clock.mockReturnValue(start + 300_001)
  c.send({ type: "touch", zone: "hands", kind: "tap" })
  c.send({ type: "touch", zone: "torso", kind: "tap", count: 0 })
  c.send({ type: "touch", zone: "face", kind: "stroke", count: 200 })
  t.reply("[[NO_REPLY]]")
  c.send({ type: "say", text: "刚才呢" })
  await c.settle()
  const notes = t.signals().at(-1)?.notes?.join("\n") ?? ""
  expect(notes).toContain("轻点手×1")
  expect(notes).toContain("轻点躯干×1")
  expect(notes).toContain("抚摸脸颊×20")
  expect(notes).not.toContain("头顶")
})

it.each(["其他 Room", "后台心跳", "桌面定向心跳", "user 文本", "user 内容块"])("%s 的请求只临时附上桌面状态，原消息不变", async (origin) => {
  type Messages = HookMap["context"]["payload"]["messages"]
  let original: Messages[number] | undefined
  let snapshot: Messages[number] | undefined
  const probe: ExtensionDef = { name: "probe", setup(sofia) {
    sofia.on("context", ({ messages }) => {
      if (origin.startsWith("user")) {
        messages.push({ role: "user", timestamp: Date.now(), content: origin === "user 文本" ? "其他扩展的文本" : [{ type: "text", text: "其他扩展的文本" }] })
      }
      original = messages.at(-1)
      snapshot = structuredClone(original)
      return { messages }
    })
  } }
  const t = await boot(false, [fakeChannel().ext, probe])
  const c = await t.connect()
  c.send({ type: "hello", capabilities, presence: { mode: "overlay", posture: "crossed_arms" } })
  c.send({ type: "touch", zone: "head", kind: "tap" })
  await c.flush()
  t.reply("[[NO_REPLY]]")
  if (origin === "其他 Room") t.kernel.signal(say(room("别处"), "别处的问候"))
  else t.heartbeat(origin === "桌面定向心跳")
  await c.settle()
  const last = userText(t.requests.at(-1)!.slice(-1))
  const text = origin === "其他 Room" ? "别处的问候" : origin.startsWith("user") ? "其他扩展的文本" : "内部提醒"
  expect(last).toContain(text)
  expect(last.indexOf("桌面状态")).toBeGreaterThan(last.indexOf(text))
  expect(last).toContain("Overlay")
  expect(last).toContain("轻点头顶×1")
  expect(original).toEqual(snapshot)
  expect(t.signals()).toHaveLength(1)
  expect(t.signals()[0]!).not.toHaveProperty("notes")
})

it("stop 中止当前 Run；重连可见思考态；Run 或协议出错时推送 error", async () => {
  const t = await boot()
  const c = await t.connect()
  t.faux.setResponses([fauxAssistantMessage([], { stopReason: "error", errorMessage: "模拟错误" })])
  c.send({ type: "say", text: "在吗" })
  await c.settle()
  expect(c.received).toContainEqual({ type: "error", message: "模拟错误" })
  expect(c.received).toContainEqual({ type: "run_state", status: "idle" })

  let resume!: () => void
  const paused = new Promise<void>((resolve) => { resume = resolve })
  t.faux.setResponses([async () => { await paused; return fauxAssistantMessage("太慢了") }])
  c.send({ type: "say", text: "讲个故事" })
  await vi.waitFor(() => expect(t.kernel.currentRun()?.focusRoom).toEqual(ROOM))
  const reopened = await t.connect()
  reopened.send({ type: "hello" })
  await reopened.flush()
  expect(reopened.received.at(-1)).toEqual({ type: "run_state", status: "thinking" })
  c.send({ type: "stop" })
  await c.flush()
  resume()
  await c.settle()
  expect(t.events.filter((e) => e.type === "run_end").at(-1)).toMatchObject({ status: "aborted" })
  expect(c.received.at(-1)).toEqual({ type: "run_state", status: "idle" })
  c.send({ type: "bogus" })
  c.ws.send("invalid")
  await c.flush()
  expect(c.received.slice(-2)).toEqual([{ type: "error", message: "unknown message type: bogus" }, { type: "error", message: "invalid JSON" }])
})

it("接受 file://、无 Origin 和允许的开发站点；拒绝其他站点及不透明来源", async () => {
  const t = await boot()
  for (const origin of [undefined, "file://", "http://localhost:5173"]) await (await t.connect(origin)).close()
  for (const origin of ["https://evil.example", "null"]) await expect(t.connect(origin)).rejects.toThrow()
})
