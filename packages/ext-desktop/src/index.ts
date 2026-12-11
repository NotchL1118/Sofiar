/**
 * ext-desktop：桌面聊天、管理接口与 Panel 共用一个本地端口（docs/architecture.md §10.5、§10.8）。
 */
import { randomUUID } from "node:crypto"
import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { defineExtension, formatTime, type RunInfo, type Signal } from "@sofia/core"
import { type WebSocket, WebSocketServer } from "ws"
import {
  AVATAR_DISTANCES, AVATAR_GAZES, PRESENCE_MODES, TOUCH_KINDS, TOUCH_ZONES,
  isOneOf, parseLeadingCue, type AvatarCapabilities, type AvatarCue,
} from "./cue.ts"
import { readHistory, ROOM, type DesktopChatItem } from "./history.ts"
import { isTrustedRequest, withoutImages } from "./http.ts"
import { createBubbleQueue, defaultPacing, type DesktopPacing, type SentBubble } from "./pacing.ts"
import { Panels } from "./panels.ts"
import { appendState, DesktopPerception } from "./perception.ts"
import { createHttpHandler } from "./routes.ts"
import { createStreamSplitter, splitMessages } from "./split.ts"

export { ROOM }
export { getCatalog } from "./catalog.ts"
export { listSecrets, updateSecrets } from "./home-files.ts"

const STREAM_SKIPPED = new Set(["message_update", "tool_execution_update"])
const NO_CAPABILITIES: AvatarCapabilities = { emotions: [], postures: [], gestures: [] }
const DEFAULT_GLANCE_PROMPT = "这是 Owner 此刻的屏幕（前台：{app} — {title}）。如果看到值得陪 Owner 聊两句、关心或吐槽的事就自然开口；Owner 在专注或没什么特别的，就只回复 [[NO_REPLY]]，不必每次都评论。"
const motionHints = new Map([
  ["idle", "放松站立"], ["drowsy", "犯困"], ["peek", "探头张望"],
  ["wave", "挥手打招呼"], ["sigh", "叹气"], ["flinch", "吓一跳"], ["nod", "点头赞同"],
  ["shake_head", "摇头否认"], ["tilt_head", "好奇歪头"], ["headpat_enjoy", "享受摸头"],
  ["shy_fidget", "害羞扭捏"], ["cheer", "开心欢呼"], ["think", "托腮想一想"],
])
// 示例刻意避开招手和欢呼：模型会照抄示例，这两个已经用得最多。
const cueExamples = [
  ["relaxed", "nod"], ["smug", "tilt_head", "gaze=away"], ["surprised", "think"], ["sad", "sigh", "gaze=down"], ["shy", "blush", "gaze=away"],
]
/** 连续这么多条桌面回复没有 Cue 时，在 Owner 的下一条消息里提醒一次。 */
const UNCUED_REPLY_LIMIT = 3

function describeExamples({ emotions, postures, gestures }: AvatarCapabilities): string {
  const supported = new Set([...emotions, ...postures, ...gestures])
  const usable = cueExamples.filter(tokens => tokens.every(token => token === "blush" || token.startsWith("gaze=") || supported.has(token)))
  if (!usable.length) {
    const fallback = [emotions.find(name => name.toLowerCase() !== "neutral"), gestures[0]].filter(name => name !== undefined)
    usable.push(fallback.length ? fallback : ["blush"])
  }
  return usable.map(tokens => `[act: ${tokens.join(", ")}]`).join("、")
}

function describeMotions(names: string[]): string {
  return names.map(name => {
    const hint = motionHints.get(name.toLowerCase())
    return hint ? `${name}（${hint}）` : name
  }).join("、")
}

export interface DesktopConfig {
  /** 默认 47822 */
  port?: number
  /** 除 file:// 和本机同源请求外允许的网页来源，如开发服务器 http://localhost:5173 */
  allowedOrigins?: string[]
  /** 单张图片 base64 的上限（字符数），默认约 8MB */
  maxImageChars?: number
  pacing?: DesktopPacing
  touchCooldownMs?: number
  glancePrompt?: string
}

