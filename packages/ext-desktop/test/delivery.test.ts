import { EventEmitter } from "node:events"
import { rmSync } from "node:fs"
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai"
import type { ChannelDef } from "@sofia/core"
import { afterEach, expect, it, vi } from "vitest"
import { setup } from "../../core/test/harness.ts"
import type { AvatarCue } from "../src/cue.ts"
import type { DesktopChatItem } from "../src/history.ts"
import desktop, { ROOM, type DesktopConfig } from "../src/index.ts"

// 用内存连接记录扩展发出的每一帧，精确控制模型与发泡时间。真实握手、广播和断线见 desktop.test.ts。
let server: EventEmitter
vi.mock("ws", () => ({
  WebSocketServer: class extends EventEmitter {
    readonly clients = new Set<DesktopWindow>()
    constructor(options: { maxPayload?: number }) {
      super()
      if (options.maxPayload) server = this
      this.on("connection", (window: DesktopWindow) => {
        this.clients.add(window)
        window.once("close", () => this.clients.delete(window))
      })
    }
    close() { this.emit("close") }
  },
}))

type Frame =
  | { type: "reply_end"; text: string; at: number; proactive?: boolean }
  | { type: "session"; at: number }
  | { type: "cue"; cue: AvatarCue }
  | { type: "run_state"; status: "thinking" | "speaking" | "idle"; silenced?: boolean }
  | { type: "history"; items: DesktopChatItem[] }
  | { type: "reply_delta" | "user_message" | "error" }

class DesktopWindow extends EventEmitter {
  readonly OPEN = 1
  readyState = this.OPEN
  readonly frames: Frame[] = []
  constructor() {
    super()
    server.emit("connection", this)
  }
  send(data: string) { this.frames.push(JSON.parse(data)) }
  receive(message: object) { this.emit("message", Buffer.from(JSON.stringify(message)), false) }
  terminate() {
    this.readyState = 3
    this.emit("close")
  }
  get replies() { return this.frames.filter((m) => m.type === "reply_end") }
  get deliveries() { return this.frames.filter((m) => m.type === "cue" || m.type === "reply_end") }
  get states() { return this.frames.filter((m) => m.type === "run_state") }
  get visibleReplies() {
    return this.frames.flatMap((frame) => {
      if (frame.type === "history") return frame.items.filter((item) => item.role === "her").map((item) => item.text)
      return frame.type === "reply_end" ? [frame.text] : []
    })
  }
}

const hello = { type: "hello", capabilities: { emotions: ["shy"], postures: ["drowsy", "think"], gestures: ["nod"] } }

let cleanup: (() => Promise<void>) | undefined
afterEach(async () => {
  try {
    await cleanup?.()
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    cleanup = undefined
  }
})

async function boot(config: DesktopConfig = {}, stream = true) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  const t = setup({
    faux: { tokenSize: { min: 1, max: 1 } },
    extensions: [{
      config: { port: 0, ...config },
      def: {
        ...desktop,
        setup: (sofia) => desktop.setup({
          ...sofia,
          registerChannel: (channel: ChannelDef) => sofia.registerChannel(stream ? channel : { ...channel, onDelta: undefined }),
        }),
      },
    }],
  })
  cleanup = async () => {
    await t.kernel.stop()
    rmSync(t.home, { recursive: true, force: true })
  }
  await t.kernel.start()
  const heartbeat = () => t.kernel.signal({ source: { kind: "internal", from: "heartbeat" }, priority: "low", content: [{ type: "text", text: "留言" }] })
  return { ...t, heartbeat }
}

