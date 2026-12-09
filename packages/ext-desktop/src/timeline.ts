import { existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { RunInfo, SofiaAPI, TimelineEntry, TimelineQuery } from "@sofia/core"

type EntryRow = Pick<TimelineEntry, "seq" | "id" | "at" | "type"> & {
  run_id: string | null
  room: string | null
  data: string
}

type RunRow = {
  id: string
  focus_room: string | null
  started_at: number
  ended_at: number | null
  status: string | null
}

export interface TimelineImage {
  bytes: Buffer
  mimeType: string
}

function readEntryImage(data: unknown, index: number): TimelineImage | undefined {
  if (!data || typeof data !== "object") return undefined
  const record = data as Record<string, unknown>
  if (!Array.isArray(record.content)) return undefined
  // 无效图片也占一个序号，与工作台按图片块计数的顺序一致。
  const images = record.content.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && (item as Record<string, unknown>).type === "image")
  const block = images[index]
  if (!block || typeof block.data !== "string" ||
    typeof block.mimeType !== "string" || !/^image\/[a-z\d.+-]+$/i.test(block.mimeType)) return undefined
  const bytes = Buffer.from(block.data, "base64")
  if (bytes.length === 0) return undefined
  return { bytes, mimeType: block.mimeType }
}

export function readTimelineImage(sofia: SofiaAPI, seq: number, index: number): TimelineImage | undefined {
  const path = join(sofia.home, "timeline.db")
  let data: unknown
  if (existsSync(path)) {
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      const row = db.prepare("SELECT data FROM entries WHERE seq = ?").get(seq) as Pick<EntryRow, "data"> | undefined
      if (!row) return undefined
      data = JSON.parse(row.data)
    } finally {
      db.close()
    }
  } else {
    const entry = sofia.timeline.query({}).find((e) => e.seq === seq)
    if (!entry) return undefined
    data = entry.data
  }
  return readEntryImage(data, index)
}

export function queryTimelineFromParams(sofia: SofiaAPI, q: URLSearchParams): TimelineEntry[] {
  const num = (name: string) => {
    const value = q.get(name)
    return value && Number.isFinite(Number(value)) ? Number(value) : undefined
  }
  const room = q.get("room")
  const runId = q.get("runId")
  const types = q.get("types")
  const since = num("since")
  const until = num("until")
  const limit = Math.min(Math.max(num("limit") ?? 100, 1), 1000)
  return queryTimeline(sofia, {
    ...(room ? { room } : {}),
    ...(runId ? { runId } : {}),
    ...(types ? { types: types.split(",").filter(Boolean) } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  }, limit, num("beforeSeq"))
}

export function queryTimeline(sofia: SofiaAPI, filters: TimelineQuery, limit: number, beforeSeq?: number): TimelineEntry[] {
  if (beforeSeq === undefined) return sofia.timeline.query({ ...filters, limit })
  const path = join(sofia.home, "timeline.db")
  if (!existsSync(path)) return sofia.timeline.query(filters).filter((entry) => entry.seq < beforeSeq).slice(-limit)

  const where = ["seq < ?"]
  const params: (string | number)[] = [beforeSeq]
  const { since, until, room, runId, types } = filters
  for (const [condition, value] of [["at >= ?", since], ["at <= ?", until], ["room = ?", room], ["run_id = ?", runId]] as const) {
    if (value === undefined) continue
    where.push(condition)
    params.push(value)
  }
  if (types?.length) {
    where.push(`type IN (${types.map(() => "?").join(",")})`)
    params.push(...types)
  }
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db.prepare(`SELECT seq, id, at, type, run_id, room, data FROM entries WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`)
      .all(...params, Math.floor(limit)) as EntryRow[]
    return rows.reverse().map(({ run_id, room, data, ...entry }) => ({
      ...entry,
      ...(run_id === null ? {} : { runId: run_id }),
      ...(room === null ? {} : { room }),
      data: JSON.parse(data),
    }))
  } finally {
    db.close()
  }
}

export function timelineMeta(sofia: SofiaAPI, lastStartedRun?: RunInfo) {
  const path = join(sofia.home, "timeline.db")
  if (!existsSync(path)) {
    const rooms = new Set(sofia.timeline.query({ limit: 1000 }).flatMap((e) => e.room === undefined ? [] : [e.room]))
    const run = sofia.currentRun()
    const runs = run && lastStartedRun?.id === run.id
      ? { [run.id]: { id: run.id, startedAt: lastStartedRun.startedAt, ...(run.focusRoom ? { focusRoom: run.focusRoom.id } : {}) } }
      : {}
    return { rooms: [...rooms].sort(), runs }
  }

  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rooms = db.prepare("SELECT DISTINCT room FROM entries WHERE room IS NOT NULL ORDER BY room ASC").all() as { room: string }[]
    const rows = db.prepare("SELECT * FROM runs ORDER BY started_at DESC LIMIT 500").all() as RunRow[]
    const runs = Object.fromEntries(rows.map((r) => [r.id, {
      id: r.id,
      startedAt: r.started_at,
      ...(r.focus_room === null ? {} : { focusRoom: r.focus_room }),
      ...(r.ended_at === null ? {} : { endedAt: r.ended_at }),
      ...(r.status === null ? {} : { status: r.status }),
    }]))
    return { rooms: rooms.map((r) => r.room), runs }
  } finally {
    db.close()
  }
}
