/**
 * ext-heartbeat：按 cron 与"Owner 太久没出现"产生 internal Signal（docs/architecture.md §10.6）。
 * 要不要真的开口由她自己决定——提示语里给了 Silence Token 这条退路。
 */
import { defineExtension, formatTime, type RoomRef, type Signal } from "@sofia/core"

export interface HeartbeatConfig {
  /** 空闲提醒间隔，单位小时，支持小数。 */
  idleHours?: number
  /** 5 段 cron 表达式（分 时 日 月 周），本地时区 */
  cron?: string[]
  /** 本地时间 HH:MM-HH:MM，时段内暂停所有心跳。 */
  quietHours?: string
  /** "owner"（默认）：目标为 Owner 最近活跃的私聊 Room；"none"：无目标，不自动投递 */
  target?: "owner" | "none"
  /** 唤醒提示词模板，留空则使用默认模板。 */
  prompt?: string
}

const RANGES: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]

function parseField(field: string, [min, max]: [number, number]): Set<number> | undefined {
  const values = new Set<number>()
  for (const part of field.split(",")) {
    const m = /^(\*|\d+(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!m) return undefined
    const step = m[3] === undefined ? 1 : Number(m[3])
    let from = min
    let to = max
    if (m[1] !== "*") {
      from = Number.parseInt(m[1]!, 10)
      to = m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? max : from
    }
    if (step < 1 || from < min || to > max || from > to) return undefined
    for (let v = from; v <= to; v += step) values.add(v)
  }
  return values
}

/** 解析 5 段 cron，返回"某一分钟是否命中"；表达式非法返回 undefined。 */
export function parseCron(expr: string): ((date: Date) => boolean) | undefined {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) return undefined
  const sets = fields.map((f, i) => parseField(f, RANGES[i]!))
  if (sets.some((s) => !s)) return undefined
  const [minute, hour, dom, month, dow] = sets as Set<number>[]
  if (dow!.has(7)) dow!.add(0)
  const domAny = fields[2] === "*"
  const dowAny = fields[4] === "*"
  return (d) => {
    if (!minute!.has(d.getMinutes()) || !hour!.has(d.getHours()) || !month!.has(d.getMonth() + 1)) return false
    const domHit = dom!.has(d.getDate())
    const dowHit = dow!.has(d.getDay())
    // 标准 cron：日与周都受限时，命中任一即可
    return domAny || dowAny ? domHit && dowHit : domHit || dowHit
  }
}

