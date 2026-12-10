import type { KeyboardEvent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { OverlayApp } from "../src/OverlayApp"
import { useCommandHints } from "../src/commands"
import { useAvatarSession } from "../src/useAvatarSession"
import { initialChatState } from "../src/protocol"
import type { DesktopPresence } from "../src/useLauncher"

vi.mock("../src/useAvatarSession", () => ({ useAvatarSession: vi.fn() }))
const useOverlayBubbleSeconds = vi.hoisted(() => vi.fn())
vi.mock("../src/preferences", () => ({
  useTheme: () => ({ resolvedTheme: "light" }), useOverlayBubbleSeconds,
}))

const presence: DesktopPresence = {
  mode: "overlay", emotion: "neutral", posture: "idle", blush: false,
  dnd: false, avatarId: "builtin", modelUrl: "sofia-asset://builtin/model.vrm", overlayScale: "md",
  closeToOverlay: true, launchMode: "stage", shortcut: "", snappedEdge: null,
}
const messages = [
  { id: "first", role: "her", text: "刚发来的留言" },
  { id: "second", role: "me", text: "我在这里" },
  { id: "third", role: "her", text: "欢迎回来" },
] satisfies ReturnType<typeof useAvatarSession>["desktop"]["overlayBubbles"]
function render({ active = true, dnd = false, bubbles = [] as typeof messages, thinking = false, seconds = 10 } = {}) {
  useOverlayBubbleSeconds.mockReturnValue([seconds])
  const desktop: ReturnType<typeof useAvatarSession>["desktop"] = {
    chat: { ...initialChatState, items: [{ role: "her", text: "历史留言", at: 1, seq: 1, id: "history" }],
      runState: thinking ? "thinking" : "idle" },
    overlayBubbles: bubbles, dismissBubble: vi.fn(), connection: "online",
    lastCue: null, speaking: false, loadingHistory: false, historyUpdate: { reset: true },
    sendTouch: vi.fn(), sendPresence: vi.fn(), retry: vi.fn(), stop: vi.fn(), newSession: vi.fn(),
    say: vi.fn(), loadOlder: vi.fn(), reportError: vi.fn(),
  }
  vi.mocked(useAvatarSession).mockReturnValue({
    presence: { ...presence, dnd }, active, desktop, launcher: null, url: "ws://localhost:47822", onReady: vi.fn(),
  })
  return renderToStaticMarkup(<OverlayApp />)
}
beforeEach(() => { vi.stubGlobal("window", { sofiaLauncher: {} }) })
afterEach(() => { vi.unstubAllGlobals() })

it("offers matching slash commands and leaves exact Enter and IME keys to the input", () => {
  const setDraft = vi.fn()
  let hints: ReturnType<typeof useCommandHints>
  function QuickHints({ draft }: { draft: string }) {
    hints = useCommandHints(draft, setDraft)
    return hints.list
  }
  function press(key: string, nativeEvent = {}) {
    const event = { key, nativeEvent, defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
    const handled = hints.onKeyDown(event as KeyboardEvent)
    expect(event.defaultPrevented).toBe(handled)
    return handled
  }
  expect(renderToStaticMarkup(<QuickHints draft="/x" />)).toBe("")
  expect(renderToStaticMarkup(<QuickHints draft="hello" />)).toBe("")
  expect(renderToStaticMarkup(<QuickHints draft="/n" />)).toMatch(/aria-selected="true"[^>]*>\/new · 开启新会话/)
  expect(press("ArrowDown")).toBe(true)
  expect(press("ArrowUp")).toBe(true)
  expect(press("Enter", { isComposing: true })).toBe(false)
  expect(press("Tab", { keyCode: 229 })).toBe(false)
  expect(press("Escape")).toBe(true)
  expect(setDraft).not.toHaveBeenCalled()
  for (const key of ["Tab", "Enter"]) {
    renderToStaticMarkup(<QuickHints draft="/" />)
    expect(press(key)).toBe(true)
    expect(setDraft).toHaveBeenLastCalledWith("/new")
  }
  renderToStaticMarkup(<QuickHints draft="/new" />)
  expect(press("Enter")).toBe(false)
})

it("mounts the Avatar and three resident controls only in the active Overlay", () => {
  expect(render({ active: false })).toBe("")
  const html = render()
  expect(html).toContain('id="avatar"')
  expect(html.match(/type="button"/g)).toHaveLength(3)
  expect(html).toContain('aria-label="拖动形象"')
  expect(html).toContain('aria-label="快速回复"')
  expect(html).toContain('aria-label="打开聊天窗口"')
  expect(html).not.toMatch(/>(拖动形象|快速回复|打开聊天窗口)</)
  expect(html).not.toContain('class="overlay-speech overlay-ui"')
})

it("shows both sides of a live conversation in order without replaying history", () => {
  const html = render({ bubbles: messages })
  expect(html).toContain('class="overlay-speech overlay-ui"')
  expect(html).toMatch(/data-role="her".*?刚发来的留言.*?data-role="me".*?我在这里.*?data-role="her".*?欢迎回来/s)
  expect(html).not.toContain("历史留言")
})

it("lets the thinking indicator engage the speech area before a reply arrives", () => {
  const html = render({ thinking: true })
  expect(html).toContain('class="overlay-speech overlay-ui"')
  expect(html).toContain("Sofia 正在思考")
})

it.each([5, 10, 20, 30])("uses the selected %d-second delay for each new bubble", seconds => {
  const html = render({ bubbles: messages, seconds })
  expect(html).toContain('data-timed="true"')
  expect(html).toContain(`--bubble-stay:${seconds}s`)
})

it("keeps permanent bubbles interactive without starting an expiry animation", () => {
  const html = render({ bubbles: messages, seconds: 0 })
  expect(html).not.toContain("data-timed")
  expect(html).toContain('class="overlay-speech overlay-ui"')
  expect(html).toContain("我在这里")
})

it("keeps the Avatar and controls usable while DND suppresses speech", () => {
  const html = render({ bubbles: messages, thinking: true, dnd: true })
  expect(html).not.toContain("刚发来的留言")
  expect(html).not.toContain("我在这里")
  expect(html).not.toContain('class="overlay-speech overlay-ui"')
  expect(html).not.toContain("Sofia 正在思考")
  expect(html).toContain('id="avatar"')
  expect(html).toContain('aria-label="快速回复"')
})
