import { existsSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"

export function queryTrace(path: string, query: URLSearchParams) {
  if (!existsSync(path)) return []
  const num = (key: string) => {
    const value = query.get(key)
    return value && Number.isFinite(Number(value)) ? Number(value) : undefined
  }
  const where: string[] = []
  const params: (string | number)[] = []
  function filter(clause: string, ...values: (string | number)[]) {
    where.push(clause)
    params.push(...values)
  }
  const since = num("since")
  const until = num("until")
  const runId = query.get("runId")
  const kinds = query.get("kinds")
  if (since !== undefined) filter("at >= ?", since)
  if (until !== undefined) filter("at <= ?", until)
  if (runId) filter("run_id = ?", runId)
  if (kinds) {
    const names = kinds.split(",").filter(Boolean)
    filter(`kind IN (${names.map(() => "?").join(",")})`, ...names)
  }
  const limit = Math.min(Math.max(num("limit") ?? 2000, 1), 20000)
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db.prepare(`SELECT * FROM events ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`).all(...params, limit)
    return rows.reverse().map(row => ({ ...row, data: typeof row.data === "string" && row.data ? JSON.parse(row.data) : null }))
  } finally {
    db.close()
  }
}
