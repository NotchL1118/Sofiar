import { describe, expect, it } from "vitest"
import { assistantMetaOf, filterEntries, formatUsage, groupEntries, indexRunModels, isQuietRun, mergeEntries, pairTools, summaryOf, type TimelineEntry } from "../src/timeline/records"

function entry(seq: number, type: string, runId?: string, data: unknown = {}): TimelineEntry {
  return { seq, id: "id-" + seq, at: seq * 1000, runId, type, data }
}

describe("Timeline ordering", () => {
  it("merges overlapping cursor pages once, using seq even when timestamps disagree", () => {
    const two = entry(2, "signal", "r")
    const three = { ...entry(3, "assistant", "r"), at: 1 }
    const current = [two, three]
    expect(mergeEntries(current, [entry(1, "system"), two]).map(e => e.seq)).toEqual([1, 2, 3])
    expect(current).toEqual([two, three])
  })

  it("keeps standalone records in place and groups adjacent records of each Run", () => {
    const signal = entry(1, "signal", "r1")
    const assistant = entry(2, "assistant", "r1")
    const compaction = entry(3, "compaction")
    const system = entry(4, "system")
    const recall = entry(5, "recall", "r2")
    const notice = entry(6, "notice")
    const continued = entry(7, "assistant", "r2")
    expect(groupEntries([signal, assistant, compaction, system, recall, notice, continued])).toEqual([
      { kind: "run", id: "r1", entries: [signal, assistant] },
      { kind: "entry", entry: compaction },
      { kind: "entry", entry: system },
      { kind: "run", id: "r2", entries: [recall] },
      { kind: "entry", entry: notice },
      { kind: "run", id: "r2", entries: [continued] },
    ])
  })
})

describe("tool calls", () => {
  it("pairs by Run and call id across pages, including out-of-order results and orphaned calls", () => {
    const call = (id: string) => ({ type: "toolCall", id, name: "read", arguments: { file: id + ".md" } })
    const assistant = entry(20, "assistant", "r1", { content: [call("a"), call("b"), call("c")] })
    const result = (seq: number, runId: string, id: string, isError = false) => entry(seq, "toolResult", runId, {
      toolCallId: id, toolName: "read", content: [{ type: "text", text: id }], isError,
    })
    const b = result(21, "r1", "b", true)
    const a = result(23, "r1", "a")
    const otherRun = result(22, "r2", "a")
    const pairs = pairTools(mergeEntries([a, otherRun], [assistant, b]))
    expect(pairs.calls.get(20)?.map(p => p.result?.seq)).toEqual([23, 21, undefined])
    expect(pairs.results.get(21)).toMatchObject({ assistant, call: { id: "b", arguments: { file: "b.md" } }, result: b })
    expect(pairs.results.has(otherRun.seq)).toBe(false)
    expect(pairTools([b]).results.size).toBe(0)
  })
})

