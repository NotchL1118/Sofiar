export interface TraceRow {
  seq: number
  at: number
  kind: string
  run_id: string | null
  turn: number | null
  room: string | null
  ext: string | null
  ms: number | null
  data: Record<string, any> | null
}

export interface RunSummary {
  id: string
  at: number
  endedAt?: number
  ms?: number
  room: string | null
  status: string
  signals?: number
  error?: string
}

export type TrackId = "input" | "model" | "tool" | "system"

export type StepKind =
  | "system"
  | "signal"
  | "recall"
  | "assistant"
  | "ext_llm"
  | "tool"
  | "delivery"
  | "compaction"
  | "hook"
  | "queue"
  | "error"

export interface LlmUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
  cost: number
}

export interface ToolCallItem {
  id?: string
  name: string
  arguments?: unknown
}

export interface TrajectoryStep {
  id: string
  seq: number
  kind: StepKind
  track: TrackId
  badge: string
  turn: number | null
  at: number
  startAt: number
  ms: number | null
  title: string
  subtitle?: string
  error: boolean
  secondary: boolean
  ext?: string | null
  model?: string
  provider?: string
  responseModel?: string
  api?: string
  thinkingLevel?: string
  providerThinkingLevel?: string
  stopReason?: string
  usage?: LlmUsage
  contextWindow?: number
  thinking?: string
  text?: string
  toolCalls?: ToolCallItem[]
  toolName?: string
  toolCallId?: string
  args?: unknown
  result?: unknown
  hookEvent?: string
  hookOutcome?: string
  sections?: Record<string, string>
  recallFrom?: string
  recallItems?: string[]
  sender?: string
  room?: string | null
  errorMessage?: string
  raw: TraceRow[]
}

export interface RunStats {
  turns: number
  llmCalls: number
  extLlmCalls: number
  toolCalls: number
  errorCount: number
  durationMs: number | null
  totalTokens: number
  outputTokens: number
  llmDurationMs: number
  tokPerSec: number | null
  cacheHitRate: number | null
  contextPercent: number | null
  totalCost: number
}

export interface RunTrajectory {
  steps: TrajectoryStep[]
  stats: RunStats
  timing: RunTiming
  hookCount: number
  queueCount: number
}

export interface RunTiming {
  startAt: number | null
  durationMs: number | null
  tracks: Record<TrackId, { stepCount: number; timedCount: number; totalMs: number }>
}

export const TRACKS: { id: TrackId; label: string }[] = [
  { id: "input", label: "输入" },
  { id: "model", label: "模型" },
  { id: "tool", label: "工具" },
  { id: "system", label: "系统" },
]

export function recentRuns(rows: TraceRow[]): RunSummary[] {
  const runs = new Map<string, RunSummary>()
  for (const row of rows) {
    if (!row.run_id) continue
    const prior = runs.get(row.run_id)
    const isEnd = row.kind === "run_end"
    const isStart = row.kind === "run_start"
    const startAt = isStart
      ? row.at
      : prior?.at ?? (row.ms != null ? row.at - row.ms : row.at)
    runs.set(row.run_id, {
      id: row.run_id,
      at: startAt,
      endedAt: isEnd ? row.at : prior?.endedAt,
      ms: isEnd ? (row.ms ?? (prior?.at != null ? row.at - prior.at : undefined)) : prior?.ms,
      room: row.room ?? prior?.room ?? null,
      status: typeof row.data?.status === "string" ? row.data.status : prior?.status ?? "进行中",
      signals: typeof row.data?.signals === "number" ? row.data.signals : prior?.signals,
      error: typeof row.data?.error === "string" ? row.data.error : prior?.error,
    })
  }
  return [...runs.values()].sort((a, b) => a.at - b.at)
}

export function groupRunsByDay(runs: RunSummary[]) {
  const groups: { day: string; runs: RunSummary[] }[] = []
  for (const run of runs) {
    const date = new Date(run.at)
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const day = `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`
    const previous = groups.at(-1)
    if (previous?.day === day) previous.runs.push(run)
    else groups.push({ day, runs: [run] })
  }
  return groups
}