it.each([
  { request: { type: "say", text: "  /new\n" }, reason: "desktop /new" },
  { request: { type: "new_session" }, reason: "desktop button" },
])("带图的 /new 正常发言，$reason 让所有窗口在旧回复之后收到一次新会话分隔", async ({ request, reason }) => {
  const t = await boot({ maxImageChars: 4 })
  const sender = new DesktopWindow()
  const other = new DesktopWindow()
  const image = { data: "AAAA", mimeType: "image/png" }
  t.reply("[[NO_REPLY]]", "一\n\n二\n\n三")
  sender.receive({ type: "say", text: "/new", images: [{ ...image, data: "AAAAAAAA" }] })
  await t.kernel.whenIdle()
  expect(t.entries(["signal"])).toMatchObject([{ data: { content: [{ type: "text", text: "/new" }] } }])
  sender.receive({ type: "say", text: "/new", images: [image] })
  await t.kernel.whenIdle()
  expect(sender.replies.map(m => m.text)).toEqual(["一"])

  sender.receive(request)
  await t.kernel.whenIdle()
  sender.receive({ type: "say", text: "/new" })
  await t.kernel.whenIdle()
  expect(t.entries(["signal"])).toHaveLength(2)
  expect(t.entries(["session"])).toMatchObject([{ data: { reason } }])
  expect(sender.frames.filter(m => m.type === "user_message")).toHaveLength(2)
  expect(sender.frames.filter(m => m.type === "reply_end" || m.type === "session")).toEqual([
    ...["一", "二", "三"].map(text => ({ type: "reply_end", text, at: expect.any(Number) })),
    { type: "session", at: t.of("session")[0]!.at },
  ])
  expect(other.frames).toEqual(sender.frames)
})

it("模型刚输出空行就发出上一条，在 deliver 时发出末条，后续 Turn 从空缓冲开始", async () => {
  const t = await boot({ pacing: { enabled: false } })
  const window = new DesktopWindow()
  let atDelimiter: Frame[] | undefined
  t.kernel.events.subscribe((e) => {
    if (!atDelimiter && e.type === "message_update" && window.replies.length > 0) {
      atDelimiter = [...window.frames]
    }
  })
  t.reply(fauxAssistantMessage([{ type: "text", text: "test\n\nmore" }, fauxToolCall("desktop_send", { messages: ["留言"] })], { stopReason: "toolUse" }), "下个回合")
  window.receive({ type: "say", text: "请讲" })
  await t.kernel.whenIdle()
  expect(atDelimiter?.at(-1)).toMatchObject({ type: "reply_end", text: "test" })
  expect(window.replies.map((m) => m.text)).toEqual(["test", "more", "留言", "下个回合"])
  expect(window.replies[2]?.proactive).toBe(true)
  expect(window.frames.some((m) => m.type === "reply_delta")).toBe(false)
  expect(window.states.at(-1)).toEqual({ type: "run_state", status: "idle" })
})

it("没有 delta 时按整条正文分泡；默认按下一条的长度延迟，队列发完才转 idle", async () => {
  const t = await boot({}, false)
  const window = new DesktopWindow()
  const short = "1234567890"
  const long = "长".repeat(50)
  t.reply(`首条\n\n${short}\n\n${long}`)
  const at = Date.now()
  window.receive({ type: "say", text: "请讲" })
  await vi.advanceTimersByTimeAsync(0)
  expect(t.of("run_end")).toHaveLength(1)
  expect(window.replies).toEqual([{ type: "reply_end", text: "首条", at }])
  expect(window.states.at(-1)?.status).toBe("speaking")
  const reopened = new DesktopWindow()
  reopened.receive({ type: "hello" })
  expect(reopened.states.at(-1)?.status).toBe("speaking")
  await vi.advanceTimersByTimeAsync(219)
  expect(window.replies).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(window.replies[1]).toEqual({ type: "reply_end", text: short, at: at + 220 })
  await vi.advanceTimersByTimeAsync(499)
  expect(window.replies).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(window.replies[2]).toEqual({ type: "reply_end", text: long, at: at + 720 })
  expect(window.frames.at(-1)).toEqual({ type: "run_state", status: "idle" })
  expect(reopened.visibleReplies).toEqual(["首条", short, long])
})