describe("Timeline filtering", () => {
  const signal = { ...entry(1, "signal", "r", {
    source: { kind: "room", room: { id: "room-1", label: "Reading" }, sender: { id: "01", name: "Alice", isOwner: true } },
    content: [{ type: "text", text: "Book" }, { type: "image", omitted: 32 }],
    notes: ["arrived late"],
  }), room: "room-1" }
  const assistant = entry(2, "assistant", "r", { content: [{ type: "toolCall", id: "t", name: "readBook", arguments: { file: "chapter.md" } }] })
  const compaction = entry(3, "compaction", undefined, { summary: "brief recap", tokensBefore: 1000 })
  const system = entry(4, "system", "r", { sections: { persona: "Section edit" } })
  const entries = [signal, assistant, compaction, system]
  const runs = { r: { id: "r", focusRoom: "room-1", startedAt: 0 } }
  const defaults = { room: "", types: [], query: "", showSystem: false }

  it.each([
    ["alice", [1]], ["图片", [1]], ["reading", [1]], ["room-1", [1, 2]], ["arrived late", [1]],
    ["READbook", [2]], ["chapter.md", [2]], [" recap ", [3]],
  ] as const)("finds %s across visible entry details", (query, expected) => {
    expect(filterEntries(entries, { ...defaults, query }, runs).map(e => e.seq)).toEqual(expected)
  })

  it("combines the Room, type and system filters", () => {
    expect(filterEntries(entries, { ...defaults, room: "room-1", types: ["assistant", "compaction"] }, runs)).toEqual([assistant])
    expect(filterEntries(entries, { ...defaults, query: "Section edit" }, runs)).toEqual([])
    expect(filterEntries(entries, { ...defaults, query: "Section edit", showSystem: true }, runs)).toEqual([system])
    expect(summaryOf(signal)).toContain("[图片]")
  })

  it("summarizes and filters Session boundaries with and without a recorded reason", () => {
    const earlier = entry(5, "session")
    const later = entry(6, "session", undefined, { reason: "overview" })
    expect(summaryOf(earlier)).toBe("开启新会话")
    expect(summaryOf(later)).toBe("开启新会话 · overview")
    expect(filterEntries([...entries, earlier, later], { ...defaults, types: ["session"] }, runs)).toEqual([earlier, later])
  })

  it("only compacts a Signal followed by the Silence Token without tool calls or errors", () => {
    const quiet = (extra: object[] = [], stopReason = "stop") => entry(2, "assistant", "r", {
      content: [{ type: "text", text: " [[NO_REPLY]] " }, ...extra], stopReason,
    })
    expect(isQuietRun([signal, quiet()])).toBe(true)
    expect(isQuietRun([signal, quiet([{ type: "toolCall", name: "read" }])])).toBe(false)
    expect(isQuietRun([signal, quiet([], "aborted")])).toBe(false)
    expect(isQuietRun([signal, quiet(), compaction])).toBe(false)
  })
})

describe("Timeline model and request metadata", () => {
  it("extracts available assistant request metadata and skips missing fields", () => {
    const full = entry(10, "assistant", "r1", {
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      responseModel: "claude-sonnet-4-5-20250929",
      api: "anthropic-messages",
      thinkingLevel: "medium",
      providerThinkingLevel: "high",
      stopReason: "stop",
      durationMs: 2450,
      usage: { input: 1200, output: 300, cacheRead: 800, cacheWrite: 0, totalTokens: 2300, cost: { total: 0.0123 } },
    })
    const meta = assistantMetaOf(full)
    expect(meta).toEqual({
      model: "anthropic / claude-sonnet-4-5 (claude-sonnet-4-5-20250929)",
      api: "anthropic-messages",
      thinking: "medium (high)",
      stopReason: "stop",
      durationMs: 2450,
      usage: { input: 1200, output: 300, cacheRead: 800, cacheWrite: 0, total: 2300, cost: 0.0123 },
    })
    expect(formatUsage(meta!.usage!)).toBe("2,300 tok（输入 1,200 · 输出 300 · 缓存读 800） · $0.0123")

    const minimal = entry(11, "assistant", "r2", {
      provider: "openai",
      model: "gpt-5",
      responseModel: "gpt-5",
      thinkingLevel: "off",
      providerThinkingLevel: "off",
    })
    expect(assistantMetaOf(minimal)).toEqual({
      model: "openai / gpt-5",
      api: undefined,
      thinking: "off",
      stopReason: undefined,
      durationMs: undefined,
      usage: undefined,
    })

    expect(assistantMetaOf(entry(12, "assistant", "r3", { content: "hi" }))).toBeUndefined()
    expect(assistantMetaOf(entry(13, "signal", "r1", { model: "ignored" }))).toBeUndefined()
  })

  it("indexes each Run's model labels from its assistant entries without duplicates", () => {
    const entries = [
      entry(1, "signal", "r1"),
      entry(2, "assistant", "r1", { provider: "anthropic", model: "claude-sonnet-4-5" }),
      entry(3, "assistant", "r1", { provider: "anthropic", model: "claude-sonnet-4-5" }),
      entry(4, "signal", "r2"),
      entry(5, "assistant", "r3", { model: "local-llama" }),
    ]
    const models = indexRunModels(entries)
    expect(models.get("r1")).toBe("anthropic / claude-sonnet-4-5")
    expect(models.has("r2")).toBe(false)
    expect(models.get("r3")).toBe("local-llama")
  })
})