/** 解析本地免打扰时段，包含起始分钟，不含结束分钟。 */
export function parseQuietHours(expr: string): ((date: Date) => boolean) | undefined {
  const match = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(expr.trim())
  if (!match) return undefined
  const start = Number(match[1]) * 60 + Number(match[2])
  const end = Number(match[3]) * 60 + Number(match[4])
  if (start === end) return undefined
  return (date) => {
    const minute = date.getHours() * 60 + date.getMinutes()
    return start < end ? minute >= start && minute < end : minute >= start || minute < end
  }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DEFAULT_PROMPT = "现在是 {time}，{idle}如果顺着最近聊过的事真有话想说、或冒出想分享的念头，可以自然开口；刚聊完不久或没什么特别想说的，就只回复 [[NO_REPLY]]，不必为了打卡而问候。"

function renderPrompt(template: string, now: number, lastOwnerAt: number | undefined, idleMs: number | undefined): string {
  const elapsedMs = lastOwnerAt === undefined ? 0 : Math.max(0, now - lastOwnerAt)
  const idleMinutes = Math.floor(elapsedMs / MINUTE)
  let idle = ""
  if (lastOwnerAt === undefined) {
    idle = "你还没有和 Owner 说过话。"
  } else if (elapsedMs >= HOUR) {
    idle = `你已经 ${Math.floor(elapsedMs / HOUR)} 小时没和 Owner 说话了。`
  } else if (idleMinutes >= 10 || (idleMinutes >= 1 && idleMs !== undefined && elapsedMs >= idleMs)) {
    idle = `你已经 ${idleMinutes} 分钟没和 Owner 说话了。`
  }
  const values = {
    time: formatTime(now),
    idle,
    idleHours: String(Number((elapsedMs / HOUR).toFixed(1))),
    idleMinutes: String(idleMinutes),
  }
  return template.replace(/\{(time|idle|idleHours|idleMinutes)\}/g, (_, key: keyof typeof values) => values[key])
}

export default defineExtension<HeartbeatConfig>({
  name: "heartbeat",
  configSchema: {
    type: "object",
    properties: {
      idleHours: {
        type: "number",
        title: "空闲提醒间隔（小时）",
        description: "Owner 连续这么久没说话时提醒一次，之后按同样的间隔再提醒。支持小数，如 0.5 表示 30 分钟。留空则不启用空闲提醒。",
      },
      cron: {
        type: "array",
        items: { type: "string" },
        title: "定时提醒（Cron）",
        description: "每项填写一个 5 段 cron 表达式（分 时 日 月 周，本地时区）。例如 0 9 * * * 表示每天 9:00，0 9 * * 1-5 表示工作日 9:00。",
      },
      quietHours: {
        type: "string",
        title: "免打扰时段",
        description: "按本地时区填写 HH:MM-HH:MM，支持跨午夜，如 23:00-08:00。时段内空闲提醒与定时提醒均不触发。",
      },
      target: {
        type: "string",
        title: "发送目标",
        oneOf: [
          { const: "owner", title: "Owner 最近活跃的私聊（自动发送回复）" },
          { const: "none", title: "不指定 Room（仅内部思考，需由她自行调用发送工具）" },
        ],
        description: "默认将回复自动发送到 Owner 最近活跃的私聊。找不到这样的私聊或选择不指定 Room 时，她可以自行调用工具发送消息。",
      },
      prompt: {
        type: "string",
        title: "自定义唤醒提示词",
        xSofia: "textarea",
        examples: [DEFAULT_PROMPT],
        description: "留空使用默认模板。{time} 是当前时间，{idle} 是空闲情况描述，{idleHours} 和 {idleMinutes} 分别是距 Owner 上次说话的小时数和分钟数。建议保留 [[NO_REPLY]]，让她可以选择保持沉默。",
      },
    },
  },
  setup(sofia) {
    const config = sofia.config ?? {}
    const idleMs = config.idleHours && config.idleHours > 0 ? config.idleHours * HOUR : undefined
    const crons = (config.cron ?? []).flatMap((expr) => {
      const match = parseCron(expr)
      if (!match) sofia.log.warn(`ignoring invalid cron expression: ${expr}`)
      return match ? [match] : []
    })
    const isQuiet = config.quietHours === undefined ? undefined : parseQuietHours(config.quietHours)
    if (config.quietHours !== undefined && !isQuiet) sofia.log.warn(`ignoring invalid quietHours: ${config.quietHours}`)
    if (!idleMs && crons.length === 0) return
    const template = config.prompt?.trim() ? config.prompt : DEFAULT_PROMPT

    const isOwner = (s: Signal) => s.source.kind === "room" && s.source.sender.isOwner
    let lastOwnerAt: number | undefined
    let lastFireAt: number | undefined
    let startedAt = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined

    // Owner 说话即刷新空闲计时
    sofia.on("signal", (signal) => {
      if (isOwner(signal)) lastOwnerAt = Math.max(lastOwnerAt ?? 0, signal.at)
    })

    const recentSignals = () => sofia.timeline.query({ types: ["signal"], limit: 200 }).map((e) => e.data as Signal).reverse()

    /** Owner 最近活跃的私聊 Room。 */
    const ownerRoom = (): RoomRef | undefined => {
      if (config.target === "none") return undefined
      for (const s of recentSignals()) {
        if (s.source.kind === "room" && s.source.sender.isOwner && s.source.room.kind === "direct") return s.source.room
      }
      return undefined
    }

    const fire = (now: number) => {
      lastFireAt = now
      const room = ownerRoom()
      sofia.signal({
        source: { kind: "internal", from: sofia.name, ...(room ? { room } : {}) },
        priority: "low",
        content: [{ type: "text", text: renderPrompt(template, now, lastOwnerAt, idleMs) }],
      })
    }

    const tick = () => {
      const now = Date.now()
      const date = new Date(now)
      if (!isQuiet?.(date)) {
        const cronHit = crons.some((match) => match(date))
        const idleSince = Math.max(lastOwnerAt ?? startedAt, lastFireAt ?? 0)
        const idleHit = idleMs !== undefined && now - idleSince >= idleMs
        if (cronHit || idleHit) fire(now)
      }
      schedule()
    }
    /** 对齐到下一个整分钟。 */
    const schedule = () => {
      timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE))
    }

    sofia.on("start", () => {
      startedAt = Date.now()
      for (const s of recentSignals()) {
        if (lastOwnerAt === undefined && isOwner(s)) lastOwnerAt = s.at
        if (lastFireAt === undefined && s.source.kind === "internal" && s.source.from === sofia.name) lastFireAt = s.at
        if (lastOwnerAt !== undefined && lastFireAt !== undefined) break
      }
      schedule()
    })
    sofia.on("shutdown", () => clearTimeout(timer))
  },
})
