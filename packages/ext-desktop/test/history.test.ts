import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Timeline } from "@sofia/core"
import { expect, it, onTestFinished } from "vitest"
import { readHistory, ROOM } from "../src/history.ts"

it.each([false, true])("同一条记录的气泡整组翻页，保留原顺序、ID 和时间（文件数据库 %s）", (onDisk) => {
  const home = mkdtempSync(join(tmpdir(), "sofia-desktop-history-"))
  const timeline = new Timeline(onDisk ? join(home, "timeline.db") : ":memory:")
  onTestFinished(() => {
    timeline.close()
    rmSync(home, { recursive: true, force: true })
  })
  const assistant = (text: string, runId?: string) => timeline.append({
    type: "assistant", runId, room: ROOM.id, data: { content: [{ type: "text", text }] },
  })
  timeline.append({ type: "signal", runId: "morning", room: ROOM.id, data: { source: { kind: "internal", from: "heartbeat" } } })
  // 四个空格开头的代码行不会开启 Markdown 围栏。
  const older = assistant("    ```\n\n早安", "morning")
  const session = timeline.append({ type: "session", data: {} })
  const code = "~~~\n\n[act: blush]\n~~~"
  const raw = "[act: nod]\n\n[act: smile,\n blush] 第一条\n  \n" + code + "\n\n[act: unknown]\n\n  第三条  "
  const reply = assistant(raw)
  const messages = [{ text: "[act: nod]" }, { text: "[act: smile] 留言一", at: 100 }, { text: "留言二", at: 105 }]
  const proactive = timeline.append({
    type: "toolResult", room: "elsewhere",
    data: { toolName: "desktop_send", details: { messages } },
  })
  timeline.append({ type: "toolResult", data: { toolName: "desktop_send", details: { text: "旧格式" } } })

  const notes = [
    { seq: proactive.seq, id: proactive.id + "#0", at: 100, role: "her", text: "留言一", proactive: true },
    { seq: proactive.seq, id: proactive.id + "#1", at: 105, role: "her", text: "留言二", proactive: true },
  ]
  const replies = ["第一条", code, "第三条"].map((text, index) => ({
    seq: reply.seq, id: reply.id + "#" + index, at: reply.at, role: "her", text,
  }))
  const source = { home, timeline }
  expect(readHistory(source, 1)).toEqual({ items: notes, hasMore: true })
  expect(readHistory(source, 3)).toEqual({ items: [...replies, ...notes], hasMore: true })
  expect(readHistory(source, 1, proactive.seq)).toEqual({ items: replies, hasMore: true })
  expect(readHistory(source, 1, proactive.seq, new Map([[reply.id, { sent: 1 }]]))).toEqual({
    items: [replies[0]], hasMore: true,
  })
  expect(readHistory(source, 1, reply.seq)).toEqual({
    items: [{ seq: session.seq, id: session.id, at: session.at, role: "session", text: "新会话" }], hasMore: true,
  })
  expect(readHistory(source, 1, session.seq)).toEqual({
    items: [
      { seq: older.seq, id: older.id + "#0", at: older.at, role: "her", text: "```", proactive: true },
      { seq: older.seq, id: older.id + "#1", at: older.at, role: "her", text: "早安", proactive: true },
    ], hasMore: false,
  })
  expect(readHistory(source, 1, older.seq)).toEqual({ items: [], hasMore: false })
  expect(timeline.query({ types: ["assistant"] }).at(-1)?.data).toMatchObject({ content: [{ text: raw }] })
  expect(timeline.query({ types: ["toolResult"] })[0]?.data).toMatchObject({ details: { messages } })
})
