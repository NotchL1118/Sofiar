import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { SofiaEvent } from "@sofia/core"
import { assert, expect, it } from "vitest"
import { fakeChannel, room, say, setup } from "../../core/test/harness.ts"
import usage, { queryUsage } from "../src/index.ts"

function usageApp(home: string) {
  const channel = fakeChannel()
  const app = setup({
    home, extensions: [usage, channel.ext],
    faux: { provider: "example", models: [
      { id: "paid", cost: { input: 0, output: 0, cacheRead: 1, cacheWrite: 0 } },
      { id: "custom" },
    ] },
  })
  function request(at: string, fields: Partial<Extract<SofiaEvent, { type: "llm_request" }>> = {}) {
    app.kernel.events.emit({
      type: "llm_request", at: Date.parse(at), model: "shared", tokens: 1, cost: 0, ...fields,
    })
  }
  return { ...app, channel, request }
}

const test = it.extend<{ home: string; app: ReturnType<typeof usageApp> }>({
  home: async ({}, use) => {
    const home = mkdtempSync(join(tmpdir(), "sofia-usage-"))
    try {
      await use(home)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
  app: async ({ home }, use) => {
    const app = usageApp(home)
    await app.kernel.start()
    try {
      await use(app)
    } finally {
      await app.kernel.stop()
    }
  },
})

const zero = {
  requests: 0, failed: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
  cacheWriteTokens: 0, totalTokens: 0, cacheHitRate: null,
}

test("missing usage.db returns an empty report without touching historical data", ({ home }) => {
  writeFileSync(join(home, "trace.db"), "unrelated")
  writeFileSync(join(home, "timeline.db"), "unrelated")
  expect(queryUsage(home)).toEqual({
    hasDb: false, range: "7d",
    summary: { ...zero, unpriced: 0 }, series: [], byModel: [], bySource: [],
  })
  expect(queryUsage(home, { range: "today" })).toMatchObject({ range: "today", hasDb: false })
  expect(existsSync(join(home, "usage.db"))).toBe(false)
})

test("records a main Turn and an Extension complete with the pricing of their respective models", async ({ home, app }) => {
  app.reply("好的")
  app.channel.api.signal(say(room("main"), "你好"))
  await app.kernel.whenIdle()
  app.reply("完成")
  await app.channel.api.complete({ messages: [] }, { model: { provider: "example", id: "custom" } })
  await app.kernel.stop()

  app.request("2025-10-01T00:00:00Z") // subscription ended with shutdown
  const report = queryUsage(home, { range: "all" })
  expect(report).toMatchObject({ hasDb: true, summary: { requests: 2, failed: 0, unpriced: 1 } })
  const db = new DatabaseSync(join(home, "usage.db"), { readOnly: true })
  try {
    const rows = db.prepare("SELECT * FROM llm_usage ORDER BY seq").all()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      run_id: app.of("run_start")[0]!.run.id, turn: 1, ext: null,
      provider: "example", model: "paid", priced: 1, stop_reason: "stop", is_error: 0,
    })
    expect(rows[1]).toMatchObject({ run_id: null, ext: "fake", provider: "example", model: "custom", priced: 0 })
  } finally {
    db.close()
  }
})

test("aggregates failures, legacy events, cache and mixed pricing, separating providers with the same model ID", ({ home, app }) => {
  const at = "2025-03-02T00:00:00Z"
  app.request(at, {
    provider: "a", priced: true, tokens: 999, cost: 999, ms: 21.4,
    usage: { input: 40, output: 15, cacheRead: 50, cacheWrite: 10, total: 115, cost: 1.25 },
  })
  app.request(at, { provider: "a", stopReason: "error", ext: "", tokens: 2 })
  app.request(at, { provider: "b", stopReason: "aborted", ext: "memory", tokens: 100, cost: 1.25 })
  app.request(at, { model: "other", priced: true, tokens: 0, ext: "compaction" })
  app.kernel.events.emit({ type: "llm_retry", attempt: 1, delayMs: 0, error: "busy" })

  const { summary, byModel, bySource, series } = queryUsage(home, { range: "all" })
  expect(summary).toEqual({
    requests: 4, failed: 2, unpriced: 1, costUsd: 2.5, inputTokens: 40, outputTokens: 15,
    cacheReadTokens: 50, cacheWriteTokens: 10, totalTokens: 217, cacheHitRate: 0.5,
  })
  expect(byModel).toMatchObject([
    { provider: "a", model: "shared", requests: 2, failed: 1, priced: 1, unpriced: 1, totalTokens: 117, cacheHitRate: 0.5, costUsd: 1.25 },
    { provider: "b", model: "shared", requests: 1, failed: 1, priced: 1, unpriced: 0, totalTokens: 100, cacheHitRate: null, costUsd: 1.25 },
    { provider: null, model: "other", requests: 1, failed: 0, priced: 1, unpriced: 0, totalTokens: 0, costUsd: 0 },
  ])
  expect(bySource).toEqual([
    { source: "main", requests: 2, failed: 1, totalTokens: 117, costUsd: 1.25 },
    { source: "memory", requests: 1, failed: 1, totalTokens: 100, costUsd: 1.25 },
    { source: "compaction", requests: 1, failed: 0, totalTokens: 0, costUsd: 0 },
  ])
  const { unpriced: _unpriced, ...metrics } = summary
  expect(series).toEqual([{ key: "2025-03-02", label: "03-02", ...metrics }])
})

