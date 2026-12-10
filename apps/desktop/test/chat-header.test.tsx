import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeEach, expect, it, vi } from "vitest"
import { App } from "../src/App"

const { stored, narrow, theme } = vi.hoisted(() => {
  const stored = new Map<string, string>()
  const narrow = { matches: false }
  vi.stubGlobal("location", { search: "" })
  vi.stubGlobal("matchMedia", (query: string) => query === "(max-width: 599px)" ? narrow : { matches: false })
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null })
  return { stored, narrow, theme: { resolvedTheme: "light" } }
})
vi.mock("../src/preferences", async importOriginal => ({
  ...await importOriginal<typeof import("../src/preferences")>(),
  useTheme: () => theme,
}))
beforeEach(() => {
  stored.clear()
  narrow.matches = false
  theme.resolvedTheme = "light"
  vi.stubGlobal("window", {})
})
afterAll(() => vi.unstubAllGlobals())

it("keeps the desktop pet shortcut in the window bar when the stage is hidden", () => {
  stored.set("sofia.desktop.stageCollapsed", "true")
  vi.stubGlobal("window", { sofiaLauncher: { setPresenceMode: vi.fn() } })
  const html = renderToStaticMarkup(<App />)
  expect(html).toContain('data-layout="plain"')
  expect(html).toContain('class="avatar-chip"')
  expect(html).toContain('aria-label="桌宠模式"')
  expect(html).toContain('aria-pressed="false"')
  expect(html).toContain('class="message-stream"')
})

it("opens in the side layout with the light scene and a full conversation", () => {
  const html = renderToStaticMarkup(<App />)
  expect(html).toContain('data-layout="side" data-scene="sunlit"')
  expect(html).toContain('class="stage-nameplate"')
  expect(html).toMatch(/aria-label="添加图片".*?aria-label="开启新会话" disabled/s)
  expect(html).toContain("和 Sofia 打个招呼吧")
  expect(html).not.toContain("桌宠模式")
  expect(html).not.toContain("对话记录")
})

it("opens theater on the most recent turn with the history panel closed", () => {
  theme.resolvedTheme = "dark"
  stored.set("sofia.desktop.stageLayout", "theater")
  const html = renderToStaticMarkup(<App />)
  expect(html).toContain('data-layout="theater" data-scene="night"')
  expect(html).toContain('aria-controls="chat-pane" aria-expanded="false"')
  expect(html).toContain('class="speech-card"')
  expect(html).not.toContain('class="message-stream"')
})

it("uses plain chat in a narrow window with a disabled stage switch", () => {
  narrow.matches = true
  stored.set("sofia.desktop.stageLayout", "theater")
  stored.set("sofia.desktop.stageScene", "dusk")
  const html = renderToStaticMarkup(<App />)
  expect(html).toContain('data-layout="plain" data-scene="dusk"')
  expect(html).toMatch(/<button[^>]+class="stage-toggle"[^>]+aria-pressed="false"[^>]+disabled/)
  expect(html).toContain("窗口太窄，舞台已自动隐藏")
  expect(html).not.toContain("对话记录")
})
