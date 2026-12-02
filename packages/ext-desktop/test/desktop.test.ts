import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai"
import { createKernel, createModelRuntime, type Signal, type SofiaEvent } from "@sofia/core"
import { afterEach, expect, it, vi } from "vitest"
import { WebSocket, WebSocketServer } from "ws"
import type { DesktopChatItem } from "../src/history.ts"
import desktop, { ROOM } from "../src/index.ts"

type Frame =
  | { type: "history"; items: DesktopChatItem[]; hasMore: boolean; reset: boolean }
  | { type: "run_state"; status: "thinking" | "speaking" | "idle"; silenced?: boolean }
  | { type: "reply_delta"; text: string }
  | { type: "reply_end"; text: string; proactive?: boolean; at?: number }
  | { type: "user_message"; item: DesktopChatItem; clientId?: string }
  | { type: "error"; message: string }
  | { type: "expression" | "motion"; name: string }

let cleanup: (() => Promise<void>) | undefined
afterEach(async () => {
  await cleanup?.()
  cleanup = undefined
})

async function boot(onDisk = false) {
  const faux = fauxProvider({ tokenSize: { min: 1, max: 1 } })
  const models = createModels()
  models.setProvider(faux.provider)
  const home = mkdtempSync(join(tmpdir(), "sofia-desktop-"))
  const kernel = createKernel({
    home,
    dbPath: onDisk ? join(home, "timeline.db") : ":memory:",
    models: createModelRuntime(models, { model: faux.getModel() }),
    extensions: [{ def: desktop, config: { port: 0, pacing: { enabled: false }, maxImageChars: 12, allowedOrigins: ["http://localhost:5173"] } }],
  })
  const events: SofiaEvent[] = []
  kernel.events.subscribe((e) => events.push(e))
  cleanup = async () => {
    await kernel.stop()
    rmSync(home, { recursive: true, force: true })
  }
  // 让系统分配端口，确保测试连接的就是这次启动的临时扩展。
  const listener = vi.spyOn(WebSocketServer.prototype, "once")
  let server: WebSocketServer | undefined
  try {
    await kernel.start()
    server = listener.mock.contexts[listener.mock.calls.findIndex(([event]) => event === "listening")] as WebSocketServer | undefined
  } finally {
    listener.mockRestore()
  }
  const address = server?.address()
  if (!server || !address || typeof address === "string") throw new Error("临时桌面服务启动失败")
  const port = address.port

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
  return { faux, kernel, events, connect, heartbeat, server }
}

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
  const c = await t.connect()
  const [serverSocket] = t.server.clients
  const disconnected = once(serverSocket!, "close")
  c.send({ type: "hello", expressions: ["old"], motions: [] })
  c.send({ type: "hello", expressions: ["smile", "angry", 3], motions: ["wave"] })
  await c.flush()
  expect(c.received.slice(-2)).toEqual([
    { type: "history", items: [], hasMore: false, reset: true },
    { type: "run_state", status: "idle" },
  ])
  t.faux.setResponses([
    fauxAssistantMessage([{ type: "text", text: "在呢" }, fauxToolCall("desktop_expression", { name: "smile" }), fauxToolCall("desktop_motion", { name: "wave" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("嘿"),
  ])
  c.send({ type: "say", text: "笑一个" })
  await c.settle()
  expect(c.received.filter((m) => m.type === "expression" || m.type === "motion")).toEqual([{ type: "expression", name: "smile" }, { type: "motion", name: "wave" }])
  expect(t.kernel.timeline.query({ types: ["toolResult"] }).map((e) => (e.data as { content: { text: string }[] }).content[0]?.text)).toEqual([
    "已切换表情：smile",
    "已执行动作：wave",
  ])
  expect(c.received.filter((m) => m.type === "reply_end").map((m) => m.text)).toEqual(["在呢", "嘿"])
  expect(c.received.filter((m) => m.type === "run_state").slice(2).map((m) => m.status)).toEqual(["thinking", "speaking", "thinking", "speaking", "idle"])
  type Patch = { sections: Record<string, string>; toolsRemoved?: { name: string }[] }
  const patch = () => t.kernel.timeline.query({ types: ["system"] }).at(-1)!.data as Patch
  const active = patch().sections["channel:desktop"]
  expect(active).toContain("用 desktop_expression 可以做表情：smile、angry")
  expect(active).toContain("用 desktop_motion 可以做动作：wave")
  expect(active).toContain("[[NO_REPLY]]")
  expect(active).not.toContain("old")
  await c.close()
  await disconnected

  t.faux.setResponses([fauxAssistantMessage("有人吗")])
  t.heartbeat(true)
  await t.kernel.whenIdle()
  const offline = patch().sections["channel:desktop"]!
  expect(offline).toContain("desktop_send")
  expect(offline).toContain("messages")
  expect(offline).toContain("空一行")
  expect(offline).not.toContain("desktop_expression")
  expect(offline).not.toContain("desktop_motion")
  expect(patch().toolsRemoved?.map((x) => x.name).sort()).toEqual(["desktop_expression", "desktop_motion"])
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
