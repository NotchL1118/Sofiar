import { fauxAssistantMessage } from "@earendil-works/pi-ai"
import { expect, it } from "vitest"
import { deferred, fakeChannel, room, say, setup, userText } from "./harness.ts"

it("空闲时开启 Session：先写全量检查点再发事件，只有 system 时跳过", async () => {
  const ch = fakeChannel()
  const t = setup({ extensions: [ch.ext] })
  await t.kernel.start()
  let persona = "原来的人设"
  ch.api.registerSection("persona", ({ reason }) => `${persona}（${reason}）`)
  t.reply("旧回复")
  ch.api.signal(say(room("main"), "旧问题"))
  await t.kernel.whenIdle()

  persona = "新的人设"
  const snapshots: string[][] = []
  t.kernel.events.subscribe(e => {
    if (e.type === "session") snapshots.push(t.entries().map(entry => entry.type))
  })
  ch.api.newSession("换人设")
  await t.kernel.whenIdle()
  const entries = t.entries()
  expect(entries.slice(-2)).toMatchObject([
    { type: "session", data: { reason: "换人设" } },
    { type: "system", data: { sections: { kernel: expect.any(String), persona: "新的人设（rebuild）" } } },
  ])
  ch.api.newSession()
  await t.kernel.whenIdle()
  expect(t.of("session")).toMatchObject([{ reason: "换人设" }, { skipped: true }])
  expect(snapshots).toEqual([entries.map(e => e.type), entries.map(e => e.type)])
  expect(t.entries()).toEqual(entries)
  await t.kernel.stop()
})

it("启动时补写 Session 缺失的检查点，下一轮从该检查点开始", async () => {
  const ch = fakeChannel()
  const t = setup({ extensions: [ch.ext] })
  t.kernel.timeline.append({ type: "notice", data: { text: "旧会话" } })
  t.kernel.timeline.append({ type: "session", data: {} })
  expect(t.kernel.timeline.loadContext().missingCheckpoint).toBe(true)
  await t.kernel.start()
  expect(t.entries().map(e => e.type)).toEqual(["notice", "session", "system"])
  expect(t.kernel.timeline.loadContext().missingCheckpoint).toBe(false)
  t.reply("新回复")
  ch.api.signal(say(room("other"), "新问题"))
  await t.kernel.whenIdle()
  expect(t.requests[0]!.map(m => m.role)).toEqual(["system", "user"])
  expect(userText(t.requests[0]!)).not.toContain("旧会话")
  await t.kernel.stop()
})

it("工作上下文只剩压缩摘要时也能开启 Session", async () => {
  const ch = fakeChannel()
  const t = setup({ extensions: [ch.ext], config: { compaction: { keepRecentTokens: 0 } } })
  await t.kernel.start()
  ch.api.on("before_compact", () => ({ summary: "旧摘要" }))
  t.reply("旧回复")
  ch.api.signal(say(room("main"), "旧问题"))
  await t.kernel.whenIdle()
  for (let i = 0; i < 2; i++) {
    ch.api.compact()
    await t.kernel.whenIdle()
  }
  expect(t.kernel.timeline.loadContext().messages.map(m => m.role)).toEqual(["system", "summary"])
  ch.api.newSession()
  await t.kernel.whenIdle()
  expect(t.kernel.timeline.loadContext().messages.map(m => m.role)).toEqual(["system"])
  await t.kernel.stop()
})

it("运行中请求 Session：同 Room 输入排队，Run 结束后先开启 Session 并丢弃待压缩请求", async () => {
  const ch = fakeChannel()
  const t = setup({ extensions: [ch.ext] })
  await t.kernel.start()
  const started = deferred()
  const finish = deferred()
  t.reply(async () => {
    started.resolve()
    await finish.promise
    return fauxAssistantMessage("上一轮答复")
  }, "下一轮答复")
  const main = room("main")
  ch.api.signal(say(main, "上一轮输入"))
  await started.promise
  ch.api.compact()
  ch.api.newSession()
  const received = deferred()
  t.kernel.events.subscribe(e => { if (e.type === "signal_received") received.resolve() })
  ch.api.signal(say(main, "下一轮输入"))
  await received.promise
  expect(t.of("session")).toHaveLength(0)
  finish.resolve()
  await t.kernel.whenIdle()

  expect(t.of("steered")).toHaveLength(0)
  expect(t.of("compaction")).toHaveLength(0)
  const order = t.events.filter(e => e.type === "run_start" || e.type === "run_end" || e.type === "session")
  expect(order.map(e => e.type)).toEqual(["run_start", "run_end", "session", "run_start", "run_end"])
  expect(t.requests[1]!.map(m => m.role)).toEqual(["system", "user"])
  expect(userText(t.requests[1]!)).toContain("下一轮输入")
  expect(userText(t.requests[1]!)).not.toContain("上一轮输入")
  await t.kernel.stop()
})

it("开启 Session 时 Section provider 出错，检查点沿用现值", async () => {
  const ch = fakeChannel()
  const t = setup({ extensions: [ch.ext] })
  await t.kernel.start()
  let broken = false
  ch.api.registerSection("persona", () => {
    if (broken) throw new Error("读不到人设")
    return "人设"
  })
  t.reply("旧回复")
  ch.api.signal(say(room("main"), "旧问题"))
  await t.kernel.whenIdle()
  broken = true
  ch.api.newSession()
  await t.kernel.whenIdle()
  expect(t.entries().at(-1)).toMatchObject({ type: "system", data: { sections: { persona: "人设" } } })
  await t.kernel.stop()
})
