import { describe, expect, it, vi } from "vitest"
import { buildTrajectory, formatModel, formatThinking, groupRunsByDay, matchesStepQuery, recentRuns, type TraceRow } from "./trajectory"

function row(seq: number, kind: string, partial: Partial<TraceRow> = {}): TraceRow {
  return {
    seq,
    at: 1000 + seq * 100,
    kind,
    run_id: "run-1",
    turn: 1,
    room: "desktop:main",
    ext: null,
    ms: null,
    data: {},
    ...partial,
  }
}

describe("trace trajectory builder", () => {
  it("sorts runs by start time from earliest to latest", () => {
    const runs = recentRuns([
      row(1, "run_start", { run_id: "run-new", at: 2000, data: { signals: 2 } }),
      row(2, "run_end", { run_id: "run-new", at: 2800, ms: 800, data: { status: "error", error: "boom" } }),
      row(3, "run_end", { run_id: "run-old", at: 3000, ms: 2000, data: { status: "ok" } }),
    ])
    expect(runs.map((r) => r.id)).toEqual(["run-old", "run-new"])
    expect(runs[0]).toMatchObject({ at: 1000, ms: 2000, status: "ok" })
    expect(runs[1]).toMatchObject({ ms: 800, status: "error", error: "boom", signals: 2 })
  })

  it("groups runs by their local start date and keeps each day in chronological order", ({ onTestFinished }) => {
    vi.stubEnv("TZ", "America/Los_Angeles")
    onTestFinished(() => {
      vi.unstubAllEnvs()
    })
    const lateAfternoon = Date.parse("2026-01-01T17:00:00-08:00")
    const beforeMidnight = Date.parse("2026-01-01T23:59:59-08:00")
    const midnight = Date.parse("2026-01-02T00:00:00-08:00")
    const runs = recentRuns([
      row(1, "run_start", { run_id: "afternoon", at: lateAfternoon }),
      row(2, "run_start", { run_id: "overnight", at: beforeMidnight }),
      row(3, "run_start", { run_id: "next-day", at: midnight }),
      row(4, "run_end", { run_id: "overnight", at: midnight + 1000, ms: 2000 }),
    ])
    expect(groupRunsByDay(runs).map(({ day, runs }) => [day, runs.map((run) => run.id)])).toEqual([
      ["2026-01-01", ["afternoon", "overnight"]],
      ["2026-01-02", ["next-day"]],
    ])
  })

  it("pairs assistant + llm_request, tool start + end, and separates ext complete()", () => {
    const t = buildTrajectory([
      row(1, "run_start", { at: 1000, turn: null, data: { signals: 1 } }),
      row(2, "message_end", {
        at: 1020,
        turn: null,
        data: { message: { role: "signal", signal: { id: "s1", at: 1010, source: { kind: "room", sender: { name: "阿洋" }, room: { label: "桌面" } }, content: "看看配置" } } },
      }),
      row(3, "message_end", {
        at: 1500,
        turn: 1,
        ms: 480,
        data: {
          message: {
            role: "assistant",
            provider: "deepseek",
            model: "deepseek-v4",
            responseModel: "deepseek-v4-0324",
            api: "openai-completions",
            thinkingLevel: "high",
            providerThinkingLevel: "xhigh",
            stopReason: "toolUse",
            durationMs: 480,
            content: [
              { type: "thinking", thinking: "先查一下硬件" },
              { type: "toolCall", id: "tc-1", name: "bash", arguments: { cmd: "uname -a" } },
            ],
          },
        },
      }),
      row(4, "llm_request", {
        at: 1501,
        turn: 1,
        ms: 480,
        data: {
          model: "deepseek-v4",
          tokens: 1000,
          cost: 0.002,
          stopReason: "toolUse",
          contextWindow: 100000,
          usage: { input: 200, output: 100, cacheRead: 700, cacheWrite: 0, total: 1000, cost: 0.002 },
        },
      }),
      row(5, "tool_execution_start", { at: 1510, turn: 1, data: { toolCallId: "tc-1", toolName: "bash", args: { cmd: "uname -a" } } }),
      row(6, "tool_execution_end", {
        at: 1540,
        turn: 1,
        ms: 30,
        data: { toolCallId: "tc-1", toolName: "bash", isError: false, result: { content: [{ type: "text", text: "Darwin arm64" }] } },
      }),
      row(7, "llm_request", {
        at: 1700,
        turn: 1,
        ext: "memory-md",
        ms: 150,
        data: {
          model: "deepseek-mini",
          tokens: 300,
          cost: 0.0005,
          stopReason: "stop",
          usage: { input: 250, output: 50, cacheRead: 0, cacheWrite: 0, total: 300, cost: 0.0005 },
          message: { role: "assistant", content: [{ type: "text", text: "已更新记忆" }] },
        },
      }),
      row(8, "hook", { at: 1710, turn: 1, ext: "guard", ms: 4, data: { event: "deliver", outcome: "modified" } }),
      row(9, "hook", { at: 1712, turn: 1, ext: "noop", ms: 1, data: { event: "turn_end" } }),
      row(10, "delivery", { at: 1750, turn: 1, data: { ok: true } }),
      row(11, "run_end", { at: 1800, turn: null, ms: 800, data: { status: "ok" } }),
    ])

    expect(t.steps.map((s) => s.kind)).toEqual(["signal", "assistant", "tool", "ext_llm", "hook", "hook", "delivery"])
    const assistant = t.steps[1]!
    expect(assistant.thinking).toBe("先查一下硬件")
    expect(assistant.contextWindow).toBe(100000)
    expect(assistant.usage?.cacheRead).toBe(700)
    expect(assistant).toMatchObject({
      at: 1501,
      startAt: 1021,
      ms: 480,
      provider: "deepseek",
      model: "deepseek-v4",
      responseModel: "deepseek-v4-0324",
      api: "openai-completions",
      thinkingLevel: "high",
      providerThinkingLevel: "xhigh",
    })
    expect(formatModel(assistant.provider, assistant.model, assistant.responseModel)).toBe("deepseek / deepseek-v4 (deepseek-v4-0324)")
    expect(formatThinking(assistant.thinkingLevel, assistant.providerThinkingLevel)).toBe("high (xhigh)")
    expect(matchesStepQuery(assistant, "xhigh")).toBe(true)
    expect(matchesStepQuery(assistant, "deepseek")).toBe(true)

    const tool = t.steps[2]!
    expect(tool.ms).toBe(30)
    expect(tool.args).toEqual({ cmd: "uname -a" })
    expect(tool.subtitle).toContain("Darwin arm64")

    const extLlm = t.steps[3]!
    expect(extLlm.ext).toBe("memory-md")
    expect(extLlm.text).toBe("已更新记忆")

    // Intervening hook is primary; passive hook is secondary
    expect(t.steps[4]!.secondary).toBe(false)
    expect(t.steps[4]!.hookOutcome).toBe("modified")
    expect(t.steps[5]!.secondary).toBe(true)

    expect(t.stats).toMatchObject({
      turns: 1,
      llmCalls: 2,
      extLlmCalls: 1,
      toolCalls: 1,
      durationMs: 800,
      totalTokens: 1300,
      errorCount: 0,
    })
    expect(t.stats.contextPercent).toBeCloseTo(0.9, 1)
    expect(t.timing).toEqual({
      startAt: 1000,
      durationMs: 800,
      tracks: {
        input: { stepCount: 1, timedCount: 0, totalMs: 0 },
        model: { stepCount: 2, timedCount: 2, totalMs: 630 },
        tool: { stepCount: 1, timedCount: 1, totalMs: 30 },
        system: { stepCount: 3, timedCount: 2, totalMs: 5 },
      },
    })
  })

  it("pairs llm_request arriving before assistant message_end into a single step", () => {
    const t = buildTrajectory([
      row(1, "llm_request", {
        at: 1500,
        turn: 1,
        ms: 688,
        data: {
          model: "deepseek-flash",
          tokens: 500,
          cost: 0.001,
          stopReason: "stop",
          contextWindow: 128000,
          usage: { input: 400, output: 100, cacheRead: 0, cacheWrite: 0, total: 500, cost: 0.001 },
        },
      }),
      row(2, "message_end", {
        at: 1650,
        turn: 1,
        ms: 688,
        data: {
          message: {
            role: "assistant",
            model: "deepseek-flash",
            stopReason: "stop",
            durationMs: 688,
            content: [{ type: "text", text: "嘿，在呢。" }],
          },
        },
      }),
    ])
    expect(t.steps).toHaveLength(1)
    expect(t.steps[0]).toMatchObject({
      kind: "assistant",
      title: "嘿，在呢。",
      model: "deepseek-flash",
      contextWindow: 128000,
      startAt: 812,
      at: 1500,
      ms: 688,
    })
    expect(t.steps[0]!.raw).toHaveLength(2)
  })

  it("keeps retry delays and unmeasured steps distinct from measured zero-duration calls", () => {
    const t = buildTrajectory([
      row(1, "run_start", { at: 1000 }),
      row(2, "llm_retry", { at: 1030, data: { attempt: 1, delayMs: 500 } }),
      row(3, "llm_request", { at: 1040, ms: 0 }),
      row(4, "message_end", { at: 1050, data: { role: "assistant", model: "m" } }),
      row(5, "tool_execution_start", { at: 1070, data: { toolCallId: "pending" } }),
    ])
    expect(t.timing).toEqual({
      startAt: 1000,
      durationMs: null,
      tracks: {
        input: { stepCount: 0, timedCount: 0, totalMs: 0 },
        model: { stepCount: 2, timedCount: 1, totalMs: 0 },
        tool: { stepCount: 1, timedCount: 0, totalMs: 0 },
        system: { stepCount: 0, timedCount: 0, totalMs: 0 },
      },
    })
    expect(t.steps[0]).toMatchObject({ ms: null, subtitle: "计划等待 500 ms" })
  })

  it("derives the Run boundary from run_end and includes work associated with that Run after it ends", () => {
    const t = buildTrajectory([
      row(1, "tool_execution_start", { at: 1030, data: { toolCallId: "legacy" } }),
      row(2, "tool_execution_end", { at: 1080, data: { toolCallId: "legacy" } }),
      row(3, "run_end", { at: 1100, ms: 100 }),
      row(4, "hook", { at: 1300, ms: 200, data: { event: "run_end" } }),
    ])
    expect(t.timing).toMatchObject({
      startAt: 1000,
      durationMs: 100,
      tracks: {
        tool: { totalMs: 50, timedCount: 1 },
        system: { totalMs: 200, timedCount: 1 },
      },
    })
  })
})
