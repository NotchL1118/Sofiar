import { describe, expect, it } from "vitest"
import { chatReducer, initialChatState, parseServerFrame, type ChatItem } from "../src/protocol"

function item(seq: number, text: string): ChatItem {
  return { seq, text, id: `entry-${seq}`, role: "her", at: seq * 1000 }
}

describe("desktop chat state", () => {
  it("replaces the previous session with history and prepends overlapping older pages once", () => {
    const older = [item(1, "一"), item(2, "二"), item(9, "九")]
    let state = chatReducer(initialChatState, { type: "reply_end", text: "previous server", at: 0 })
    state = chatReducer(state, { type: "history", items: [item(9, "九"), item(10, "十")], hasMore: true, reset: true })
    expect(state.items.map(m => m.seq)).toEqual([9, 10])
    expect(state.hasMore).toBe(true)
    state = chatReducer(state, { type: "history", items: older, hasMore: false, reset: false })
    state = chatReducer(state, { type: "history", items: older, hasMore: false, reset: false })
    state = chatReducer(state, { type: "history", items: [item(9, "九")], hasMore: false, reset: false })
    expect(state.items.map(m => m.seq)).toEqual([1, 2, 9, 10])
    expect(state.hasMore).toBe(false)
  })

  it("reconciles concurrent optimistic messages by clientId even when their text is identical", () => {
    const images = [{ mimeType: "image/png", data: "AQ==" }]
    const ack: ChatItem = { seq: 0, id: "signal-b", role: "me", text: "Hello", at: 6, images }
    let state = chatReducer(initialChatState, { type: "optimistic", clientId: "a", text: "Hello", at: 1 })
    state = chatReducer(state, { type: "optimistic", clientId: "b", text: "Hello", images, at: 2 })
    const optimisticId = state.items[1]!.id
    state = chatReducer(state, { type: "user_message", item: ack, clientId: "b" })
    state = chatReducer(state, { type: "user_message", item: ack, clientId: "b" })
    expect(state.items.map(m => m.id)).toEqual(["pending:a", "signal-b"])
    expect(state.items[1]).toEqual({ ...ack, optimisticId })
    const otherWindow = chatReducer(initialChatState, { type: "user_message", item: ack, clientId: "b" })
    expect(otherWindow.items).toEqual([ack])
    // A fresh connection receives the durable row for the same owner signal.
    const durable = { ...ack, seq: 77 }
    state = chatReducer(state, { type: "history", items: [durable], hasMore: false, reset: true })
    expect(chatReducer(state, { type: "user_message", item: ack }).items).toEqual([durable])
  })

  it("shows a new Session between messages live and after reloading older history", () => {
    const older = item(1, "上次的话")
    const divider: ChatItem = { seq: 2, id: "entry-2", role: "session", text: "新会话", at: 2000 }
    const live = { type: "session" as const, at: divider.at }
    expect(parseServerFrame(live)).toEqual(live)
    expect(parseServerFrame({ type: "new_session" })).toBeNull()
    let state = chatReducer(initialChatState, { type: "history", items: [older], hasMore: false, reset: true })
    state = chatReducer(state, live)
    expect(state.items).toEqual([older, { ...divider, seq: 0, id: expect.any(String) }])

    const latest = item(3, "这次的话")
    state = chatReducer(state, { type: "history", items: [latest], hasMore: true, reset: true })
    const page = { type: "history" as const, items: [older, divider], hasMore: false, reset: false }
    expect(parseServerFrame(page)).toEqual(page)
    expect(chatReducer(chatReducer(state, page), page).items).toEqual([older, divider, latest])
    expect(parseServerFrame({ type: "session" })).toBeNull()
  })

  it("shows an optimistic /new bubble only when it is a chat message", () => {
    const say = { type: "optimistic" as const, clientId: "a", text: " /new ", at: 1 }
    expect(chatReducer(initialChatState, say).items).toEqual([])
    const images = [{ data: "AQ==", mimeType: "image/png" }]
    expect(chatReducer(initialChatState, { ...say, images }).items[0]).toMatchObject({ text: say.text, images })
    expect(chatReducer(initialChatState, { ...say, text: "/new later" }).items[0]?.text).toBe("/new later")
  })

  it("keeps distinct bubbles at the same seq once and in server order across overlapping pages", () => {
    const first = { ...item(9, "第一句"), id: "entry-9#0" }
    const second = { ...item(9, "第二句"), id: "entry-9#1" }
    let state = chatReducer(initialChatState, { type: "history", items: [first, second, item(10, "十")], hasMore: true, reset: true })
    const page = { type: "history" as const, items: [item(8, "八"), first, second], hasMore: false, reset: false }
    state = chatReducer(chatReducer(state, page), page)
    expect(state.items).toEqual([item(8, "八"), first, second, item(10, "十")])
  })

  it("shows typing from run_state and adds one whole bubble for each reply_end", () => {
    let state = chatReducer(initialChatState, { type: "run_state", status: "thinking" })
    state = chatReducer(state, { type: "run_state", status: "speaking" })
    expect(state).toMatchObject({ runState: "speaking", items: [] })
    state = chatReducer(state, { type: "reply_end", text: "第一句。", at: 5 })
    state = chatReducer(state, { type: "reply_end", proactive: true, text: "来信", at: 6 })
    expect(state.runState).toBe("speaking")
    state = chatReducer(state, { type: "reply_end", text: "第二句。", at: 6 })
    state = chatReducer(state, { type: "run_state", status: "idle" })
    expect(state.items.map(m => m.text)).toEqual(["第一句。", "来信", "第二句。"])
    expect(state.items.map(m => m.proactive)).toEqual([undefined, true, undefined])
    expect(new Set(state.items.map(m => m.id)).size).toBe(3)
    expect(state.runState).toBe("idle")
  })

  it("keeps showing typing after an error until the daemon confirms idle", () => {
    let state = chatReducer(initialChatState, { type: "run_state", status: "speaking" })
    state = chatReducer(state, { type: "error", message: "历史加载失败" })
    expect(state).toMatchObject({ runState: "speaking", error: "历史加载失败" })
    state = chatReducer(state, { type: "reply_end", text: "排队的最后一句", at: 1 })
    expect(state.runState).toBe("speaking")
    state = chatReducer(state, { type: "run_state", status: "idle" })
    expect(state.runState).toBe("idle")
    expect(state.items.map(m => m.text)).toEqual(["排队的最后一句"])
    state = chatReducer(state, { type: "run_state", status: "thinking" })
    expect(state.runState).toBe("thinking")
  })

  it.each(["disconnect", "idle"] as const)("clears typing and preserves published bubbles on %s", reason => {
    let state = chatReducer(initialChatState, { type: "reply_end", text: "已说完", at: 1 })
    state = chatReducer(state, { type: "run_state", status: "speaking" })
    state = chatReducer(state, reason === "idle" ? { type: "run_state", status: "idle" } : { type: reason })
    expect(state).toMatchObject({ runState: "idle", silenced: false })
    expect(state.items.map(m => m.text)).toEqual(["已说完"])
  })

  it("exposes a dismissible silence note only when an idle state carries the flag", () => {
    let state = chatReducer(initialChatState, { type: "run_state", status: "thinking", silenced: true })
    expect(state.silenced).toBe(false)
    state = chatReducer(state, { type: "run_state", status: "idle", silenced: true })
    expect(state).toMatchObject({ silenced: true, noticeRevision: 1 })
    state = chatReducer(state, { type: "clear_notice" })
    expect(state.silenced).toBe(false)
    state = chatReducer(state, { type: "run_state", status: "idle" })
    expect(state.silenced).toBe(false)
  })

  it("decodes legacy replies and ignores malformed or unknown frames", () => {
    const history = { type: "history", items: [item(5, "回复"), { ...item(6, "留言"), proactive: true }], reset: true, hasMore: false }
    expect(parseServerFrame(JSON.stringify(history))).toEqual(history)
    const frame = parseServerFrame('{"type":"reply_end","text":"hi"}')
    expect(frame).toMatchObject({ type: "reply_end", text: "hi", at: expect.any(Number) })
    if (frame) expect(chatReducer(initialChatState, frame).runState).toBe("idle")
    for (const invalid of [null, "oops", {}, { type: "run_state", status: "?" }, { type: "reply_delta", text: "旧版增量" },
      { type: "user_message", item: { ...item(7, "时间"), role: "me", at: 9e15 } },
      { ...history, items: [{ ...item(7, "无效标记"), proactive: "true" }] },
      { type: "history", reset: true, hasMore: false, items: [{ ...item(7, "图"), images: [{ data: "", mimeType: "text/html" }] }] }]) {
      expect(parseServerFrame(invalid)).toBeNull()
    }
  })

  it("accepts independent and bundled Cue dimensions, including clearing blush", () => {
    for (const cue of [
      { emotion: "shy", blush: true, posture: "crossed_arms", gesture: "wave", gaze: "away", distance: "close" },
      { blush: false }, { gaze: "owner" }, { gaze: "chat" }, { gaze: "down" }, { distance: "far" }, { distance: "normal" },
      { emotion: "custom_expression" },
    ]) {
      const frame = { type: "cue", cue }
      expect(parseServerFrame(JSON.stringify(frame))).toEqual(frame)
    }
  })

  it("rejects malformed Cues and the retired expression/motion frames", () => {
    for (const cue of [null, [], {}, { emotion: "" }, { posture: 3 }, { gesture: "a".repeat(65) },
      { blush: "true" }, { gaze: "left" }, { distance: "near" }, { emotion: "happy", gaze: 2 }, { name: "wave" }]) {
      expect(parseServerFrame({ type: "cue", cue })).toBeNull()
    }
    for (const type of ["expression", "motion"]) expect(parseServerFrame({ type, name: "jump" })).toBeNull()
  })
})
