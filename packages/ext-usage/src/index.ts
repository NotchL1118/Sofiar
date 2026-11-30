import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { defineExtension } from "@sofia/core"
import type { PanelDef } from "@sofia/panel"
import { queryUsage } from "./query.ts"

export * from "./query.ts"

const SCHEMA = `
CREATE TABLE IF NOT EXISTS llm_usage (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  run_id TEXT,
  turn INTEGER,
  ext TEXT,
  provider TEXT,
  model TEXT NOT NULL,
  priced INTEGER NOT NULL DEFAULT 1,
  stop_reason TEXT,
  is_error INTEGER NOT NULL DEFAULT 0,
  ms INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS llm_usage_at ON llm_usage(at);
`

/** A missing or invalid metric must not discard the whole request. */
function amount(...values: (number | undefined)[]): number {
  return values.find((value) => value !== undefined && Number.isFinite(value) && value >= 0) ?? 0
}

export default defineExtension({
  name: "usage",
  setup(sofia) {
    const db = new DatabaseSync(join(sofia.home, "usage.db"))
    db.exec("PRAGMA journal_mode = WAL")
    db.exec("PRAGMA synchronous = NORMAL")
    db.exec(SCHEMA)
    const insert = db.prepare(`
      INSERT INTO llm_usage (at, run_id, turn, ext, provider, model, priced, stop_reason, is_error, ms,
                             input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, total_tokens, cost_usd)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    sofia.contribute("panel", {
      page: { entry: fileURLToPath(new URL("../dist/panel/index.js", import.meta.url)), title: "用量统计", icon: "bar-chart-3" },
      routes: {
        "GET /report": ({ query }) => {
          const range = query.get("range") ?? "7d"
          if (range !== "today" && range !== "7d" && range !== "30d" && range !== "all") {
            throw Object.assign(new Error("range must be today, 7d, 30d or all"), { status: 400 })
          }
          const num = (key: string) => {
            const value = query.get(key)
            return value && Number.isFinite(Number(value)) ? Number(value) : undefined
          }
          return queryUsage(sofia.home, { range, since: num("since"), until: num("until"), tzOffsetMin: num("tzOffsetMin") })
        },
      },
    } satisfies PanelDef)

    let writing = false
    let failing = false
    const unsubscribe = sofia.events.subscribe((e) => {
      if (e.type !== "llm_request" || writing) return
      writing = true
      try {
        insert.run(
          e.at, e.runId ?? null, e.turn ?? null, e.ext ?? null, e.provider ?? null, e.model,
          Number(e.priced ?? (e.cost > 0)), e.stopReason ?? null,
          Number(e.stopReason === "error" || e.stopReason === "aborted"),
          e.ms !== undefined && Number.isFinite(e.ms) ? Math.round(e.ms) : null,
          amount(e.usage?.input), amount(e.usage?.output), amount(e.usage?.cacheRead), amount(e.usage?.cacheWrite),
          amount(e.usage?.total, e.tokens), amount(e.usage?.cost, e.cost),
        )
        failing = false
      } catch (err) {
        if (!failing) sofia.log.error(`usage write failed: ${err instanceof Error ? err.message : String(err)}`)
        failing = true
      } finally {
        writing = false
      }
    })

    sofia.on("shutdown", () => {
      unsubscribe()
      db.close()
    })
  },
})