it("首条已弹出但 assistant 尚未落盘时，重连窗口能连续看全这次回复", async () => {
  const t = await boot()
  const original = new DesktopWindow()
  let reopened: DesktopWindow | undefined
  let atHello: { live: string[]; persisted: number } | undefined
  t.kernel.events.subscribe((event) => {
    if (reopened || event.type !== "message_update") return
    if (original.visibleReplies.length === 0) return
    atHello = { live: original.visibleReplies, persisted: t.entries(["assistant"]).length }
    reopened = new DesktopWindow()
    reopened.receive({ type: "hello" })
  })
  t.reply("test\n\nmore\n\nlast")
  original.receive({ type: "say", text: "讲三条" })
  await vi.advanceTimersByTimeAsync(1000)
  expect(atHello).toEqual({ live: ["test"], persisted: 0 })
  expect(reopened?.visibleReplies).toEqual(["test", "more", "last"])
})

it("连续三条桌面回复没有 Cue 时提醒一次，有 Cue 的回复重新计数；不支持的 Cue 写进日志", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  window.receive(hello)
  const say = async (reply: string) => {
    t.reply(reply)
    window.receive({ type: "say", text: "嗯" })
    await vi.advanceTimersByTimeAsync(1000)
    await t.kernel.whenIdle()
    const signal = t.entries(["signal"]).at(-1)!.data as { signal?: { notes?: string[] }; notes?: string[] }
    return JSON.stringify(signal).includes("形象一直没动")
  }
  const reminded: boolean[] = []
  for (const reply of ["一", "二", "[act: nod] 三", "四", "五", "[act: backflip] 六", "七", "八"]) reminded.push(await say(reply))
  expect(reminded).toEqual([false, false, false, false, false, false, true, false])
  expect(window.deliveries.filter(frame => frame.type === "cue")).toEqual([{ type: "cue", cue: { gesture: "nod" } }])
  expect(t.of("log").filter(e => e.level === "warn").map(e => e.message)).toEqual(["形象不支持的 Cue：backflip"])
})

it("提示词示范表情与手势，旧窗口上报的 think 也不提供给模型选用", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  window.receive({ type: "hello", capabilities: { emotions: ["neutral", "happy"], postures: ["drowsy", "think"], gestures: ["nod", "wave"] } })
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_act", { posture: "think" })], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  window.receive({ type: "say", text: "打个招呼" })
  await t.kernel.whenIdle()
  const { sections } = t.entries(["system"]).at(-1)!.data as { sections: Record<string, string> }
  const prompt = sections["channel:desktop"]
  expect(prompt).toContain("[act: happy, nod]")
  expect(prompt).toContain("每次回复至少")
  expect(prompt).toContain("drowsy（犯困）")
  expect(prompt).toContain("wave（挥手打招呼）")
  expect(prompt).not.toContain("think")
  expect(t.entries(["toolResult"])[0]!.data).toMatchObject({ toolName: "desktop_act", isError: true })
  expect(window.deliveries).toEqual([])
})

it.each([true, false])("动作随气泡依次发出，独立动作不占气泡或停顿，重连只看已发正文（增量 %s）", async (stream) => {
  const t = await boot({}, stream)
  const window = new DesktopWindow()
  window.receive(hello)
  const raw = "[act: nod]\n\n[act: shy] 一\n\n[act: blush]\n\n[act: posture=DROWSY、think] 二\n\n[act: nod]"
  t.reply(raw)
  const at = Date.now()
  window.receive({ type: "say", text: "讲两句" })
  await vi.advanceTimersByTimeAsync(0)
  const first = [
    { type: "cue", cue: { gesture: "nod" } },
    { type: "cue", cue: { emotion: "shy" } },
    { type: "reply_end", text: "一", at },
    { type: "cue", cue: { blush: true } },
  ]
  expect(window.deliveries).toEqual(first)
  expect(t.entries(["assistant"])[0]?.data).toMatchObject({ content: [{ type: "text", text: raw }] })
  const reopened = new DesktopWindow()
  reopened.receive(hello)
  expect(reopened.visibleReplies).toEqual(["一"])
  await vi.advanceTimersByTimeAsync(111)
  expect(window.deliveries).toEqual(first)
  await vi.advanceTimersByTimeAsync(1)
  const rest = [
    { type: "cue", cue: { posture: "drowsy" } },
    { type: "reply_end", text: "二", at: at + 112 },
    { type: "cue", cue: { gesture: "nod" } },
  ]
  expect(window.deliveries).toEqual([...first, ...rest])
  expect(reopened.deliveries).toEqual(rest)
  expect(window.states.at(-1)?.status).toBe("idle")
  const history = new DesktopWindow()
  history.receive(hello)
  expect(history.visibleReplies).toEqual(["一", "二"])
  expect(history.deliveries).toEqual([])
})