test("uses local midnight and fills empty hourly and daily buckets, including at month boundaries", ({ home, app }) => {
  const opts = { now: Date.parse("2025-02-01T18:05:00Z"), tzOffsetMin: -480 }
  // In UTC+8 today is Feb 2 at 02:05.
  app.request("2025-01-26T15:59:59.999Z")
  app.request("2025-01-26T16:00:00Z")
  app.request("2025-02-01T15:59:59.999Z")
  app.request("2025-02-01T16:00:00Z")
  app.request("2025-02-01T18:05:00Z")
  const today = queryUsage(home, { ...opts, range: "today" })
  expect(today.series.map((b) => [b.label, b.requests])).toEqual([["00:00", 1], ["01:00", 0], ["02:00", 1]])
  expect(today.series[0]?.key).toBe("2025-02-02T00:00")

  const week = queryUsage(home, opts)
  expect(week.summary.requests).toBe(4)
  expect(week.series.map((b) => b.label)).toEqual(["01-27", "01-28", "01-29", "01-30", "01-31", "02-01", "02-02"])
  expect(week.series.map((b) => b.requests)).toEqual([1, 0, 0, 0, 0, 1, 2])
  expect(week.series[1]).toEqual({ key: "2025-01-28", label: "01-28", ...zero })

  const month = queryUsage(home, { ...opts, range: "30d" })
  expect(month.summary.requests).toBe(5)
  expect(month.series).toHaveLength(30)
  expect(month.series[0]?.label).toBe("01-04")
  const utcMinus8 = queryUsage(home, { ...opts, range: "today", tzOffsetMin: 480 })
  expect(utcMinus8.summary.requests).toBe(3)
  expect(utcMinus8.series[0]?.key).toBe("2025-02-01T00:00")
})

test("uses token-weighted cache rates and keeps requests with unavailable metrics", ({ home, app }) => {
  app.request("2025-01-01T00:00:00Z", {
    tokens: 20, cost: 0.3,
    usage: { input: 20, output: NaN, cacheRead: 0, cacheWrite: 0, total: NaN, cost: NaN },
  })
  app.request("2025-01-02T00:00:00Z", {
    usage: { input: 0, output: 0, cacheRead: 60, cacheWrite: 0, total: 60, cost: 0 },
  })
  const report = queryUsage(home, { range: "all" })
  expect(report.summary).toMatchObject({ requests: 2, outputTokens: 0, totalTokens: 80, costUsd: 0.3, cacheHitRate: 0.75 })
  expect(report.byModel[0]?.cacheHitRate).toBe(0.75)
  expect(report.series.map((bucket) => bucket.cacheHitRate)).toEqual([0, 1])
})

test("all switches from daily to monthly after 31 local days and honors inclusive bounds", ({ home, app }) => {
  const opts = { range: "all", tzOffsetMin: -480 } as const
  expect(queryUsage(home, opts).series).toEqual([])
  app.request("2025-11-30T16:00:00Z") // Dec 1 locally
  app.request("2025-12-31T15:59:59.999Z")
  const days = queryUsage(home, opts).series
  expect(days).toHaveLength(31)
  expect(days[0]?.label).toBe("12-01")
  expect(days[30]?.label).toBe("12-31")

  app.request("2026-02-01T00:00:00Z")
  expect(queryUsage(home, opts).series.map((b) => [b.label, b.requests])).toEqual([
    ["2025-12", 2], ["2026-01", 0], ["2026-02", 1],
  ])
  const point = Date.parse("2025-12-31T15:59:59.999Z")
  const bounded = queryUsage(home, { ...opts, since: point, until: point })
  expect(bounded.series.map((b) => b.key)).toEqual(["2025-12-31"])
  expect(bounded.summary.requests).toBe(1)
})

test("logs one error per consecutive write failure and resumes recording after recovery", ({ app, home }) => {
  const at = "2025-01-01T00:00:00Z"
  const logs = () => app.of("log").filter((e) => e.ext === "usage" && e.level === "error")
  const db = new DatabaseSync(join(home, "usage.db"))
  const rejectWrites = "CREATE TRIGGER reject_write BEFORE INSERT ON llm_usage BEGIN SELECT RAISE(ABORT, 'read-only'); END"
  try {
    db.exec(rejectWrites)
    app.request(at)
    app.request(at)
    expect(logs()).toHaveLength(1)
    db.exec("DROP TRIGGER reject_write")
    app.request(at)
    db.exec(rejectWrites)
    app.request(at)
    expect(logs()).toHaveLength(2)
    expect(queryUsage(home, { range: "all" }).summary.requests).toBe(1)
  } finally {
    db.close()
  }
})

test("Panel report validates its range and applies inclusive bounds and the browser timezone", async ({ app }) => {
  const panel = app.kernel.contributions("panel").find(({ ext }) => ext === "usage")
  const handler = panel?.value.routes?.["GET /report"]
  assert(handler, "usage contributes GET /report")
  const report = async (search = "") => handler({ method: "GET", path: "/report", query: new URLSearchParams(search), body: undefined })
  expect(await report()).toMatchObject({ range: "7d", hasDb: true, summary: { requests: 0 } })
  await expect(report("range=unknown")).rejects.toMatchObject({ status: 400, message: "range must be today, 7d, 30d or all" })

  const midnight = Date.UTC(2026, 3, 11, 16)
  for (const at of [midnight - 1, midnight, midnight + 1]) {
    app.request(new Date(at).toISOString(), { model: "test", tokens: 30, cost: 0.25 })
  }
  expect(await report(`range=all&tzOffsetMin=-480&since=${midnight}&until=${midnight}`)).toMatchObject({
    range: "all", summary: { requests: 1, totalTokens: 30, costUsd: 0.25 },
    series: [{ label: "04-12", requests: 1 }], byModel: [{ model: "test", requests: 1 }], bySource: [{ source: "main" }],
  })
})
