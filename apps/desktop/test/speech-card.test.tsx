import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, onTestFinished, vi } from "vitest"
import { ChatStream } from "../src/ChatStream"
import { currentTurn, SpeechCard } from "../src/SpeechCard"
import { initialChatState, type ChatItem, type ChatState } from "../src/protocol"
import type { useDesktop } from "../src/useDesktop"

const owner: ChatItem = { id: "owner", seq: 1, role: "me", text: "看这里", at: 1, images: [{ mimeType: "image/png", data: "AA==" }] }
const reply: ChatItem = { id: "reply", seq: 2, role: "her", text: "**看到了**", at: 2 }
const more: ChatItem = { ...reply, id: "more", text: "继续说" }
const note: ChatItem = { ...reply, id: "note", text: "晚安", proactive: true }
const moreNotes: ChatItem = { ...note, id: "more-notes", text: "明天见" }

it("restores the latest Owner message with every subsequent reply in order", () => {
  expect(currentTurn([note, owner, reply, more])).toEqual({ owner, replies: [reply, more] })
  const next = { ...owner, id: "next" }
  expect(currentTurn([owner, reply, next])).toEqual({ owner: next, replies: [] })
})

it("starts a new turn for consecutive proactive bubbles after a conversation", () => {
  expect(currentTurn([owner, reply, note, moreNotes])).toEqual({ owner: undefined, replies: [note, moreNotes] })
  expect(currentTurn([note, moreNotes])).toEqual({ owner: undefined, replies: [note, moreNotes] })
})

it("keeps the available replies when the history page starts mid-turn", () => {
  expect(currentTurn([reply, more])).toEqual({ owner: undefined, replies: [reply, more] })
  expect(render([reply, more], { hasMore: true })).toMatch(/<strong>看到了<\/strong>.*?继续说/s)
  expect(currentTurn([])).toEqual({ owner: undefined, replies: [] })
})

function desktopFor(items: ChatItem[], chat: Partial<ChatState>, connection: ReturnType<typeof useDesktop>["connection"]) {
  return {
    chat: { ...initialChatState, items, ...chat }, connection, lastCue: null,
    overlayBubbles: [], dismissBubble: vi.fn(), speaking: false, loadingHistory: false, historyUpdate: { reset: true },
    sendTouch: vi.fn(), sendPresence: vi.fn(), retry: vi.fn(), stop: vi.fn(), newSession: vi.fn(), say: vi.fn(), loadOlder: vi.fn(), reportError: vi.fn(),
  }
}

function render(items: ChatItem[], chat: Partial<ChatState> = {}, connection: ReturnType<typeof useDesktop>["connection"] = "online") {
  return renderToStaticMarkup(<SpeechCard desktop={desktopFor(items, chat, connection)} preview={vi.fn()} statusText="在线" />)
}

it("shows a Session divider in the chat stream and starts the theater card fresh", () => {
  const divider: ChatItem = { id: "session", seq: 3, role: "session", text: "新会话", at: 3 }
  const items = [owner, reply, divider]
  const stream = renderToStaticMarkup(<ChatStream desktop={desktopFor(items, {}, "online")} preview={vi.fn()} />)
  expect(stream).toMatch(/看这里.*?看到了.*?class="time-divider"[^>]*>新会话</s)
  expect(render(items)).toContain("和 Sofia 打个招呼吧")
  expect(currentTurn([...items, more])).toEqual({ owner: undefined, replies: [more] })
})

it("shows the Owner's text and image above Sofia's formatted replies", () => {
  const html = render([owner, reply, more])
  expect(html).toMatch(/aria-label="放大图片 1".*?<img src="data:image\/png;base64,AA==".*?看这里.*?<strong>看到了<\/strong>.*?继续说/s)
  expect(html).not.toContain("主动留言")
  const proactive = render([owner, reply, note])
  expect(proactive).toContain("主动留言")
  expect(proactive).not.toContain("看这里")
})

it("dates the Owner bubble and the latest reply, including the day for older messages", () => {
  const yesterday = new Date(2026, 11, 9, 23, 58)
  const today = new Date(2026, 11, 10, 8, 5)
  vi.useFakeTimers({ now: today })
  onTestFinished(() => { vi.useRealTimers() })
  const html = render([{ ...owner, at: yesterday.getTime() }, reply, { ...more, at: today.getTime() }])
  expect(html).toMatch(/class="heard"[^>]*tabindex="0"/i)
  expect(html).toMatch(/class="speech-card"[^>]*tabindex="0"/i)
  expect(html).toContain(`dateTime="${yesterday.toISOString()}">2026年12月9日 23:58</time>`)
  expect(html).toContain(`dateTime="${today.toISOString()}">08:05</time></header>`)
  expect(html.match(/<time /g)).toHaveLength(2)
  expect(render([owner], { runState: "thinking" })).not.toMatch(/<header>.*?<time .*?<\/header>/s)
})

it("shows thinking, empty, silence, and reconnect states in the card", () => {
  expect(render([])).toContain("和 Sofia 打个招呼吧")
  expect(render([owner], { runState: "thinking" })).toContain('aria-label="Sofia 正在思考"')
  expect(render([owner], { silenced: true })).toContain("Sofia 看到了，这次没有回复")
  const offline = render([owner], { error: "连接失败" }, "offline")
  expect(offline).toContain("连接失败")
  expect(offline).toContain("重新连接")
})
