import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { EntryBody, TimelineHttpUrl } from "../src/timeline/Entry"
import { pairTools, type TimelineEntry } from "../src/timeline/records"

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
