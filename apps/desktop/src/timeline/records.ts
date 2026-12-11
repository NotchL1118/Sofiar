import type { TimelineEntry } from "@sofia/core"

export type { TimelineEntry } from "@sofia/core"

export interface RunMeta {
  id: string
  startedAt: number
  focusRoom?: string
  endedAt?: number
  status?: string
}

export interface TimelineMeta {
  rooms: string[]
  runs: Record<string, RunMeta>
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : ""
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

export function json(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? ""
}

export function blocks(content: unknown): Record<string, unknown>[] {
  if (typeof content === "string") return [{ type: "text", text: content }]
  return Array.isArray(content) ? content.map(record) : []
}

export function textOf(content: unknown): string {
  return blocks(content).map(block => block.type === "image" ? "[图片]" : str(block.text)).filter(Boolean).join("\n")
}

function summaryOfContent(data: Record<string, unknown>): string {
  const parts = blocks(data.content)
  return [
    textOf(data.content),
    ...parts.filter(block => block.type === "toolCall").map(block => str(block.name) + "(…)"),
    str(data.errorMessage),
  ].filter(Boolean).join(" · ") || (parts.some(block => block.type === "thinking") ? "思考过程" : "")
}

export function summaryOf(entry: TimelineEntry): string {
  const data = record(entry.data)
  switch (entry.type) {
    case "signal": {
      const source = record(data.source)
      const sender = record(source.sender)
      const author = source.kind === "internal" ? str(source.from) : str(sender.name)
      return [author, summaryOfContent(data)].filter(Boolean).join(" · ")
    }
    case "assistant":
    case "user":
      return summaryOfContent(data)
    case "toolResult":
      return [str(data.toolName), textOf(data.content)].filter(Boolean).join(" · ")
    case "recall":
      return strings(data.items).join(" · ")
    case "compaction":
      return str(data.summary)
    case "session":
      return ["开启新会话", str(data.reason)].filter(Boolean).join(" · ")
    case "notice":
      return str(data.text)
    case "system":
      return [...Object.keys(record(data.sections)), ...[data.toolsAdded, data.toolsRemoved].flatMap(tools =>
        Array.isArray(tools) ? tools.map(tool => str(record(tool).name)) : [])].join(" · ") || "系统提示词变更"
    default:
      return json(entry.data)
  }
}

export function mergeEntries(...pages: TimelineEntry[][]): TimelineEntry[] {
  const bySeq = new Map<number, TimelineEntry>()
  for (const page of pages) for (const entry of page) bySeq.set(entry.seq, entry)
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq)
}

export type TimelineGroup =
  | { kind: "run"; id: string; entries: TimelineEntry[] }
  | { kind: "entry"; entry: TimelineEntry }

/** A standalone entry breaks a card so its position on the Timeline stays accurate. */
export function groupEntries(entries: TimelineEntry[]): TimelineGroup[] {
  const groups: TimelineGroup[] = []
  for (const entry of entries) {
    const previous = groups.at(-1)
    if (!entry.runId) groups.push({ kind: "entry", entry })
    else if (previous?.kind === "run" && previous.id === entry.runId) previous.entries.push(entry)
    else groups.push({ kind: "run", id: entry.runId, entries: [entry] })
  }
  return groups
}

export interface ToolPair {
  call: Record<string, unknown>
  assistant: TimelineEntry
  result?: TimelineEntry
}

export interface ToolIndex {
  calls: Map<number, ToolPair[]>
  results: Map<number, ToolPair>
}

/** IDs are local to a Run. Use the loaded records before filtering to preserve both sides of a call. */
export function pairTools(entries: TimelineEntry[]): ToolIndex {
  const pending = new Map<string, ToolPair>()
  const calls = new Map<number, ToolPair[]>()
  const results = new Map<number, ToolPair>()
  for (const entry of entries) {
    const data = record(entry.data)
    if (entry.type === "assistant") {
      const pairs = blocks(data.content).filter(block => block.type === "toolCall").map(call => {
        const pair = { assistant: entry, call }
        if (str(call.id)) pending.set(JSON.stringify([entry.runId, call.id]), pair)
        return pair
      })
      if (pairs.length) calls.set(entry.seq, pairs)
    } else if (entry.type === "toolResult" && str(data.toolCallId)) {
      const key = JSON.stringify([entry.runId, data.toolCallId])
      const pair = pending.get(key)
      if (pair) {
        pair.result = entry
        results.set(entry.seq, pair)
        pending.delete(key)
      }
    }
  }
  return { calls, results }
}

export function roomOf(entry: TimelineEntry, runs: TimelineMeta["runs"]): string | undefined {
  return entry.room ?? (entry.runId ? runs[entry.runId]?.focusRoom : undefined)
}

export interface Filters {
  room: string
  types: string[]
  query: string
  showSystem: boolean
}

export function filterEntries(entries: TimelineEntry[], filters: Filters, runs: TimelineMeta["runs"]): TimelineEntry[] {
  const query = filters.query.trim().toLowerCase()
  return entries.filter(entry => {
    const room = roomOf(entry, runs)
    if (entry.type === "system" && !filters.showSystem) return false
    if (filters.types.length && !filters.types.includes(entry.type)) return false
    if (filters.room && room !== filters.room) return false
    if (!query) return true
    const text = [room, entry.type, entry.runId, entry.seq, summaryOf(entry), JSON.stringify(entry.data)].join(" ")
    return text.toLowerCase().includes(query)
  })
}

