import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, expect, it, vi } from "vitest"
import { useOverlayBubbleSeconds, useStageLayout } from "../src/preferences"

const narrowMedia = vi.hoisted(() => {
  const narrow = { matches: false }
  vi.stubGlobal("location", { search: "" })
  vi.stubGlobal("matchMedia", (query: string) => query === "(max-width: 599px)" ? narrow : { matches: false })
  return narrow
})
afterAll(() => vi.unstubAllGlobals())

function storedPreference(key: string, value: string | null) {
  vi.stubGlobal("localStorage", { getItem: (name: string) => name === `sofia.desktop.${key}` ? value : null })
}

it.each([
  [null, "side"], ["unknown", "side"], ["side", "side"], ["theater", "theater"],
])("loads stored stage layout %j as %s", (saved, expected) => {
  storedPreference("stageLayout", saved)
  function Layout() { return useStageLayout().stageLayout }
  expect(renderToStaticMarkup(createElement(Layout))).toBe(expected)
})

it.each([null, "false", "true"])("restores the saved stage visibility %j in wide windows", saved => {
  storedPreference("stageCollapsed", saved)
  function Visibility() { return useStageLayout().collapsed ? "hidden" : "shown" }
  narrowMedia.matches = true
  expect(renderToStaticMarkup(createElement(Visibility))).toBe("hidden")
  narrowMedia.matches = false
  expect(renderToStaticMarkup(createElement(Visibility))).toBe(saved === "true" ? "hidden" : "shown")
})

it.each([
  [null, "auto"], ["unknown", "auto"], ["auto", "auto"], ["sunlit", "sunlit"], ["dusk", "dusk"], ["night", "night"], ["minimal", "minimal"],
])("loads stored stage scene %j as %s", (saved, expected) => {
  storedPreference("stageScene", saved)
  function Scene() { return useStageLayout().stageScene }
  expect(renderToStaticMarkup(createElement(Scene))).toBe(expected)
})

it.each([
  [null, 10], ["", 10], ["15", 10], ["0", 0], ["5", 5], ["10", 10], ["20", 20], ["30", 30],
])("loads stored Overlay bubble duration %j as %d seconds", (saved, expected) => {
  storedPreference("overlayBubbleSeconds", saved)
  function Duration() { return useOverlayBubbleSeconds()[0] }
  expect(renderToStaticMarkup(createElement(Duration))).toBe(String(expected))
})