it.each(["auto", "heartbeat"])("%s 唤起的气泡保持主动标记，同一轮随后消费的 Owner 发言恢复普通回复", async source => {
  const t = await boot()
  const window = new DesktopWindow()
  t.reply(() => {
    window.receive({ type: "say", text: "我在" })
    return fauxAssistantMessage("早安\n\n醒了吗")
  }, "好")
  if (source === "auto") {
    window.receive({ type: "glance", source, image: { data: "AA==", mimeType: "image/jpeg" }, app: "预览", title: "", at: Date.now() })
  } else {
    t.kernel.signal({ source: { kind: "internal", from: "heartbeat", room: ROOM }, priority: "low", content: [{ type: "text", text: "问候" }] })
  }
  await vi.advanceTimersByTimeAsync(1000)
  expect(t.of("run_start")).toHaveLength(1)
  const expected = [["早安", true], ["醒了吗", true], ["好", undefined]]
  expect(window.replies.map(m => [m.text, m.proactive])).toEqual(expected)
  window.receive({ type: "history" })
  const history = window.frames.find(m => m.type === "history")
  expect(history?.items.filter(m => m.role === "her").map(m => [m.text, m.proactive])).toEqual(expected)
})

it("首条留言已弹出但工具结果尚未落盘时，重连窗口能连续看全这批留言", async () => {
  const t = await boot()
  const original = new DesktopWindow()
  const messages = ["留言一", "留言二", "留言三"]
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_send", { messages })], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  t.heartbeat()
  await vi.advanceTimersByTimeAsync(0)
  expect(original.visibleReplies).toEqual(["留言一"])
  expect(t.entries(["toolResult"])).toHaveLength(0)
  const reopened = new DesktopWindow()
  reopened.receive({ type: "hello" })
  expect(reopened.frames[0]).toMatchObject({ type: "history", items: [{ text: "留言一", proactive: true }] })
  await vi.advanceTimersByTimeAsync(1000)
  expect(reopened.visibleReplies).toEqual(messages)
})

it("新 say 保留上一轮还在排队的气泡，新回复排在它们后面", async () => {
  const t = await boot({ pacing: { baseMs: 200, perCharMs: 10, maxMs: 400 } })
  const window = new DesktopWindow()
  t.reply("一\n\n二", "三")
  window.receive({ type: "say", text: "第一次" })
  await vi.advanceTimersByTimeAsync(0)
  window.receive({ type: "say", text: "第二次" })
  await vi.advanceTimersByTimeAsync(0)
  expect(t.of("run_end")).toHaveLength(2)
  expect(window.replies.map((m) => m.text)).toEqual(["一"])
  expect(window.states.some((m) => m.status === "idle")).toBe(false)
  await vi.advanceTimersByTimeAsync(210)
  expect(window.replies.map((m) => m.text)).toEqual(["一", "二"])
  await vi.advanceTimersByTimeAsync(210)
  expect(window.replies.map((m) => m.text)).toEqual(["一", "二", "三"])
  expect(window.frames.at(-1)).toEqual({ type: "run_state", status: "idle" })
})