function oneLine(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function measuredMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((block: any) => {
      if (typeof block === "string") return block
      if (block?.type === "text" && typeof block.text === "string") return block.text
      if (block?.type === "image") return `[图片 ${block.mimeType ?? ""}]`.trim()
      return ""
    })
    .filter(Boolean)
    .join("\n")
}

function extractThinking(content: unknown): string {
  if (!Array.isArray(content)) return ""
  return content
    .filter((b: any) => b?.type === "thinking" && typeof b.thinking === "string")
    .map((b: any) => b.thinking)
    .join("\n\n")
}

function extractToolCalls(content: unknown): ToolCallItem[] {
  if (!Array.isArray(content)) return []
  return content
    .filter((b: any) => b?.type === "toolCall")
    .map((b: any) => ({
      id: typeof b.id === "string" ? b.id : undefined,
      name: String(b.name ?? "tool"),
      arguments: b.arguments,
    }))
}

function parseUsage(raw: any): LlmUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const input = Number(raw.input ?? 0)
  const output = Number(raw.output ?? 0)
  const cacheRead = Number(raw.cacheRead ?? 0)
  const cacheWrite = Number(raw.cacheWrite ?? 0)
  const total = Number(raw.total ?? raw.totalTokens ?? input + output + cacheRead + cacheWrite)
  const cost = Number(typeof raw.cost === "object" ? raw.cost?.total ?? 0 : raw.cost ?? 0)
  return { input, output, cacheRead, cacheWrite, total, cost }
}

function previewArgs(args: unknown): string {
  if (args == null) return ""
  if (typeof args === "string") return oneLine(args, 72)
  try {
    const str = JSON.stringify(args)
    return str === "{}" ? "" : oneLine(str, 72)
  } catch {
    return ""
  }
}

function previewResult(result: unknown): string {
  if (result == null) return ""
  if (typeof result === "string") return oneLine(result, 120)
  if (typeof result === "object" && "content" in (result as any)) {
    const text = extractText((result as any).content)
    if (text) return oneLine(text, 120)
  }
  try {
    return oneLine(JSON.stringify(result), 120)
  } catch {
    return ""
  }
}

