import { existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai"
import type { RoomRef, Signal, SofiaAPI, TimelineEntry } from "@sofia/core"
import { stripLeadingCues } from "./cue.ts"
import { splitMessages } from "./split.ts"

export const ROOM: RoomRef = { channel: "desktop", id: "desktop:direct:main", label: "桌面", kind: "direct" }

export interface DesktopChatItem {
  seq: number
  id: string
  role: "me" | "her" | "session"
  text: string
  images?: { data: string; mimeType: string }[]
  proactive?: true
  at: number
}

type HistorySource = Pick<SofiaAPI, "home" | "timeline">

function project(entry: TimelineEntry, timeline: HistorySource["timeline"]): DesktopChatItem[] {
  const { seq, id, at } = entry
  if (entry.type === "session") return [{ seq, id, at, role: "session", text: "新会话" }]
  if (entry.type === "signal" && entry.room === ROOM.id) {
    const signal = entry.data as Signal
    if (signal.source?.kind !== "room") return []
    const text = signal.content.flatMap((b) => b.type === "text" ? [b.text] : []).join("\n")
    const images = signal.content.flatMap((b) => b.type === "image" ? [{ data: b.data, mimeType: b.mimeType }] : [])
    if (!text.trim() && !images.length) return []
    // Signal 入库时 Timeline 会另发一个条目 ID。保留 Signal ID，窗口才能对齐实时消息。
    return [{ seq, id: signal.id ?? id, at: signal.at ?? at, role: "me", text, ...(images.length ? { images } : {}) }]
  }
  if (entry.type === "assistant" && entry.room === ROOM.id) {
    const msg = entry.data as AssistantMessage
    if (msg.stopReason === "error" || msg.stopReason === "aborted") return []
    const text = msg.content.flatMap((b) => b.type === "text" ? [b.text] : []).join("\n")
    if (text.trim().replace(/^\[+|\]+$/g, "").trim().toUpperCase() === "NO_REPLY") return []
    const paragraphs = splitMessages(text).map((paragraph) => stripLeadingCues(paragraph).trim()).filter(Boolean)
    if (!paragraphs.length) return []
    // Owner 中途加入只影响之后的回复，按该条 assistant 之前已消费的 Signal 判断。
    const signals = entry.runId ? timeline.query({ runId: entry.runId, room: ROOM.id, types: ["signal"] }).filter(s => s.seq < seq) : []
    const proactive = signals.length > 0 && signals.every(s => (s.data as Signal).source.kind === "internal")
    return paragraphs.map((text, index) => ({ seq, id: `${id}#${index}`, at, role: "her", text, ...(proactive && { proactive: true }) }))
  }
  if (entry.type === "toolResult") {
    const msg = entry.data as ToolResultMessage
    if (msg.toolName !== "desktop_send" || msg.isError) return []
    const details = msg.details as { messages?: unknown } | undefined
    if (!Array.isArray(details?.messages)) return []
    const items: DesktopChatItem[] = []
    for (const message of details.messages) {
      if (typeof message?.text !== "string") continue
      const text = stripLeadingCues(message.text).trim()
      if (!text) continue
      items.push({
        seq, id: `${id}#${items.length}`, at: typeof message.at === "number" ? message.at : at,
        role: "her", text, proactive: true,
      })
    }
    return items
  }
  return []
}

type Row = Pick<TimelineEntry, "seq" | "id" | "at" | "type"> & { run_id: string | null; room: string | null; data: string }

type DrainingReplies = ReadonlyMap<string, { sent: number }>

function historyPage(newestFirst: Iterable<TimelineEntry>, timeline: HistorySource["timeline"], limit: number, draining?: DrainingReplies) {
  const groups: DesktopChatItem[][] = []
  let count = 0
  let hasMore = false
  for (const entry of newestFirst) {
    const items = project(entry, timeline)
    const reply = draining?.get(entry.id)
    const group = reply ? items.slice(0, reply.sent) : items
    if (!group.length) continue
    // 游标只能跨 seq 翻页。整组收下，再用下一条可见记录判断能否继续翻页。
    if (count >= limit) {
      hasMore = true
      break
    }
    groups.push(group)
    count += group.length
  }
  return { items: groups.reverse().flat(), hasMore }
}

function* diskEntries(db: DatabaseSync, beforeSeq?: number): Generator<TimelineEntry> {
  // 沿 INTEGER PRIMARY KEY 倒序扫描；按 room/type 走多个索引会先排序整个候选集。
  const select = `SELECT seq, id, at, type, run_id, room, data FROM entries NOT INDEXED
    WHERE ((room = ? AND type IN ('signal', 'assistant')) OR type IN ('toolResult', 'session'))`
  const chunkSize = 200
  const newest = db.prepare(select + " ORDER BY seq DESC LIMIT ?")
  const earlier = db.prepare(select + " AND seq < ? ORDER BY seq DESC LIMIT ?")
  let cursor = beforeSeq
  while (true) {
    const rows = cursor === undefined ? newest.iterate(ROOM.id, chunkSize) : earlier.iterate(ROOM.id, cursor, chunkSize)
    let count = 0
    for (const raw of rows) {
      const row = raw as Row
      cursor = row.seq
      count++
      yield { ...row, runId: row.run_id ?? undefined, room: row.room ?? undefined, data: JSON.parse(row.data) }
    }
    if (count < chunkSize) return
  }
}

export function readHistory(sofia: HistorySource, limit: number, beforeSeq?: number, draining?: DrainingReplies): { items: DesktopChatItem[]; hasMore: boolean } {
  const path = join(sofia.home, "timeline.db")
  if (!existsSync(path)) {
    const entries = sofia.timeline.query({ types: ["signal", "assistant", "toolResult", "session"] })
      .filter((entry) => beforeSeq === undefined || entry.seq < beforeSeq)
    return historyPage(entries.reverse(), sofia.timeline, limit, draining)
  }

  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return historyPage(diskEntries(db, beforeSeq), sofia.timeline, limit, draining)
  } finally {
    db.close()
  }
}