it("stop 清掉未发气泡、计时器和状态，下一次回复独立发送", async () => {
  const t = await boot()
  const abort = vi.spyOn(t.kernel, "abortRun")
  const window = new DesktopWindow()
  window.receive(hello)
  t.reply("一\n\n[act: nod] 二\n\n[act: blush]", "收到")
  window.receive({ type: "say", text: "来三条" })
  await vi.advanceTimersByTimeAsync(0)
  expect(window.replies.map((m) => m.text)).toEqual(["一"])
  window.receive({ type: "stop" })
  expect(abort).toHaveBeenCalledWith("desktop stop")
  expect(window.frames.at(-1)).toEqual({ type: "run_state", status: "idle" })
  expect(vi.getTimerCount()).toBe(0)
  window.receive({ type: "say", text: "继续" })
  await vi.advanceTimersByTimeAsync(1000)
  expect(window.replies.map((m) => m.text)).toEqual(["一", "收到"])
  expect(window.frames.filter((frame) => frame.type === "cue")).toEqual([])
})

it("出错、中止、静默都丢弃未发出的尾巴；shutdown 取消发泡计时器", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  t.reply(fauxAssistantMessage("错误残句", { stopReason: "error", errorMessage: "模拟错误" }), fauxAssistantMessage("中止残句", { stopReason: "aborted" }), "[[NO_REPLY]]", "首条\n\n尾巴")
  for (const text of ["先试", "再试", "听听就好"]) {
    window.receive({ type: "say", text })
    await vi.advanceTimersByTimeAsync(0)
    expect(window.replies).toEqual([])
  }
  expect(window.states.at(-1)).toEqual({ type: "run_state", status: "idle", silenced: true })
  window.receive({ type: "say", text: "两条" })
  await vi.advanceTimersByTimeAsync(0)
  expect(window.replies.map((m) => m.text)).toEqual(["首条"])
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  await t.kernel.stop()
  expect(vi.getTimerCount()).toBe(0)
})

it("普通回复与主动留言按同一队列发出，工具结果保存每条实际发送的时间", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  const at = Date.now()
  window.receive(hello)
  const messages = ["  [act: shy] 三  ", "", "[act: blush]", "[act: nod] 四"]
  t.reply(fauxAssistantMessage([
    { type: "text", text: "一\n\n二" },
    fauxToolCall("desktop_send", { messages }),
  ], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  window.receive({ type: "say", text: "分开发" })
  await vi.advanceTimersByTimeAsync(336)
  await t.kernel.whenIdle()
  expect(window.deliveries).toEqual([
    { type: "reply_end", text: "一", at },
    { type: "reply_end", text: "二", at: at + 112 },
    { type: "cue", cue: { emotion: "shy" } },
    { type: "reply_end", text: "三", at: at + 224, proactive: true },
    { type: "cue", cue: { blush: true } },
    { type: "cue", cue: { gesture: "nod" } },
    { type: "reply_end", text: "四", at: at + 336, proactive: true },
  ])
  expect(t.entries(["toolResult"])[0]?.data).toMatchObject({
    isError: false, content: [{ type: "text", text: "已发送到桌面" }],
    details: { room: ROOM.id, messages: [{ text: "三", at: at + 224 }, { text: "四", at: at + 336 }] },
  })
  expect(t.entries(["assistant"])[0]?.data).toMatchObject({
    content: [{ type: "text" }, { type: "toolCall", arguments: { messages } }],
  })
  const reopened = new DesktopWindow()
  reopened.receive(hello)
  expect(reopened.visibleReplies).toEqual(["一", "二", "三", "四"])
  expect(window.states.at(-1)).toEqual({ type: "run_state", status: "idle" })
})

it("没有窗口时十条有效留言立即全部记录，空白不占名额", async () => {
  const t = await boot()
  const at = Date.now()
  const texts = Array.from({ length: 10 }, (_, i) => `留言 ${i + 1}`)
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_send", { messages: [" ", ...texts] })], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  t.heartbeat()
  await vi.advanceTimersByTimeAsync(0)
  expect(t.entries(["toolResult"])[0]?.data).toMatchObject({
    isError: false, details: { room: ROOM.id, messages: texts.map((text) => ({ text, at })) },
  })
  expect(t.of("run_end")).toHaveLength(1)
})

it("第二条的间隔在配置值的 ±15% 内浮动", async () => {
  const t = await boot({ pacing: { baseMs: 200, perCharMs: 0, maxMs: 200 } })
  const window = new DesktopWindow()
  const delays = []
  for (const random of [0, 0.99]) {
    vi.mocked(Math.random).mockReturnValue(random)
    const start = window.replies.length
    t.reply("一\n\n二")
    window.receive({ type: "say", text: "请讲" })
    await vi.advanceTimersByTimeAsync(230)
    const [first, second] = window.replies.slice(start)
    const delay = second!.at - first!.at
    expect(delay).toBeGreaterThanOrEqual(170)
    expect(delay).toBeLessThanOrEqual(230)
    delays.push(delay)
  }
  expect(delays[0]).not.toBe(delays[1])
})

it("无效的桌面留言参数返回工具错误，窗口收不到气泡", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  window.receive(hello)
  const invalid: Parameters<typeof fauxToolCall>[1][] = [
    { text: "旧参数" }, { messages: [] }, { messages: ["   "] },
    { messages: ["[act: nod]", " ", "[act: blush]"] }, { messages: Array(11).fill("超限") },
  ]
  for (const args of invalid) {
    t.reply(fauxAssistantMessage([fauxToolCall("desktop_send", args)], { stopReason: "toolUse" }), "[[NO_REPLY]]")
    t.heartbeat()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.entries(["toolResult"]).at(-1)?.data).toMatchObject({ toolName: "desktop_send", isError: true })
  }
  expect(window.deliveries).toEqual([])
})

