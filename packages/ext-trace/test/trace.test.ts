import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai"
import { defineExtension } from "@sofia/core"
import { assert, expect, it } from "vitest"
import { fakeChannel, room, say, setup } from "../../core/test/harness.ts"
import trace from "../src/index.ts"

const main = room("main")
const tools = defineExtension({
  name: "t",
  setup: (s) => {
    s.on("turn_end", () => {})
    s.registerTool({
      name: "echo", label: "echo", description: "echo", parameters: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text", text: "工具的秘密结果" }], details: undefined }),
    })
  },
})

async function run(config: object) {
  const home = mkdtempSync(join(tmpdir(), "sofia-trace-"))
  const ch = fakeChannel()
  const t = setup({ home, extensions: [{ def: trace, config }, tools, ch.ext] })
  await t.kernel.start()
  t.reply(fauxAssistantMessage([fauxToolCall("t_echo", {})], { stopReason: "toolUse" }), "回复里的秘密")
  ch.api.signal(say(main, "消息里的秘密"))
  await t.kernel.whenIdle()
  t.reply("完成")
  await ch.api.complete({ messages: [] })
  const runId = t.of("run_start")[0]!.run.id
  await t.kernel.stop()
  const db = new DatabaseSync(join(home, "trace.db"))
  const rows = db.prepare("SELECT * FROM events ORDER BY seq").all() as any[]
  db.close()
  return { rows, runId }
}

it("把事件流写入 trace.db：默认记录完整消息与工具内容，并附带细分 usage 与 contextWindow", async () => {
  const { rows, runId } = await run({})
  const kinds = rows.map((r) => r.kind)
  for (const kind of ["signal_received", "bucket_ready", "run_scheduled", "run_start", "turn_start", "message_end", "llm_request",
    "tool_execution_start", "tool_execution_end", "turn_end", "delivery", "agent_end", "run_end", "hook", "tools_patch"]) {
    expect(kinds).toContain(kind)
  }
  expect(kinds).not.toContain("message_update")

  const llmRows = rows.filter((r) => r.kind === "llm_request")
  expect(llmRows.map((r) => r.ext)).toEqual([null, null, "fake"])
  const mainLlm = JSON.parse(llmRows[0].data)
  expect(mainLlm.usage).toMatchObject({ input: expect.any(Number), output: expect.any(Number), cacheRead: expect.any(Number), cacheWrite: expect.any(Number) })
  expect(typeof mainLlm.contextWindow).toBe("number")
  const extLlm = JSON.parse(llmRows[2].data)
  expect(extLlm.message?.role).toBe("assistant")

  const inRun = rows.filter((r) => r.run_id === runId)
  expect(inRun.every((r) => r.room === main.id)).toBe(true)
  expect(rows.filter((r) => r.kind === "turn_end").map((r) => r.turn)).toEqual([1, 2])
  const tool = rows.find((r) => r.kind === "tool_execution_end")
  expect(tool).toMatchObject({ turn: 1, run_id: runId })
  expect(typeof tool.ms).toBe("number")
  expect(JSON.parse(tool.data)).toMatchObject({ toolCallId: expect.any(String), toolName: "t_echo", isError: false })
  expect(rows.find((r) => r.kind === "hook")).toMatchObject({ ext: "t", run_id: runId })
  expect(JSON.parse(rows.find((r) => r.kind === "run_end").data)).toEqual({ status: "ok" })

  const all = JSON.stringify(rows)
  for (const secret of ["消息里的秘密", "回复里的秘密", "工具的秘密结果"]) expect(all).toContain(secret)
})

it("recordPayloads: false 时仅记录元信息，不含消息与工具内容", async () => {
  const { rows } = await run({ recordPayloads: false })
  const tool = rows.find((r) => r.kind === "tool_execution_end")
  expect(JSON.parse(tool.data)).toEqual({ toolCallId: expect.any(String), toolName: "t_echo", isError: false })
  expect(JSON.parse(rows.find((r) => r.kind === "signal_received").data)).toMatchObject({ sender: "阿洋", isOwner: true, chars: 6 })
  const extLlm = JSON.parse(rows.filter((r) => r.kind === "llm_request")[2].data)
  expect(extLlm.message).toBeUndefined()
  expect(extLlm.provider).toBeTruthy()
  expect(extLlm.api).toBeTruthy()
  const assistantEnd = JSON.parse(rows.find((r) => r.kind === "message_end" && JSON.parse(r.data).role === "assistant").data)
  expect(assistantEnd).toMatchObject({
    role: "assistant",
    provider: expect.any(String),
    api: expect.any(String),
    thinkingLevel: expect.any(String),
  })
  expect(JSON.stringify(rows)).not.toContain("秘密")
})

it("Panel 事件按 kinds、runId 和起止时间筛选，最近的 limit 条按 seq 升序返回", async () => {
  const t = setup({ extensions: [trace] })
  await t.kernel.start()
  try {
    const panel = t.kernel.contributions("panel").find(({ ext }) => ext === "trace")
    const handler = panel?.value.routes?.["GET /events"]
    assert(handler, "trace contributes GET /events")
    const events = (search: string) => handler({ method: "GET", path: "/events", query: new URLSearchParams(search), body: undefined })
    for (const [id, at] of [["first", 100], ["second", 200]] as const) {
      const run = { id, startedAt: at }
      t.kernel.events.emit({ type: "run_start", at, runId: id, run, signals: 1 })
      t.kernel.events.emit({ type: "log", at: at + 1, runId: id, ext: "test", level: "info", message: id })
      t.kernel.events.emit({ type: "run_end", at: at + 2, runId: id, run, status: "ok" })
    }
    expect(await events("kinds=run_start,run_end")).toMatchObject([
      { kind: "run_start", run_id: "first" }, { kind: "run_end", run_id: "first" },
      { kind: "run_start", run_id: "second" }, { kind: "run_end", run_id: "second" },
    ])
    expect(await events("runId=first&limit=2")).toMatchObject([
      { kind: "log", data: { message: "first" } }, { kind: "run_end", data: { status: "ok" } },
    ])
    expect(await events("kinds=run_start,run_end&since=102&until=200")).toMatchObject([
      { at: 102, kind: "run_end" }, { at: 200, kind: "run_start" },
    ])
    expect(await events("since=99999999999999")).toEqual([])
  } finally {
    await t.kernel.stop()
  }
})
