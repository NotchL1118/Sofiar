import { fauxAssistantMessage } from "@earendil-works/pi-ai"
import { expect, it, vi } from "vitest"
import { defineExtension, estimateContextTokens, estimateMessageTokens, Timeline } from "../src/index.ts"
import { fakeChannel, room, say, setup, userText } from "./harness.ts"

it("从较新的 Session 检查点重建，丢掉旧摘要、近期原文和用量", () => {
  const timeline = new Timeline(":memory:")
  try {
    const old = timeline.append({ type: "assistant", data: fauxAssistantMessage("旧原文") })
    timeline.append({ type: "compaction", data: { summary: "旧摘要", firstKeptSeq: old.seq, tokensBefore: 1000 } })
    timeline.append({ type: "system", data: { role: "system", content: "旧检查点", timestamp: 0 } })
    const reply = fauxAssistantMessage("旧回复")
    reply.usage.totalTokens = 9000
    timeline.append({ type: "assistant", data: reply })
    timeline.append({ type: "session", data: {} })
    const checkpoint = { role: "system", content: "新检查点", timestamp: 1 } as const
    timeline.append({ type: "system", data: checkpoint })
    const fresh = timeline.loadContext()
    expect(fresh.messages).toEqual([checkpoint])
    expect(fresh.previousSummary).toBeUndefined()
    expect(estimateContextTokens(fresh.messages, fresh.usageStartIndex)).toBe(estimateMessageTokens(checkpoint))

    const answer = fauxAssistantMessage("新回复")
    answer.usage.totalTokens = 71
    const kept = timeline.append({ type: "assistant", data: answer })
    for (const stopReason of ["error", "aborted"] as const) {
      timeline.append({ type: "assistant", data: fauxAssistantMessage("失败", { stopReason }) })
    }
    const patch = { role: "system", sections: { persona: "补丁" }, content: "", timestamp: 2 } as const
    timeline.append({ type: "system", data: patch })
    const ctx = timeline.loadContext()
    expect(ctx.messages).toEqual([checkpoint, answer, patch])
    expect(ctx.entries).toEqual([kept])
    expect(estimateContextTokens(ctx.messages, ctx.usageStartIndex)).toBe(71 + estimateMessageTokens(patch))
  } finally {
    timeline.close()
  }
})

it("Session 之后的压缩只总结和保留本次 Session 的条目", async () => {
  const ch = fakeChannel()
  const summarize = vi.fn(() => ({ summary: "本次摘要" }))
  const ext = defineExtension({ name: "compaction", setup: (s) => void s.on("before_compact", summarize) })
  const t = setup({ extensions: [ext, ch.ext], config: { compaction: { keepRecentTokens: 1 } } })
  const exchange = async (text: string) => {
    t.reply(`回应${text}`)
    ch.api.signal(say(room("main"), text))
    await t.kernel.whenIdle()
  }
  await t.kernel.start()
  await exchange("旧话题")
  ch.api.newSession()
  await t.kernel.whenIdle()
  const [start] = t.entries(["session"])
  await exchange("新话题一")
  await exchange("新话题二")
  const current = t.entries(["signal", "assistant"]).filter((e) => e.seq > start!.seq)
  ch.api.compact()
  await t.kernel.whenIdle()
  expect(summarize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    entries: current.slice(0, -1), previousSummary: undefined,
  }))
  const ctx = t.kernel.timeline.loadContext()
  expect(ctx.entries).toEqual(current.slice(-1))
  expect(ctx.previousSummary).toBe("本次摘要")
  await exchange("继续")
  const request = t.requests.at(-1)!
  expect(userText(request)).toContain("<summary>\n本次摘要\n</summary>")
  expect(request.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"])
  await t.kernel.stop()
})
