import { existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

export type UsageRange = "today" | "7d" | "30d" | "all"

export interface UsageQueryOptions {
  range?: UsageRange
  /** Inclusive epoch milliseconds, within the selected range. */
  since?: number
  until?: number
  /** Minutes behind UTC, as returned by Date.getTimezoneOffset(). */
  tzOffsetMin?: number
  enabled?: boolean
  now?: number
}

type Totals = {
  requests: number
  failed: number
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  totalTokens: number
}

type WithRate = Totals & { cacheHitRate: number | null }
export type UsageSummary = WithRate & { unpriced: number }
export type UsageBucket = WithRate & { key: string; label: string }
export type UsageByModel = UsageSummary & { provider: string | null; model: string; priced: number }
export type UsageBySource = Pick<Totals, "requests" | "failed" | "totalTokens" | "costUsd"> & { source: string }

export interface UsageReport {
  enabled: boolean
  hasDb: boolean
  range: UsageRange
  summary: UsageSummary
  series: UsageBucket[]
  byModel: UsageByModel[]
  bySource: UsageBySource[]
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ZERO: Totals = {
  requests: 0, failed: 0, costUsd: 0, inputTokens: 0, outputTokens: 0,
  cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0,
}

const TOTALS = `
  COUNT(*) AS requests, TOTAL(is_error) AS failed, TOTAL(cost_usd) AS costUsd,
  TOTAL(input_tokens) AS inputTokens, TOTAL(output_tokens) AS outputTokens,
  TOTAL(cache_read_tokens) AS cacheReadTokens, TOTAL(cache_write_tokens) AS cacheWriteTokens,
  TOTAL(total_tokens) AS totalTokens`
const UNPRICED = "COUNT(*) FILTER (WHERE priced = 0) AS unpriced"
const ROWS = "FROM llm_usage WHERE at BETWEEN ? AND ?"

function withCacheRate<T extends Totals>(row: T) {
  const denominator = row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens
  return { ...row, cacheHitRate: denominator ? row.cacheReadTokens / denominator : null }
}

type Interval = "hour" | "day" | "month"
const keyFormats = { hour: "%Y-%m-%dT%H:00", day: "%Y-%m-%d", month: "%Y-%m" }

const dayStart = (localMs: number) => Math.floor(localMs / DAY) * DAY

/** start/end use local wall time shifted onto the UTC calendar, as in the SQL strftime expression. */
function series(
  db: DatabaseSync, interval: Interval, start: number, end: number,
  offset: number, since: number, until: number,
): UsageBucket[] {
  const rows = db.prepare(`
    SELECT strftime(?, (at - ?) / 1000.0, 'unixepoch') AS key, ${TOTALS}
    ${ROWS} GROUP BY key
  `).all(keyFormats[interval], offset, since, until) as (Totals & { key: string })[]
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const buckets: UsageBucket[] = []
  const cursor = new Date(start)
  if (interval === "month") cursor.setUTCDate(1)
  while (cursor.getTime() <= end) {
    const iso = cursor.toISOString()
    let key: string
    let label: string
    if (interval === "hour") {
      key = iso.slice(0, 16)
      label = key.slice(11)
      cursor.setTime(cursor.getTime() + HOUR)
    } else if (interval === "day") {
      key = iso.slice(0, 10)
      label = key.slice(5)
      cursor.setTime(cursor.getTime() + DAY)
    } else {
      key = label = iso.slice(0, 7)
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    buckets.push({ ...withCacheRate(byKey.get(key) ?? ZERO), key, label })
  }
  return buckets
}

export function queryUsage(home: string, opts: UsageQueryOptions = {}): UsageReport {
  const range = opts.range ?? "7d"
  const path = join(home, "usage.db")
  const report: UsageReport = {
    enabled: Boolean(opts.enabled), hasDb: existsSync(path), range,
    summary: { ...ZERO, cacheHitRate: null, unpriced: 0 }, series: [], byModel: [], bySource: [],
  }
  if (!report.hasDb) return report

  const now = opts.now ?? Date.now()
  const offset = (opts.tzOffsetMin ?? 0) * 60_000
  const today = dayStart(now - offset)
  const days = range === "30d" ? 30 : range === "7d" ? 7 : 1
  const start = today - (days - 1) * DAY
  const since = Math.max(opts.since ?? -Infinity, range === "all" ? Number.MIN_SAFE_INTEGER : start + offset)
  const until = Math.min(opts.until ?? Infinity, range === "all" ? Number.MAX_SAFE_INTEGER : now)

  const db = new DatabaseSync(path, { readOnly: true })
  try {
    // Keep the series, totals and breakdowns on the same WAL snapshot.
    db.exec("BEGIN")
    const { firstAt, lastAt, ...totals } = db.prepare(`
      SELECT MIN(at) AS firstAt, MAX(at) AS lastAt, ${TOTALS}, ${UNPRICED} ${ROWS}
    `).get(since, until) as Totals & { unpriced: number; firstAt: number | null; lastAt: number | null }
    report.summary = withCacheRate(totals)
    const models = db.prepare(`
      SELECT provider, model, ${TOTALS}, ${UNPRICED}, TOTAL(priced) AS priced ${ROWS}
      GROUP BY provider, model ORDER BY costUsd DESC, totalTokens DESC, provider, model
    `).all(since, until) as Omit<UsageByModel, "cacheHitRate">[]
    report.byModel = models.map(withCacheRate)
    report.bySource = db.prepare(`
      SELECT COALESCE(NULLIF(ext, ''), 'main') AS source, COUNT(*) AS requests, TOTAL(is_error) AS failed,
             TOTAL(total_tokens) AS totalTokens, TOTAL(cost_usd) AS costUsd ${ROWS}
      GROUP BY source ORDER BY costUsd DESC, totalTokens DESC, source
    `).all(since, until) as UsageBySource[]

    if (range === "all") {
      if (firstAt !== null && lastAt !== null) {
        const first = dayStart(firstAt - offset)
        const last = dayStart(lastAt - offset)
        const interval = last - first < 31 * DAY ? "day" : "month"
        report.series = series(db, interval, first, last, offset, since, until)
      }
    } else {
      const hourly = range === "today"
      report.series = series(db, hourly ? "hour" : "day", start, hourly ? now - offset : today, offset, since, until)
    }
    return report
  } finally {
    db.close()
  }
}