export function buildTrajectory(rows: TraceRow[]): RunTrajectory {
  const steps: TrajectoryStep[] = []
  const toolStartById = new Map<string, TraceRow>()
  const toolStepById = new Map<string, TrajectoryStep>()
  const pendingAssistantByTurn = new Map<number | null, TrajectoryStep>()
  const pendingLlmReqByTurn = new Map<number | null, TrajectoryStep>()
  const consumed = new Set<number>()

  let runStartAt: number | null = null
  let runEndAt: number | null = null
  let runEndMs: number | null = null
  let hasSystemMessage = false

  for (const row of rows) {
    if (row.kind === "run_start") runStartAt = row.at
    if (row.kind === "run_end") {
      runEndAt = row.at
      runEndMs = measuredMs(row.ms)
    }
    if (row.kind === "message_end" && row.data?.message?.role === "system") {
      hasSystemMessage = true
    }
  }

  for (const row of rows) {
    if (consumed.has(row.seq)) continue
    const d = row.data ?? {}

    if (
      row.kind === "run_start" ||
      row.kind === "run_end" ||
      row.kind === "turn_start" ||
      row.kind === "turn_end" ||
      row.kind === "agent_start" ||
      row.kind === "agent_end" ||
      row.kind === "message_start" ||
      row.kind === "bucket_ready"
    ) {
      continue
    }

    // Tool start/end pairing
    if (row.kind === "tool_execution_start") {
      const id = String(d.toolCallId ?? `seq-${row.seq}`)
      toolStartById.set(id, row)
      const toolName = String(d.toolName ?? "tool")
      const argStr = previewArgs(d.args)
      const step: TrajectoryStep = {
        id: `tool-${id}-${row.seq}`,
        seq: row.seq,
        kind: "tool",
        track: "tool",
        badge: "工具",
        turn: row.turn,
        at: row.at,
        startAt: row.at,
        ms: null,
        title: argStr ? `${toolName} ${argStr}` : toolName,
        error: false,
        secondary: false,
        toolName,
        toolCallId: id,
        args: d.args,
        raw: [row],
      }
      toolStepById.set(id, step)
      steps.push(step)
      continue
    }

    if (row.kind === "tool_execution_end") {
      const id = String(d.toolCallId ?? `seq-${row.seq}`)
      const existing = toolStepById.get(id)
      const isError = Boolean(d.isError)
      const resPreview = previewResult(d.result)
      if (existing) {
        existing.at = row.at
        existing.ms = measuredMs(row.ms) ?? measuredMs(row.at - existing.startAt)
        existing.startAt = row.at - (existing.ms ?? 0)
        existing.error = isError
        existing.result = d.result
        if (resPreview) existing.subtitle = resPreview
        existing.raw.push(row)
      } else {
        const toolName = String(d.toolName ?? "tool")
        const startRow = toolStartById.get(id)
        const ms = measuredMs(row.ms)
        const startAt = startRow?.at ?? row.at - (ms ?? 0)
        steps.push({
          id: `tool-${id}-${row.seq}`,
          seq: row.seq,
          kind: "tool",
          track: "tool",
          badge: "工具",
          turn: row.turn,
          at: row.at,
          startAt,
          ms,
          title: toolName,
          subtitle: resPreview || undefined,
          error: isError,
          secondary: false,
          toolName,
          toolCallId: id,
          args: startRow?.data?.args,
          result: d.result,
          raw: startRow ? [startRow, row] : [row],
        })
      }
      continue
    }

    // message_end: system / signal / recall / assistant / toolResult
    if (row.kind === "message_end") {
      const msg = d.message ?? d
      const role = msg?.role

      if (role === "toolResult") continue // already represented by tool_execution_end

      if (role === "system") {
        const sections = msg.sections && typeof msg.sections === "object" ? (msg.sections as Record<string, string>) : undefined
        const sectionNames = sections ? Object.keys(sections) : Array.isArray(d.sections) ? d.sections : []
        const toolsAdded = Array.isArray(msg.toolsAdded) ? msg.toolsAdded.length : Number(d.toolsAdded ?? 0)
        const toolsRemoved = Array.isArray(msg.toolsRemoved) ? msg.toolsRemoved.length : Number(d.toolsRemoved ?? 0)
        const parts: string[] = []
        if (sectionNames.length) parts.push(`Section: ${sectionNames.join(", ")}`)
        if (toolsAdded) parts.push(`+${toolsAdded} 工具`)
        if (toolsRemoved) parts.push(`-${toolsRemoved} 工具`)
        steps.push({
          id: `seq-${row.seq}`,
          seq: row.seq,
          kind: "system",
          track: "input",
          badge: "系统",
          turn: row.turn,
          at: row.at,
          startAt: row.at,
          ms: null,
          title: parts.length ? parts.join(" · ") : "系统上下文更新",
          error: false,
          secondary: false,
          sections,
          raw: [row],
        })
        continue
      }

      if (role === "signal") {
        const sig = msg.signal
        const src = sig?.source ?? {}
        const sender = src.kind === "room" ? src.sender?.name : src.from
        const text = extractText(sig?.content)
        steps.push({
          id: `seq-${row.seq}`,
          seq: row.seq,
          kind: "signal",
          track: "input",
          badge: "Signal",
          turn: row.turn,
          at: row.at,
          startAt: sig?.at ?? row.at,
          ms: null,
          title: text ? oneLine(text, 140) : sender ? `来自 ${sender}` : `Signal ${sig?.id ?? ""}`.trim(),
          subtitle: sender ? `${sender}${src.room?.label ? ` · ${src.room.label}` : ""}` : undefined,
          text: text || undefined,
          sender: sender || undefined,
          room: row.room ?? src.room?.id ?? null,
          error: false,
          secondary: false,
          raw: [row],
        })
        continue
      }

      if (role === "recall") {
        const items = Array.isArray(msg.items) ? msg.items.filter((x: unknown): x is string => typeof x === "string") : []
        const from = typeof msg.from === "string" ? msg.from : undefined
        steps.push({
          id: `seq-${row.seq}`,
          seq: row.seq,
          kind: "recall",
          track: "input",
          badge: "Recall",
          turn: row.turn,
          at: row.at,
          startAt: row.at,
          ms: null,
          title: items.length ? oneLine(items[0]!, 140) : "Recall 记忆注入",
          subtitle: [from, items.length > 1 ? `共 ${items.length} 条` : null].filter(Boolean).join(" · ") || undefined,
          recallFrom: from,
          recallItems: items,
          error: false,
          secondary: false,
          raw: [row],
        })
        continue
      }

      if (role === "assistant") {
        const thinking = extractThinking(msg.content)
        const text = extractText(msg.content)
        const toolCalls = extractToolCalls(msg.content)
        const usage = parseUsage(msg.usage ?? d.usage)
        const ms = measuredMs(row.ms) ?? measuredMs(msg.durationMs)
        const startAt = row.at - (ms ?? 0)
        const isError = msg.stopReason === "error" || Boolean(msg.errorMessage || d.error)
        const provider = nonEmptyString(msg.provider)
        const responseModel = nonEmptyString(msg.responseModel)
        const api = nonEmptyString(msg.api)
        const thinkingLevel = nonEmptyString(msg.thinkingLevel)
        const providerThinkingLevel = nonEmptyString(msg.providerThinkingLevel)
        const preview =
          text ? oneLine(text, 140)
            : thinking ? oneLine(thinking, 140)
              : toolCalls.length ? `（仅工具调用：${toolCalls.map((c) => c.name).join(", ")}）`
                : isError ? oneLine(String(msg.errorMessage ?? d.error ?? "模型调用失败"), 140)
                  : "（空回复）"
        const pendingReq = pendingLlmReqByTurn.get(row.turn)
        if (pendingReq) {
          pendingReq.title = preview
          pendingReq.subtitle = msg.model ? String(msg.model) : pendingReq.subtitle
          pendingReq.error = pendingReq.error || isError
          if (msg.model) pendingReq.model = String(msg.model)
          if (provider) pendingReq.provider = provider
          if (responseModel) pendingReq.responseModel = responseModel
          if (api) pendingReq.api = api
          if (thinkingLevel) pendingReq.thinkingLevel = thinkingLevel
          if (providerThinkingLevel) pendingReq.providerThinkingLevel = providerThinkingLevel
          if (msg.stopReason) pendingReq.stopReason = String(msg.stopReason)
          if (usage && !pendingReq.usage) pendingReq.usage = usage
          if (ms != null && pendingReq.ms == null) {
            pendingReq.ms = ms
            pendingReq.startAt = pendingReq.at - ms
          }
          if (thinking) pendingReq.thinking = thinking
          if (text) pendingReq.text = text
          if (toolCalls.length) pendingReq.toolCalls = toolCalls
          if (msg.errorMessage ?? d.error) pendingReq.errorMessage = msg.errorMessage ?? d.error
          pendingReq.raw.push(row)
          pendingLlmReqByTurn.delete(row.turn)
          continue
        }
        const step: TrajectoryStep = {
          id: `seq-${row.seq}`,
          seq: row.seq,
          kind: "assistant",
          track: "model",
          badge: "助手",
          turn: row.turn,
          at: row.at,
          startAt,
          ms,
          title: preview,
          subtitle: msg.model ? String(msg.model) : undefined,
          error: isError,
          secondary: false,
          model: msg.model ? String(msg.model) : undefined,
          provider,
          responseModel,
          api,
          thinkingLevel,
          providerThinkingLevel,
          stopReason: msg.stopReason ? String(msg.stopReason) : undefined,
          usage,
          thinking: thinking || undefined,
          text: text || undefined,
          toolCalls: toolCalls.length ? toolCalls : undefined,
          errorMessage: msg.errorMessage ?? d.error,
          raw: [row],
        }
        steps.push(step)
        pendingAssistantByTurn.set(row.turn, step)
        continue
      }

      continue
    }

    // llm_request: merge into pending main assistant step, or create ext_llm step
    if (row.kind === "llm_request") {
      const usage = parseUsage(d.usage) ?? (typeof d.tokens === "number" ? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: d.tokens, cost: Number(d.cost ?? 0) } : undefined)
      const contextWindow = typeof d.contextWindow === "number" ? d.contextWindow : undefined
      const msg = d.message
      const ms = measuredMs(row.ms) ?? measuredMs(msg?.durationMs)
      const provider = nonEmptyString(msg?.provider) ?? nonEmptyString(d.provider)
      const responseModel = nonEmptyString(msg?.responseModel) ?? nonEmptyString(d.responseModel)
      const api = nonEmptyString(msg?.api) ?? nonEmptyString(d.api)
      const thinkingLevel = nonEmptyString(msg?.thinkingLevel) ?? nonEmptyString(d.thinkingLevel)
      const providerThinkingLevel = nonEmptyString(msg?.providerThinkingLevel) ?? nonEmptyString(d.providerThinkingLevel)

      if (!row.ext) {
        const pending = pendingAssistantByTurn.get(row.turn)
        if (pending) {
          if (usage) pending.usage = usage
          if (contextWindow !== undefined) pending.contextWindow = contextWindow
          pending.ms = ms ?? pending.ms
          pending.at = row.at
          pending.startAt = row.at - (pending.ms ?? 0)
          if (d.model && !pending.model) pending.model = String(d.model)
          if (provider && !pending.provider) pending.provider = provider
          if (responseModel && !pending.responseModel) pending.responseModel = responseModel
          if (api && !pending.api) pending.api = api
          if (thinkingLevel && !pending.thinkingLevel) pending.thinkingLevel = thinkingLevel
          if (providerThinkingLevel && !pending.providerThinkingLevel) pending.providerThinkingLevel = providerThinkingLevel
          if (d.stopReason && !pending.stopReason) pending.stopReason = String(d.stopReason)
          pending.raw.push(row)
          pendingAssistantByTurn.delete(row.turn)
          continue
        }
      }

      const thinking = msg ? extractThinking(msg.content) : ""
      const text = msg ? extractText(msg.content) : ""
      const startAt = row.at - (ms ?? 0)
      const isError = d.stopReason === "error" || Boolean(msg?.errorMessage)
      const step: TrajectoryStep = {
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: row.ext ? "ext_llm" : "assistant",
        track: "model",
        badge: row.ext ? "扩展模型" : "助手",
        turn: row.turn,
        at: row.at,
        startAt,
        ms,
        title: text
          ? oneLine(text, 140)
          : row.ext
            ? `${row.ext} · ${d.model ?? "LLM"}`
            : String(d.model ?? "LLM 请求"),
        subtitle: row.ext ? `${row.ext} · ${d.model ?? ""}`.replace(/ · $/, "") : d.model ? String(d.model) : undefined,
        error: isError,
        secondary: false,
        ext: row.ext,
        model: d.model ? String(d.model) : undefined,
        provider,
        responseModel,
        api,
        thinkingLevel,
        providerThinkingLevel,
        stopReason: d.stopReason ? String(d.stopReason) : undefined,
        usage,
        contextWindow,
        thinking: thinking || undefined,
        text: text || undefined,
        errorMessage: msg?.errorMessage,
        raw: [row],
      }
      steps.push(step)
      if (!row.ext) pendingLlmReqByTurn.set(row.turn, step)
      continue
    }

    if (row.kind === "llm_retry") {
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "error",
        track: "model",
        badge: "重试",
        turn: row.turn,
        at: row.at,
        startAt: row.at,
        ms: null,
        title: `第 ${d.attempt ?? "?"} 次重试：${oneLine(String(d.error ?? "请求失败"), 110)}`,
        subtitle: typeof d.delayMs === "number" ? `计划等待 ${formatDuration(d.delayMs)}` : undefined,
        error: true,
        secondary: false,
        errorMessage: d.error ? String(d.error) : undefined,
        raw: [row],
      })
      continue
    }

    if (row.kind === "delivery") {
      const ok = d.ok !== false
      const ms = measuredMs(row.ms)
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "delivery",
        track: "system",
        badge: "Delivery",
        turn: row.turn,
        at: row.at,
        startAt: row.at - (ms ?? 0),
        ms,
        title: ok ? `已投递到 ${row.room ?? d.room ?? "Focus Room"}` : `投递失败：${d.error ?? "未知错误"}`,
        room: row.room ?? d.room ?? null,
        error: !ok,
        secondary: false,
        errorMessage: d.error ? String(d.error) : undefined,
        raw: [row],
      })
      continue
    }

    if (row.kind === "compaction") {
      const ok = d.ok !== false
      const ms = measuredMs(row.ms)
      const before = typeof d.tokensBefore === "number" ? d.tokensBefore : null
      const after = typeof d.tokensAfter === "number" ? d.tokensAfter : null
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "compaction",
        track: "system",
        badge: "Compaction",
        turn: row.turn,
        at: row.at,
        startAt: row.at - (ms ?? 0),
        ms,
        title: ok
          ? `压缩完成（${d.reason ?? "auto"}）${before != null && after != null ? `：${formatTokens(before)} → ${formatTokens(after)}` : ""}`
          : `压缩失败：${d.error ?? "未知错误"}`,
        ext: row.ext ?? d.by ?? null,
        error: !ok,
        secondary: false,
        errorMessage: d.error ? String(d.error) : undefined,
        raw: [row],
      })
      continue
    }

    if (row.kind === "section_patch" || row.kind === "tools_patch") {
      if (hasSystemMessage) continue
      const title =
        row.kind === "section_patch"
          ? `Section 更新：${(d.sections ?? []).join(", ")}`
          : `工具变更：+${(d.added ?? []).length} / -${(d.removed ?? []).length}`
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "system",
        track: "input",
        badge: "系统",
        turn: row.turn,
        at: row.at,
        startAt: row.at,
        ms: null,
        title,
        error: false,
        secondary: false,
        raw: [row],
      })
      continue
    }

    if (row.kind === "hook") {
      const hasErr = Boolean(d.error)
      const outcome = typeof d.outcome === "string" ? d.outcome : undefined
      const ms = measuredMs(row.ms)
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "hook",
        track: "system",
        badge: "Hook",
        turn: row.turn,
        at: row.at,
        startAt: row.at - (ms ?? 0),
        ms,
        title: `${row.ext ?? "ext"} · ${d.event ?? "hook"}`,
        subtitle: hasErr ? String(d.error) : outcome,
        ext: row.ext,
        hookEvent: d.event ? String(d.event) : undefined,
        hookOutcome: outcome,
        error: hasErr,
        secondary: !hasErr && !outcome,
        errorMessage: hasErr ? String(d.error) : undefined,
        raw: [row],
      })
      continue
    }

    if (row.kind === "ext_error") {
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "error",
        track: "system",
        badge: "异常",
        turn: row.turn,
        at: row.at,
        startAt: row.at,
        ms: null,
        title: `${row.ext ?? "扩展"}：${oneLine(String(d.error ?? "未知异常"), 120)}`,
        ext: row.ext,
        error: true,
        secondary: false,
        errorMessage: d.error ? String(d.error) : undefined,
        raw: [row],
      })
      continue
    }

    if (row.kind === "steered" || row.kind === "signal_dropped" || row.kind === "run_scheduled" || row.kind === "signal_received") {
      const sig = d.signal
      const text = sig ? extractText(sig.content) : ""
      steps.push({
        id: `seq-${row.seq}`,
        seq: row.seq,
        kind: "queue",
        track: "input",
        badge: row.kind === "steered" ? "Steer" : "调度",
        turn: row.turn,
        at: row.at,
        startAt: row.at,
        ms: null,
        title:
          row.kind === "steered"
            ? text ? `中途插话：${oneLine(text, 120)}` : "中途插话 Signal"
            : row.kind === "signal_dropped"
              ? `Signal 被 ${row.ext ?? d.by ?? "扩展"} 丢弃`
              : row.kind === "run_scheduled"
                ? `调度选中 ${d.chosen ?? ""}${d.reason ? `（${d.reason}）` : ""}`
                : text ? oneLine(text, 120) : "收到 Signal",
        text: text || undefined,
        error: false,
        secondary: row.kind !== "steered",
        raw: [row],
      })
    }
  }

  // Compute Run summary stats
  let maxTurn = 0
  let llmCalls = 0
  let extLlmCalls = 0
  let toolCalls = 0
  let errorCount = 0
  let totalTokens = 0
  let outputTokens = 0
  let llmDurationMs = 0
  let totalInputWithCache = 0
  let totalCacheRead = 0
  let totalCost = 0
  let contextPercent: number | null = null
  let hookCount = 0
  let queueCount = 0
  const timing: RunTiming = {
    // run_end.ms starts at RunInfo.startedAt, just before the run_start event is emitted.
    startAt: runEndAt != null && runEndMs != null ? runEndAt - runEndMs : runStartAt,
    durationMs: runEndMs ?? (runStartAt != null && runEndAt != null ? measuredMs(runEndAt - runStartAt) : null),
    tracks: {
      input: { stepCount: 0, timedCount: 0, totalMs: 0 },
      model: { stepCount: 0, timedCount: 0, totalMs: 0 },
      tool: { stepCount: 0, timedCount: 0, totalMs: 0 },
      system: { stepCount: 0, timedCount: 0, totalMs: 0 },
    },
  }

  for (const step of steps) {
    const track = timing.tracks[step.track]
    track.stepCount++
    if (step.ms != null) {
      track.timedCount++
      track.totalMs += step.ms
    }
    if (step.turn != null && step.turn > maxTurn) maxTurn = step.turn
    if (step.error) errorCount++
    if (step.kind === "hook") hookCount++
    if (step.kind === "queue") queueCount++
    if (step.kind === "tool") toolCalls++
    if (step.kind === "assistant" || step.kind === "ext_llm") {
      llmCalls++
      if (step.kind === "ext_llm") extLlmCalls++
      if (step.usage) {
        totalTokens += step.usage.total
        outputTokens += step.usage.output
        totalCacheRead += step.usage.cacheRead
        totalInputWithCache += step.usage.input + step.usage.cacheRead + step.usage.cacheWrite
        totalCost += step.usage.cost
        if (step.kind === "assistant" && step.contextWindow && step.contextWindow > 0) {
          const promptTokens = step.usage.input + step.usage.cacheRead + step.usage.cacheWrite
          if (promptTokens > 0) {
            contextPercent = Math.min(100, (promptTokens / step.contextWindow) * 100)
          }
        }
      }
      if (step.ms != null && step.ms > 0) {
        llmDurationMs += step.ms
      }
    }
  }

  const firstAt = runStartAt ?? steps[0]?.startAt ?? null
  const lastAt = runEndAt ?? steps.at(-1)?.at ?? null
  const durationMs = runEndMs ?? (firstAt != null && lastAt != null ? Math.max(0, lastAt - firstAt) : null)
  const tokPerSec = outputTokens > 0 && llmDurationMs > 0 ? Math.round(outputTokens / (llmDurationMs / 1000)) : null
  const cacheHitRate = totalInputWithCache > 0 && totalCacheRead > 0 ? Math.round((totalCacheRead / totalInputWithCache) * 100) : null

  return {
    steps,
    timing,
    hookCount,
    queueCount,
    stats: {
      turns: maxTurn || steps.filter((s) => s.kind === "assistant").length,
      llmCalls,
      extLlmCalls,
      toolCalls,
      errorCount,
      durationMs,
      totalTokens,
      outputTokens,
      llmDurationMs,
      tokPerSec,
      cacheHitRate,
      contextPercent,
      totalCost,
    },
  }
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—"
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`
  const m = Math.floor(ms / 60_000)
  const s = Math.round((ms % 60_000) / 1000)
  return `${m}m ${s}s`
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return String(n)
}

export function formatCost(cost: number): string {
  if (cost <= 0) return ""
  if (cost < 0.0001) return `<$0.0001`
  return `$${cost.toFixed(4)}`
}

export function formatModel(provider?: string, model?: string, responseModel?: string): string {
  const base = provider && model ? `${provider} / ${model}` : model || provider || ""
  if (!base) return ""
  return responseModel && responseModel !== model ? `${base} (${responseModel})` : base
}

export function formatThinking(thinkingLevel?: string, providerThinkingLevel?: string): string {
  if (!thinkingLevel && !providerThinkingLevel) return ""
  if (thinkingLevel && providerThinkingLevel && providerThinkingLevel !== thinkingLevel) {
    return `${thinkingLevel} (${providerThinkingLevel})`
  }
  return thinkingLevel || providerThinkingLevel || ""
}

export function matchesStepQuery(step: TrajectoryStep, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    step.badge,
    step.title,
    step.subtitle,
    step.toolName,
    step.model,
    step.provider,
    step.responseModel,
    step.api,
    step.thinkingLevel,
    step.providerThinkingLevel,
    step.ext,
    step.sender,
    step.hookEvent,
    step.text,
    step.thinking,
    step.errorMessage,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
  return hay.includes(q)
}