type GlanceResult = { type: "glance_result"; id?: unknown; image?: unknown; app?: unknown; title?: unknown; blocked?: unknown; error?: unknown }
type ChatImage = NonNullable<DesktopChatItem["images"]>[number]

type ClientMessage =
  | { type: "hello"; capabilities?: { emotions?: unknown; postures?: unknown; gestures?: unknown }; presence?: unknown; historyLimit?: unknown }
  | { type: "presence"; mode?: unknown; posture?: unknown; emotion?: unknown; blush?: unknown; dnd?: unknown }
  | { type: "touch"; zone?: unknown; kind?: unknown; count?: unknown }
  | { type: "history"; beforeSeq?: unknown; limit?: unknown }
  | { type: "say"; text?: unknown; images?: unknown; clientId?: unknown }
  | { type: "glance_hello"; available?: unknown; intervalMinutes?: unknown }
  | { type: "glance"; source?: unknown; image?: unknown; app?: unknown; title?: unknown; at?: unknown }
  | GlanceResult
  | { type: "stop" }
  | { type: "new_session" }

type ActiveRun = {
  id: string
  status: "thinking" | "speaking"
  desktopSignal?: Signal["source"]
  spokeInRun: boolean
  stopped: boolean
}

function createReply() {
  return { splitter: createStreamSplitter(), enqueued: 0, sent: 0, persisted: false, preview: [] as DesktopChatItem[] }
}

function liveItem(bubble: SentBubble): DesktopChatItem {
  return { ...bubble, role: "her", seq: 0, id: randomUUID() }
}

const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64
const names = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter(isName))].slice(0, 100) : []

const historyLimit = (value: unknown): number => typeof value === "number" && Number.isFinite(value)
  ? Math.min(100, Math.max(1, Math.floor(value))) : 40