export function isQuietRun(entries: TimelineEntry[]): boolean {
  if (entries.length !== 2 || entries[0]?.type !== "signal" || entries[1]?.type !== "assistant") return false
  const data = record(entries[1].data)
  return textOf(data.content).trim() === "[[NO_REPLY]]" && !blocks(data.content).some(block => block.type === "toolCall")
    && data.stopReason !== "aborted" && data.stopReason !== "error"
}

export function duration(ms: number): string {
  const seconds = ms / 1000
  if (seconds < 1) return Math.round(ms) + " ms"
  if (seconds < 60) return seconds.toFixed(1) + " s"
  return Math.floor(seconds / 60) + " min " + Math.floor(seconds % 60) + " s"
}

export interface AssistantUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
  cost: number
}

export interface AssistantMeta {
  model?: string
  api?: string
  thinking?: string
  stopReason?: string
  durationMs?: number
  usage?: AssistantUsage
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function formatModel(provider?: string, model?: string, responseModel?: string): string | undefined {
  const base = provider && model ? `${provider} / ${model}` : model || provider || ""
  if (!base) return undefined
  return responseModel && responseModel !== model ? `${base} (${responseModel})` : base
}

export function formatThinking(thinkingLevel?: string, providerThinkingLevel?: string): string | undefined {
  if (!thinkingLevel && !providerThinkingLevel) return undefined
  if (thinkingLevel && providerThinkingLevel && providerThinkingLevel !== thinkingLevel) {
    return `${thinkingLevel} (${providerThinkingLevel})`
  }
  return thinkingLevel || providerThinkingLevel
}

export function formatCost(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return ""
  return cost < 0.0001 ? "<$0.0001" : `$${cost.toFixed(4)}`
}

export function formatUsage(usage: AssistantUsage): string {
  const parts = [
    `输入 ${usage.input.toLocaleString()}`,
    `输出 ${usage.output.toLocaleString()}`,
  ]
  if (usage.cacheRead > 0) parts.push(`缓存读 ${usage.cacheRead.toLocaleString()}`)
  if (usage.cacheWrite > 0) parts.push(`缓存写 ${usage.cacheWrite.toLocaleString()}`)
  const cost = formatCost(usage.cost)
  return `${usage.total.toLocaleString()} tok（${parts.join(" · ")}）${cost ? ` · ${cost}` : ""}`
}

function parseAssistantUsage(value: unknown): AssistantUsage | undefined {
  const raw = record(value)
  const input = finiteNumber(raw.input)
  const output = finiteNumber(raw.output)
  const cacheRead = finiteNumber(raw.cacheRead)
  const cacheWrite = finiteNumber(raw.cacheWrite)
  const totalTokens = finiteNumber(raw.totalTokens) ?? finiteNumber(raw.total)
  if (input === undefined && output === undefined && cacheRead === undefined && cacheWrite === undefined && totalTokens === undefined) {
    return undefined
  }
  const i = input ?? 0
  const o = output ?? 0
  const cr = cacheRead ?? 0
  const cw = cacheWrite ?? 0
  const total = totalTokens ?? i + o + cr + cw
  const costRaw = raw.cost
  const cost = typeof costRaw === "number" ? (finiteNumber(costRaw) ?? 0) : (finiteNumber(record(costRaw).total) ?? 0)
  return { input: i, output: o, cacheRead: cr, cacheWrite: cw, total, cost }
}

export function assistantMetaOf(entry: TimelineEntry): AssistantMeta | undefined {
  if (entry.type !== "assistant") return undefined
  const data = record(entry.data)
  const model = formatModel(str(data.provider), str(data.model), str(data.responseModel))
  const api = str(data.api) || undefined
  const thinking = formatThinking(str(data.thinkingLevel), str(data.providerThinkingLevel))
  const stopReason = str(data.stopReason) || undefined
  const rawDuration = finiteNumber(data.durationMs)
  const durationMs = rawDuration !== undefined && rawDuration >= 0 ? rawDuration : undefined
  const usage = parseAssistantUsage(data.usage)
  if (!model && !api && !thinking && !stopReason && durationMs === undefined && !usage) return undefined
  return { model, api, thinking, stopReason, durationMs, usage }
}

/** Derive each Run's model label(s) from its loaded `assistant` entries (unfiltered). */
export function indexRunModels(entries: TimelineEntry[]): Map<string, string> {
  const byRun = new Map<string, string[]>()
  for (const entry of entries) {
    if (entry.type !== "assistant" || !entry.runId) continue
    const data = record(entry.data)
    const label = formatModel(str(data.provider), str(data.model), str(data.responseModel))
    if (!label) continue
    const list = byRun.get(entry.runId)
    if (!list) byRun.set(entry.runId, [label])
    else if (!list.includes(label)) list.push(label)
  }
  return new Map([...byRun.entries()].map(([runId, models]) => [runId, models.join(", ")]))
}
