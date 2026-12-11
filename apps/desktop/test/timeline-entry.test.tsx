import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { EntryBody, TimelineHttpUrl } from "../src/timeline/Entry"
import Timeline from "../src/timeline/Timeline"
import { pairTools, type TimelineEntry } from "../src/timeline/records"
import * as timeline from "../src/timeline/useTimeline"

function entry(seq: number, type: string, data: unknown): TimelineEntry {
  return { seq, id: "id-" + seq, at: seq * 1000, runId: "run", type, data }
}

const image = { type: "image", mimeType: "image/png", data: "", omitted: 8 }
const httpUrl = "http://127.0.0.1:23456"

function renderEntry(item: TimelineEntry, entries = [item]) {
  return renderToStaticMarkup(<TimelineHttpUrl.Provider value={httpUrl}>
    <EntryBody entry={item} tools={pairTools(entries)} />
  </TimelineHttpUrl.Provider>)
}

it("新会话可按类型筛选，在两个 Run 卡片之间显示为横幅", () => {
  const first = entry(1, "assistant", { content: "之前的话" })
  const boundary = { ...entry(2, "session", { reason: "desktop button" }), runId: undefined }
  const next = { ...entry(3, "assistant", { content: "之后的话" }), runId: "next" }
  vi.spyOn(timeline, "useTimeline").mockReturnValueOnce({
    entries: [first, boundary, next], meta: { rooms: [], runs: {} }, canLoadOlder: false,
    loading: null, error: "", hasEvents: false, refresh: vi.fn(), older: vi.fn(),
  })
  const html = renderToStaticMarkup(<Timeline httpUrl={httpUrl} eventVersion={0} />)
  expect(html).toContain('aria-pressed="false">新会话</button>')
  expect(html).toMatch(/之前的话.*?<\/article><div class="tl-session [^"]*"><strong>开启新会话 · desktop button<\/strong>.*?<article.*?之后的话/s)
})

it("按 Signal 正文顺序显示文字与懒加载图片", () => {
  const signal = entry(12, "signal", { content: [
    { type: "text", text: "第一段" }, image, { type: "text", text: "第二段" }, image,
  ] })
  const html = renderEntry(signal)
  expect(html.match(/第一段|第二段|<img\b[^>]*>/g)).toEqual([
    "第一段", expect.stringContaining(`src="${httpUrl}/api/timeline/12/images/0"`),
    "第二段", expect.stringContaining(`src="${httpUrl}/api/timeline/12/images/1"`),
  ])
  expect(html.match(/<img\b[^>]*\bloading="lazy"/g)).toHaveLength(2)
  expect(html.match(/<img\b[^>]*\bcrossOrigin="anonymous"/gi)).toHaveLength(2)
})

it("用工具结果条目的 seq 加载配对的图片", () => {
  const assistant = entry(20, "assistant", { content: [{ type: "toolCall", id: "photo", name: "read" }] })
  const result = entry(21, "toolResult", { toolCallId: "photo", toolName: "read", content: [image] })
  const html = renderEntry(assistant, [assistant, result])
  expect(html).toContain(`src="${httpUrl}/api/timeline/21/images/0"`)
})

it("相邻图片归为一组，空图片显示占位符并保留序号", () => {
  const signal = entry(30, "signal", { content: [{ ...image, omitted: 0 }, image] })
  const html = renderEntry(signal)
  expect(html.match(/class="tl-images"/g)).toHaveLength(1)
  expect(html).toContain("[图片]")
  const images = html.match(/<img\b[^>]*>/g) ?? []
  expect(images).toHaveLength(1)
  expect(images[0]).toContain(`src="${httpUrl}/api/timeline/30/images/1"`)
})

it("明细检查视图右侧展示 Sofia 回复的模型与请求明细，并在同 Run 的其他条目上显示 Run 模型", () => {
  const storage = { getItem: vi.fn((key: string) => (key === "sofia.timeline.view" ? "inspector" : null)), setItem: vi.fn() }
  vi.stubGlobal("localStorage", storage)
  try {
    const sig = entry(1, "signal", { source: { kind: "internal", from: "desktop" }, content: "ping" })
    const reply = entry(2, "assistant", {
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      api: "anthropic-messages",
      thinkingLevel: "high",
      stopReason: "stop",
      durationMs: 1200,
      usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 150, cost: { total: 0.002 } },
      content: [{ type: "text", text: "pong" }],
    })

    // Default selected entry is the last one (reply #2)
    vi.spyOn(timeline, "useTimeline").mockReturnValueOnce({
      entries: [sig, reply], meta: { rooms: [], runs: { run: { id: "run", startedAt: 1000, endedAt: 2200, status: "ok" } } },
      canLoadOlder: false, loading: null, error: "", hasEvents: false, refresh: vi.fn(), older: vi.fn(),
    })
    const replyHtml = renderToStaticMarkup(<Timeline httpUrl={httpUrl} eventVersion={0} />)
    expect(replyHtml).toContain("<dt>模型</dt><dd>anthropic / claude-sonnet-4-5</dd>")
    expect(replyHtml).toContain("<dt>API</dt><dd>anthropic-messages</dd>")
    expect(replyHtml).toContain("<dt>思考等级</dt><dd>high</dd>")
    expect(replyHtml).toContain("<dt>结束原因</dt><dd>stop</dd>")
    expect(replyHtml).toContain("<dt>请求耗时</dt><dd>1.2 s</dd>")
    expect(replyHtml).toContain("<dt>Token 用量</dt><dd>150 tok（输入 100 · 输出 50） · $0.0020</dd>")

    // When only signal #1 is last in entries (e.g. a signal after an assistant in the same Run), it still shows the Run model without assistant-only fields
    const followUpSig = entry(3, "signal", { source: { kind: "internal", from: "desktop" }, content: "next" })
    vi.spyOn(timeline, "useTimeline").mockReturnValueOnce({
      entries: [sig, reply, followUpSig], meta: { rooms: [], runs: { run: { id: "run", startedAt: 1000 } } },
      canLoadOlder: false, loading: null, error: "", hasEvents: false, refresh: vi.fn(), older: vi.fn(),
    })
    const signalHtml = renderToStaticMarkup(<Timeline httpUrl={httpUrl} eventVersion={0} />)
    expect(signalHtml).toContain("<dt>模型</dt><dd>anthropic / claude-sonnet-4-5</dd>")
    expect(signalHtml).not.toContain("<dt>思考等级</dt>")
    expect(signalHtml).not.toContain("<dt>Token 用量</dt>")
  } finally {
    vi.unstubAllGlobals()
  }
})