export default defineExtension<DesktopConfig>({
  name: "desktop",
  configSchema: {
    type: "object",
    properties: {
      port: { type: "number", description: "桌面 HTTP 和 WebSocket 端口，默认 47822" },
      allowedOrigins: { type: "array", items: { type: "string" }, description: "额外允许连接的网页来源" },
      maxImageChars: { type: "number" },
      glancePrompt: { type: "string", default: DEFAULT_GLANCE_PROMPT, description: "自动看屏幕的提示词，支持 {app}、{title}、{time}" },
      touchCooldownMs: { type: "number", minimum: 0, default: 45_000, description: "触碰唤醒的最短间隔（毫秒）" },
      pacing: {
        type: "object", description: "连续发送桌面气泡时的停顿",
        properties: {
          enabled: { type: "boolean", default: defaultPacing.enabled },
          baseMs: { type: "number", minimum: 0, default: defaultPacing.baseMs },
          perCharMs: { type: "number", minimum: 0, default: defaultPacing.perCharMs },
          maxMs: { type: "number", minimum: 0, default: defaultPacing.maxMs },
        },
      },
    },
  },
  setup(sofia) {
    const config = sofia.config ?? {}
    const port = config.port ?? 47822
    const maxImage = config.maxImageChars ?? 11_000_000
    const touchCooldownMs = config.touchCooldownMs ?? 45_000
    const server = createServer()
    const chat = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 })
    const events = new WebSocketServer({ noServer: true })
    const clients = new Set<WebSocket>()
    const glanceProviders = new Map<WebSocket, { available: boolean; intervalMinutes: number }>()
    const pendingGlances = new Map<string, { ws: WebSocket; resolve(result: GlanceResult): void; reject(error: Error): void }>()
    const perception = new DesktopPerception()
    const { presence } = perception
    let lastTouchWakeAt = -Infinity
    let capabilities = NO_CAPABILITIES
    let uncuedReplies = 0

    const broadcast = (message: object) => {
      const data = JSON.stringify(message)
      for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data)
    }

    function hasCapabilities(): boolean {
      return capabilities.emotions.length + capabilities.postures.length + capabilities.gestures.length > 0
    }

    function broadcastCue(cue: AvatarCue): void {
      uncuedReplies = 0
      if (cue.emotion) {
        presence.emotion = cue.emotion
        presence.blush = cue.blush ?? false
      } else if (cue.blush !== undefined) presence.blush = cue.blush
      if (cue.posture) presence.posture = cue.posture
      broadcast({ type: "cue", cue })
    }

    let run: ActiveRun | undefined
    let stream: ReturnType<typeof createReply> | undefined
    // Timeline 在 deliver 前已落整条回复。重连窗口的历史只应展示其中已经弹出的部分。
    const drainingReplies = new Map<string, { sent: number }>()
    const activeToolMessages = new Set<DesktopChatItem[]>()
    let silencedOnIdle = false
    let status: "idle" | ActiveRun["status"] = "idle"
    const queue = createBubbleQueue(config.pacing, () => clients.size > 0, updateStatus, broadcastCue)

    function updateStatus(): void {
      if (!queue.pending) drainingReplies.clear()
      const activity = run && !run.stopped ? run.status : "idle"
      const next = queue.pending || stream ? "speaking" : activity
      if (next === status) return
      status = next
      broadcast({ type: "run_state", status, ...(status === "idle" && silencedOnIdle ? { silenced: true } : {}) })
      if (status === "idle") silencedOnIdle = false
    }

    function parseBubbles(paragraphs: string[]) {
      return paragraphs.map(text => parseLeadingCue(text, capabilities, (token) => {
        if (hasCapabilities()) sofia.log.warn(`形象不支持的 Cue：${token}`)
      })).filter(b => b.text || b.cue)
    }

    function enqueueReply(reply: ReturnType<typeof createReply>, paragraphs: string[]): void {
      if (!paragraphs.length) return
      const bubbles = parseBubbles(paragraphs)
      const visible = bubbles.filter(b => b.text).length
      if (run && visible) {
        run.status = "speaking"
        run.spokeInRun = true
        updateStatus()
      }
      // 同一条流的下一段可能在队列刚排空后才到达，仍是连续气泡。
      const continuation = reply.enqueued > 0
      const proactive = run?.desktopSignal?.kind === "internal" || undefined
      reply.enqueued += visible
      void queue.enqueue(bubbles, (message) => {
        reply.sent++
        if (reply === stream && !reply.persisted) reply.preview.push({ ...liveItem(message), proactive })
        broadcast({ type: "reply_end", ...message, proactive })
      }, continuation)
    }

    function trackPersistedReply(reply: ReturnType<typeof createReply>): void {
      if (!run) return
      const [entry] = sofia.timeline.query({ runId: run.id, types: ["assistant"], limit: 1 })
      if (entry) drainingReplies.set(entry.id, reply)
    }

    const unsubscribe = sofia.events.subscribe((e) => {
      if (e.type === "session" && !e.skipped) {
        queue.flush()
        uncuedReplies = 0
        broadcast({ type: "session", at: e.at })
        return
      }
      if (e.type === "run_start" && e.run.focusRoom?.id === ROOM.id) {
        run = { id: e.run.id, status: "thinking", spokeInRun: false, stopped: false }
        silencedOnIdle = false
        updateStatus()
        return
      }
      if (!run || e.runId !== run.id) return
      switch (e.type) {
        case "llm_request":
          // 内核已写入这条 assistant，deliver hook 可能仍在等待。
          if (!e.ext && stream) stream.persisted = true
          break
        case "message_start":
          if (e.message.role === "assistant") stream = undefined
          break
        case "message_end":
          // 失败或中止不会进入 deliver，直接丢弃尾段；正常消息交由 deliver（微任务）取走，避免竞态清空导致重复发泡。
          if (e.message.role === "assistant" && (e.message.stopReason === "error" || e.message.stopReason === "aborted")) {
            stream = undefined
            updateStatus()
          }
          // 以本轮实际消费的 Signal 为准，包括说话途中追加进来的 Owner 消息。
          if (e.message.role === "signal") {
            const { source } = e.message.signal
            if (source.room?.id === ROOM.id && run.desktopSignal?.kind !== "room") run.desktopSignal = source
          }
          break
        case "turn_start":
        case "tool_execution_start":
          run.status = "thinking"
          updateStatus()
          break
        case "run_end": {
          stream = undefined
          silencedOnIdle = e.status === "ok" && run.desktopSignal?.kind === "room" && !run.spokeInRun && !run.stopped
          run = undefined
          updateStatus()
          break
        }
      }
    })

    const send = sofia.registerTool({
      name: "send",
      label: "桌面留言",
      description: "向 Owner 的桌面窗口（desktop:direct:main）依次发送 1 到 10 条消息。",
      parameters: {
        type: "object",
        properties: { messages: { type: "array", items: { type: "string" }, description: "每个元素是一条独立的桌面消息" } },
        required: ["messages"], additionalProperties: false,
      },
      execute: async (_id, p: { messages: string[] }, signal) => {
        const bubbles = parseBubbles(p.messages)
        const visible = bubbles.filter(b => b.text).length
        if (!visible) throw new Error("messages 至少需要一条非空正文")
        if (bubbles.length > 10) throw new Error("每次最多发送 10 条消息")
        signal?.throwIfAborted()
        if (run?.stopped) throw new Error("桌面发送已停止")
        if (run) {
          run.spokeInRun = true
          run.status = "speaking"
          updateStatus()
        }
        signal?.addEventListener("abort", queue.clear, { once: true })
        const preview: DesktopChatItem[] = []
        activeToolMessages.add(preview)
        try {
          const messages = await queue.enqueue(bubbles, (message) => {
            preview.push({ ...liveItem(message), proactive: true })
            broadcast({ type: "reply_end", ...message, proactive: true })
          })
          const text = messages.length === visible ? "已发送到桌面" : `已停止发送，发出 ${messages.length} 条`
          return { content: [{ type: "text", text }], details: { room: ROOM.id, messages } }
        } finally {
          activeToolMessages.delete(preview)
          signal?.removeEventListener("abort", queue.clear)
        }
      },
    })

    // 最近一次 hello 提供形象能力。最后一个窗口断开时只撤销形象工具。
    let act: ReturnType<typeof sofia.registerTool> | undefined
    let glance: ReturnType<typeof sofia.registerTool> | undefined
    let capabilityLines: string[] = []
    let glanceLines: string[] = []
    sofia.registerSection("channel:desktop", () => [
      "# 桌面",
      "Owner 的电脑上有你的桌面窗口，对应 Room 是 desktop:direct:main。",
      "在桌面聊天时，想连续发多条消息，在两条之间空一行即可，每一段会单独发成一条气泡。围栏代码块里的空行会保留在代码中。",
      `用 ${send.name}({ messages: ["第一条", "第二条"] }) 可以向 Owner 的桌面窗口依次留言，每次最多 10 条。窗口暂未打开时，Owner 下次打开也能看到。`,
      ...capabilityLines,
      ...glanceLines,
    ].join("\n"))

    function setCapabilities(next: AvatarCapabilities): void {
      act?.unregister()
      act = undefined
      capabilities = next
      capabilityLines = []
      const { emotions, postures, gestures } = next
      if (!hasCapabilities()) return
      act = sofia.registerTool({
        name: "act",
        label: "具身演出",
        description: "用桌面形象的表情、姿态、手势、视线或距离回应 Owner。",
        parameters: {
          type: "object",
          properties: {
            ...(emotions.length && { emotion: { type: "string", enum: emotions } }),
            blush: { type: "boolean" },
            ...(postures.length && { posture: { type: "string", enum: postures } }),
            ...(gestures.length && { gesture: { type: "string", enum: gestures } }),
            gaze: { type: "string", enum: AVATAR_GAZES },
            distance: { type: "string", enum: AVATAR_DISTANCES },
          },
          additionalProperties: false,
        },
        execute: async (_id, cue: AvatarCue) => {
          if (!Object.keys(cue).length) throw new Error("至少需要一项具身演出")
          if (!clients.size) throw new Error("桌面客户端没有连接")
          broadcastCue(cue)
          return { content: [{ type: "text", text: "已在桌面演出" }], details: undefined }
        },
      })
      capabilityLines = [
        `在桌面气泡或 ${send.name} 的留言开头写 [act: ...]，形象会随这条气泡同时演出，标记不会显示给 Owner。例如 ${describeExamples(next)}。`,
        "每次回复至少在第一条气泡写一个符合心情的表情，后面的气泡情绪有转折时再写一个。手势大约每两三次回复用一次，按内容换着用。视线也可以配合，想事情、害羞或心虚时看向别处。",
        "人设里说的不写动作描写，指的是正文文字。[act: ...] 是你真实的身体动作，照常使用。",
        ...(emotions.length ? [`表情：${emotions.join("、")}`] : []),
        ...(postures.length ? [`姿态：${describeMotions(postures)}`] : []),
        ...(gestures.length ? [`手势：${describeMotions(gestures)}`] : []),
        `脸红：blush 或 no_blush；视线：gaze=${AVATAR_GAZES.join("|")}；距离：distance=${AVATAR_DISTANCES.join("|")}。`,
        `只想用身体语言回应，或在关注其他 Room 时想让桌面形象演出，可以调用 ${act.name}，然后只回复 [[NO_REPLY]]。`,
      ]
    }

    function availableGlanceProvider() {
      return [...glanceProviders].find(([ws, provider]) => provider.available && ws.readyState === ws.OPEN)
    }

    function updateGlanceTool(): void {
      const provider = availableGlanceProvider()
      if (!provider) {
        glance?.unregister()
        glance = undefined
        glanceLines = []
        return
      }
      glance ??= sofia.registerTool({
        name: "glance",
        label: "看一眼屏幕",
        description: "看一眼 Owner 此刻的屏幕（鼠标所在的显示器）。",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_id, _params, signal) => {
          const provider = availableGlanceProvider()
          if (!provider) throw new Error("没有可用的屏幕监控连接")
          signal?.throwIfAborted()
          const [ws] = provider
          const id = randomUUID()
          const result = Promise.withResolvers<GlanceResult>()
          const abort = () => result.reject(signal!.reason)
          const timeout = setTimeout(() => result.reject(new Error("看屏幕请求超时")), 15_000)
          pendingGlances.set(id, { ws, resolve: result.resolve, reject: result.reject })
          signal?.addEventListener("abort", abort, { once: true })
          try {
            ws.send(JSON.stringify({ type: "glance_request", id }))
            const content = readGlanceResult(await result.promise)
            return { content, details: undefined }
          } finally {
            clearTimeout(timeout)
            pendingGlances.delete(id)
            signal?.removeEventListener("abort", abort)
          }
        },
      })
      const [, { intervalMinutes }] = provider
      glanceLines = [
        `Owner 开启了屏幕感知：桌面客户端大约每 ${intervalMinutes} 分钟会把 Owner 当前的屏幕发给你；你也可以用 ${glance.name} 主动看一眼。`,
      ]
    }

    function readImage(image: unknown): ChatImage | undefined {
      const { data, mimeType } = (image ?? {}) as { data?: unknown; mimeType?: unknown }
      if (typeof data === "string" && typeof mimeType === "string" && /^image\//.test(mimeType) && data.length <= maxImage) {
        return { data, mimeType }
      }
    }

    function readGlanceResult({ image, app, title, blocked, error }: GlanceResult): Signal["content"] {
      if (typeof error === "string") throw new Error(error)
      if (blocked === true) {
        const frontmost = typeof app === "string" ? `前台应用「${app}」` : "前台应用"
        return [{ type: "text", text: `${frontmost}在 Owner 的不看名单里，没有截图。` }]
      }
      const screenshot = readImage(image)
      if (!screenshot || typeof app !== "string" || typeof title !== "string") throw new Error("屏幕监控客户端返回了无效的截图")
      return [{ type: "text", text: `前台：${app} — ${title}` }, { type: "image", ...screenshot }]
    }

    sofia.on("context", ({ messages }) => {
      const source = run?.desktopSignal
      if (!clients.size || !messages.length || source?.kind === "room" || source?.from === "desktop") return
      const last = messages.findLast(m => m.role === "signal" || m.role === "user")
      if (!last) return
      const note = `[桌面状态：${perception.describe(Date.now())}]`
      const updated = last.role === "signal"
        ? { ...last, signal: { ...last.signal, content: appendState(last.signal.content, note) } }
        : { ...last, content: typeof last.content === "string" ? `${last.content}\n${note}` : appendState(last.content, note) }
      return { messages: messages.with(messages.lastIndexOf(last), updated) }
    })

    sofia.registerChannel({
      debounceMs: 0,
      deliver: async (room, text) => {
        if (room.id !== ROOM.id || run?.stopped) return
        // 入队即返回，下一 Turn 的 deliver 不会被前一 Turn 的停顿挡住。
        const reply = stream ?? createReply()
        if (splitMessages(text).some(paragraph => parseLeadingCue(paragraph, capabilities).cue)) uncuedReplies = 0
        else if (hasCapabilities()) uncuedReplies++
        enqueueReply(reply, stream ? stream.splitter.flush() : splitMessages(text))
        if (reply.sent < reply.enqueued) trackPersistedReply(reply)
        stream = undefined
        updateStatus()
      },
      onDelta: (room, delta) => {
        if (room.id !== ROOM.id || run?.stopped || !delta) return
        stream ??= createReply()
        if (run) run.status = "speaking"
        updateStatus()
        enqueueReply(stream, stream.splitter.push(delta))
      },
      onRunError: (room, error) => {
        if (room.id !== ROOM.id) return
        stream = undefined
        broadcast({ type: "error", message: error.message })
        updateStatus()
      },
    })

    function sendHistory(ws: WebSocket, limit: number, beforeSeq?: number): void {
      // 首屏也包含已经弹出、尚未随 assistant 或工具结果写入 Timeline 的气泡。
      if (stream?.persisted) trackPersistedReply(stream)
      const live: DesktopChatItem[] = []
      if (beforeSeq === undefined) {
        if (stream && !stream.persisted) live.push(...stream.preview)
        for (const messages of activeToolMessages) live.push(...messages)
      }
      const page = readHistory(sofia, Math.max(1, limit - live.length), beforeSeq, drainingReplies)
      page.items.push(...live)
      ws.send(JSON.stringify({ type: "history", ...page, reset: beforeSeq === undefined }))
    }

    function readPresence(value: unknown): void {
      if (!value || typeof value !== "object") return
      const p = value as Record<string, unknown>
      if (isOneOf(PRESENCE_MODES, p.mode)) presence.mode = p.mode
      for (const key of ["posture", "emotion"] as const) {
        const name = p[key]
        if (isName(name)) presence[key] = name
      }
      if (typeof p.blush === "boolean") presence.blush = p.blush
      if (typeof p.dnd === "boolean") presence.dnd = p.dnd
    }

    function say(text: string, images: ChatImage[], clientId?: string, at = Date.now(), extraNote?: string): void {
      if (!text && images.length === 0) return
      const id = randomUUID()
      const item: DesktopChatItem = { seq: 0, id, role: "me", text, ...(images.length ? { images } : {}), at }
      broadcast({ type: "user_message", item, ...(clientId !== undefined ? { clientId } : {}) })
      const content: Signal["content"] = []
      if (text) content.push({ type: "text", text })
      for (const image of images) content.push({ type: "image", ...image })
      // sender 恒为 Owner，握手时已检查本机 Host 与 Origin。
      const notes = clients.size ? [`桌面形象：${perception.describe(at, true)}`] : []
      if (hasCapabilities() && uncuedReplies >= UNCUED_REPLY_LIMIT) {
        uncuedReplies = 0
        notes.push("你最近几条桌面回复都没有带 [act: ...]，形象一直没动。这次记得配上表情或手势。")
      }
      if (extraNote) notes.push(extraNote)
      sofia.signal({
        id, at, source: { kind: "room", room: ROOM, sender: { id: "owner", name: "Owner", isOwner: true } },
        priority: "high", content, notes: notes.length ? notes : undefined,
      })
    }

    function removeChatWindow(ws: WebSocket): void {
      if (clients.delete(ws) && clients.size === 0) {
        queue.flush()
        setCapabilities(NO_CAPABILITIES)
      }
    }

    function onMessage(ws: WebSocket, raw: string): void {
      let message: ClientMessage
      try {
        message = JSON.parse(raw)
      } catch {
        return ws.send(JSON.stringify({ type: "error", message: "invalid JSON" }))
      }
      switch (message?.type) {
        case "hello": {
          const caps = message.capabilities
          setCapabilities({
            emotions: names(caps?.emotions),
            postures: names(caps?.postures).filter(name => name.toLowerCase() !== "think"),
            gestures: names(caps?.gestures),
          })
          readPresence(message.presence)
          sendHistory(ws, historyLimit(message.historyLimit))
          ws.send(JSON.stringify({ type: "run_state", status }))
          return
        }
        case "presence":
          return readPresence(message)
        case "touch": {
          const { zone, kind } = message
          if (!isOneOf(TOUCH_ZONES, zone) || !isOneOf(TOUCH_KINDS, kind)) return
          const count = typeof message.count === "number" && Number.isFinite(message.count)
            ? Math.max(1, Math.min(20, Math.trunc(message.count))) : 1
          const at = Date.now()
          const recentCount = perception.record({ zone, kind, count, at })
          if (!clients.size || presence.dnd || run || sofia.currentRun() || at - lastTouchWakeAt < touchCooldownMs) return
          if (recentCount >= 3 || (kind === "stroke" && count >= 2) || presence.posture === "drowsy" || presence.emotion === "angry") {
            lastTouchWakeAt = at
            const note = perception.describe(at, true)
            sofia.signal({
              source: { kind: "internal", from: "desktop", room: ROOM }, priority: "normal",
              content: [{ type: "text", text: `Owner 刚刚触碰了你。桌面形象：${note}。你可以说话，也可以在 desktop_act 可用时用它回应，然后只回复 [[NO_REPLY]]。` }],
            })
          }
          return
        }
        case "history": {
          const cursor = message.beforeSeq
          const beforeSeq = typeof cursor === "number" && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : undefined
          return sendHistory(ws, historyLimit(message.limit), beforeSeq)
        }
        case "say": {
          const text = typeof message.text === "string" ? message.text.trim() : ""
          const attachments = Array.isArray(message.images) ? message.images.slice(0, 8) : []
          if (text === "/new" && !attachments.length) return sofia.newSession("desktop /new")
          const images: ChatImage[] = []
          for (const image of attachments) {
            const parsed = readImage(image)
            if (parsed) images.push(parsed)
          }
          return say(text, images, typeof message.clientId === "string" ? message.clientId : undefined)
        }
        case "glance_hello": {
          const { available, intervalMinutes } = message
          if (typeof available !== "boolean" || typeof intervalMinutes !== "number" || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return
          removeChatWindow(ws)
          glanceProviders.set(ws, { available, intervalMinutes })
          return updateGlanceTool()
        }
        case "glance": {
          const { source, app, title, at } = message
          const image = readImage(message.image)
          if (!image || typeof app !== "string" || typeof title !== "string" || typeof at !== "number" || !Number.isFinite(at)) return
          if (source === "owner") return say("", [image], undefined, at, `Owner 请你看一眼屏幕（前台：${app} — ${title}）`)
          if (source !== "auto") return
          const values = { app, title, time: formatTime(at) }
          const prompt = (config.glancePrompt ?? DEFAULT_GLANCE_PROMPT).replace(/\{(app|title|time)\}/g, (_, key: keyof typeof values) => values[key])
          sofia.signal({
            at, source: { kind: "internal", from: "desktop", room: ROOM }, priority: "low",
            content: [{ type: "text", text: prompt }, { type: "image", ...image }],
          })
          return
        }
        case "glance_result": {
          if (typeof message.id !== "string") return
          const request = pendingGlances.get(message.id)
          if (request?.ws === ws) request.resolve(message)
          return
        }
        case "new_session":
          return sofia.newSession("desktop button")
        case "stop":
          stream = undefined
          if (run) run.stopped = true
          silencedOnIdle = false
          queue.clear()
          return sofia.abortRun("desktop stop")
        default:
          ws.send(JSON.stringify({ type: "error", message: `unknown message type: ${String((message as any)?.type)}` }))
      }
    }

    let lastStartedRun: RunInfo | undefined
    const unsubscribeEvents = sofia.events.subscribe((event) => {
      if (event.type === "run_start") lastStartedRun = event.run
      if (!events.clients.size || STREAM_SKIPPED.has(event.type)) return
      const data = JSON.stringify(event, withoutImages)
      for (const ws of events.clients) if (ws.readyState === ws.OPEN) ws.send(data)
    })

    const allowedOrigins = [...(config.allowedOrigins ?? [])]
    if (process.env.SOFIA_DESKTOP_DEV_ORIGIN) allowedOrigins.push(process.env.SOFIA_DESKTOP_DEV_ORIGIN)
    const trusted = (req: IncomingMessage) => isTrustedRequest(req, allowedOrigins)
    server.on("upgrade", (req, socket, head) => {
      const path = URL.parse(req.url ?? "/", "http://localhost")?.pathname
      const wss = path === "/" ? chat : path === "/api/events" ? events : undefined
      if (!wss || !trusted(req)) return socket.destroy()
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => {})
        wss.emit("connection", ws, req)
      })
    })
    chat.on("connection", (ws) => {
      clients.add(ws)
      ws.on("message", (data, isBinary) => {
        if (isBinary) return
        try {
          onMessage(ws, data.toString())
        } catch (e) {
          sofia.log.error(`desktop message failed: ${e instanceof Error ? e.message : String(e)}`)
          ws.send(JSON.stringify({ type: "error", message: "处理桌面消息失败" }))
        }
      })
      ws.on("close", () => {
        removeChatWindow(ws)
        if (glanceProviders.delete(ws)) updateGlanceTool()
        for (const request of pendingGlances.values()) {
          if (request.ws === ws) request.reject(new Error("屏幕监控连接已断开"))
        }
      })
    })

    sofia.on("start", async () => {
      const panels = new Panels(sofia.host.contributions("panel"), sofia.home, sofia.log.warn)
      server.on("request", createHttpHandler(sofia, panels, () => lastStartedRun, trusted))
      await new Promise<void>((resolve) => {
        server.once("error", (e) => {
          sofia.log.error(`cannot listen on 127.0.0.1:${port}: ${e.message}`)
          resolve()
        })
        server.listen(port, "127.0.0.1", () => {
          sofia.log.info(`listening on http://127.0.0.1:${(server.address() as AddressInfo).port}`)
          resolve()
        })
      })
    })

    sofia.on("shutdown", async () => {
      unsubscribe()
      unsubscribeEvents()
      stream = undefined
      queue.clear()
      for (const wss of [chat, events]) {
        wss.close()
        for (const ws of wss.clients) ws.terminate()
      }
      if (server.listening) await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    })
  },
})