it("桌面静默提示只发一次，后台主动留言发完后恢复普通 idle", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  t.reply("[[NO_REPLY]]")
  window.receive({ type: "say", text: "听着就好" })
  await vi.advanceTimersByTimeAsync(0)
  expect(window.frames.at(-1)).toEqual({ type: "run_state", status: "idle", silenced: true })
  const afterSilence = window.frames.length
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_send", { messages: ["一", "二"] })], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  t.heartbeat()
  await vi.advanceTimersByTimeAsync(200)
  expect(window.frames.slice(afterSilence)).not.toContainEqual({ type: "run_state", status: "idle", silenced: true })
  expect(window.replies.map((m) => m.text)).toEqual(["一", "二"])
})

it("最后一扇窗口关闭时立即排完剩余留言，离线部分也可从历史恢复", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  const start = Date.now()
  t.reply(fauxAssistantMessage([fauxToolCall("desktop_send", { messages: ["一", "二", "三"] })], { stopReason: "toolUse" }), "[[NO_REPLY]]")
  t.heartbeat()
  await vi.advanceTimersByTimeAsync(20)
  expect(window.replies.map((m) => m.text)).toEqual(["一"])
  window.terminate()
  await vi.advanceTimersByTimeAsync(0)
  expect(t.entries(["toolResult"])[0]?.data).toMatchObject({
    details: { messages: [{ text: "一", at: start }, { text: "二", at: start + 20 }, { text: "三", at: start + 20 }] },
  })
  const reopened = new DesktopWindow()
  reopened.receive({ type: "hello" })
  const history = reopened.frames.find((m) => m.type === "history")!
  expect(history.items.map((item) => item.text)).toEqual(["一", "二", "三"])
})

it("stop 到达时保留已发的一条，丢弃模型还在生成的尾段", async () => {
  const t = await boot()
  const window = new DesktopWindow()
  let stopped = false
  const unsubscribe = t.kernel.events.subscribe((event) => {
    if (!stopped && event.type === "message_update" && window.replies.length > 0) {
      stopped = true
      window.receive({ type: "stop" })
    }
  })
  t.reply("test\n\n tail 还在生成中后面还有更多内容", "重新开始")
  window.receive({ type: "say", text: "讲吧" })
  await t.kernel.whenIdle()
  unsubscribe()
  expect(t.of("run_end").at(-1)?.status).toBe("aborted")
  expect(window.replies.map((m) => m.text)).toEqual(["test"])
  window.receive({ type: "say", text: "继续" })
  await t.kernel.whenIdle()
  expect(window.replies.map((m) => m.text)).toEqual(["test", "重新开始"])
})
