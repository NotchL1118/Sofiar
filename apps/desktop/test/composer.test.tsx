import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { Composer } from "../src/Composer"

const noopUploads = {
  attachments: [],
  addFiles: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
}

it("renders custom tooltips for composer tool and send buttons", () => {
  const connectedHtml = renderToStaticMarkup(
    <Composer uploads={noopUploads} connected active={false} say={() => true} stop={vi.fn()} newSession={vi.fn()} preview={vi.fn()} />,
  )
  expect(connectedHtml).toContain('role="tooltip"')
  expect(connectedHtml).toContain(">添加图片</span>")
  expect(connectedHtml).toContain(">开启新会话</span>")
  expect(connectedHtml).toContain(">发送消息</span>")

  const offlineHtml = renderToStaticMarkup(
    <Composer uploads={noopUploads} connected={false} active={false} say={() => true} stop={vi.fn()} newSession={vi.fn()} preview={vi.fn()} />,
  )
  expect(offlineHtml).toContain(">连接后可开启新会话</span>")
  expect(offlineHtml).toContain(">连接后可发送</span>")
})
