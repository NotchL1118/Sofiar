/**
 * ext-desktop：桌面聊天、管理接口与 Panel 共用一个本地端口（docs/architecture.md §10.5、§10.8）。
 */
import { randomUUID } from "node:crypto"
import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { defineExtension, type RunInfo, type Signal } from "@sofia/core"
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

export interface DesktopConfig {
  /** 默认 47822 */
  port?: number
  /** 除 file:// 和本机同源请求外允许的网页来源，如开发服务器 http://localhost:5173 */
  allowedOrigins?: string[]
  /** 单张图片 base64 的上限（字符数），默认约 8MB */
  maxImageChars?: number
  pacing?: DesktopPacing
  touchCooldownMs?: number
}

type ClientMessage =
  | { type: "hello"; capabilities?: { emotions?: unknown; postures?: unknown; gestures?: unknown }; presence?: unknown; historyLimit?: unknown }
  | { type: "presence"; mode?: unknown; posture?: unknown; emotion?: unknown; blush?: unknown; dnd?: unknown }
  | { type: "touch"; zone?: unknown; kind?: unknown; count?: unknown }
  | { type: "history"; beforeSeq?: unknown; limit?: unknown }
  | { type: "say"; text?: unknown; images?: unknown; clientId?: unknown }
  | { type: "stop" }
  | { type: "new_session" }

type ActiveRun = {
  id: string
  status: "thinking" | "speaking"
  desktopSignal?: "owner" | "touch"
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
    const clients = chat.clients
    const perception = new DesktopPerception()
    const { presence } = perception
    let lastTouchWakeAt = -Infinity
    let capabilities = NO_CAPABILITIES

    const broadcast = (message: object) => {
      const data = JSON.stringify(message)
      for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data)
    }

    function broadcastCue(cue: AvatarCue): void {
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
      return paragraphs.map(text => parseLeadingCue(text, capabilities)).filter(b => b.text || b.cue)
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
      reply.enqueued += visible
      void queue.enqueue(bubbles, (message) => {
        reply.sent++
        if (reply === stream && !reply.persisted) reply.preview.push(liveItem(message))
        broadcast({ type: "reply_end", ...message })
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
            if (source.kind === "room" && source.room.id === ROOM.id) run.desktopSignal = "owner"
            else if (source.kind === "internal" && source.from === "desktop") run.desktopSignal ??= "touch"
          }
          break
        case "turn_start":
        case "tool_execution_start":
          run.status = "thinking"
          updateStatus()
          break
        case "run_end": {
          stream = undefined
          silencedOnIdle = e.status === "ok" && run.desktopSignal === "owner" && !run.spokeInRun && !run.stopped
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
    let capabilityLines: string[] = []
    sofia.registerSection("channel:desktop", () => [
      "# 桌面",
      "Owner 的电脑上有你的桌面窗口，对应 Room 是 desktop:direct:main。",
      "在桌面聊天时，想连续发多条消息，在两条之间空一行即可，每一段会单独发成一条气泡。围栏代码块里的空行会保留在代码中。",
      `用 ${send.name}({ messages: ["第一条", "第二条"] }) 可以向 Owner 的桌面窗口依次留言，每次最多 10 条。窗口暂未打开时，Owner 下次打开也能看到。`,
      ...capabilityLines,
    ].join("\n"))

    function setCapabilities(next: AvatarCapabilities): void {
      act?.unregister()
      act = undefined
      capabilities = next
      capabilityLines = []
      const { emotions, postures, gestures } = next
      if (!emotions.length && !postures.length && !gestures.length) return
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
      const example = [emotions[0], "blush", gestures[0], "gaze=away"].filter(Boolean).join(", ")
      capabilityLines = [
        `在任一桌面气泡或 ${send.name} 的留言开头写 [act: ...]，形象会随这条气泡同时演出。例如 [act: ${example}]。`,
        ...([["表情", emotions], ["姿态", postures], ["手势", gestures]] as const).flatMap(([label, options]) =>
          options.length ? [`${label}：${options.join("、")}`] : []),
        `脸红：blush 或 no_blush；视线：gaze=${AVATAR_GAZES.join("|")}；距离：distance=${AVATAR_DISTANCES.join("|")}。`,
        `只想用身体语言回应，或在关注其他 Room 时想让桌面形象演出，可以调用 ${act.name}，然后只回复 [[NO_REPLY]]。`,
      ]
    }

    sofia.on("context", ({ messages }) => {
      if (!clients.size || !messages.length || run?.desktopSignal) return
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
          setCapabilities({ emotions: names(caps?.emotions), postures: names(caps?.postures), gestures: names(caps?.gestures) })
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
          const images: NonNullable<DesktopChatItem["images"]> = []
          const text = typeof message.text === "string" ? message.text.trim() : ""
          const attachments = Array.isArray(message.images) ? message.images.slice(0, 8) : []
          if (text === "/new" && !attachments.length) return sofia.newSession("desktop /new")
          for (const image of attachments) {
            const { data, mimeType } = (image ?? {}) as { data?: unknown; mimeType?: unknown }
            if (typeof data === "string" && typeof mimeType === "string" && /^image\//.test(mimeType) && data.length <= maxImage) {
              images.push({ data, mimeType })
            }
          }
          if (!text && images.length === 0) return
          const id = randomUUID()
          const at = Date.now()
          const item: DesktopChatItem = { seq: 0, id, role: "me", text, ...(images.length ? { images } : {}), at }
          broadcast({ type: "user_message", item, ...(typeof message.clientId === "string" ? { clientId: message.clientId } : {}) })
          const content: Signal["content"] = []
          if (text) content.push({ type: "text", text })
          for (const image of images) content.push({ type: "image", ...image })
          // sender 恒为 Owner，握手时已检查本机 Host 与 Origin。
          const note = clients.size ? `桌面形象：${perception.describe(at, true)}` : undefined
          sofia.signal({
            id, at, source: { kind: "room", room: ROOM, sender: { id: "owner", name: "Owner", isOwner: true } },
            priority: "high", content, notes: note ? [note] : undefined,
          })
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
        if (clients.size === 0) {
          queue.flush()
          setCapabilities(NO_CAPABILITIES)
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
