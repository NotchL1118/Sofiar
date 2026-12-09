import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react"

type Theme = "system" | "light" | "dark"
const prefix = "sofia.desktop."
const darkMedia = matchMedia("(prefers-color-scheme: dark)")
const narrowMedia = matchMedia("(max-width: 599px)")
export const MIN_STAGE_WIDTH = 220
export const MAX_STAGE_WIDTH = 520

function localEndpoint(value: string) {
  try {
    const parsed = new URL(value)
    if (parsed.protocol === "ws:" && ["127.0.0.1", "localhost"].includes(parsed.hostname) &&
      !parsed.username && !parsed.password && !parsed.hash) return value.trim()
  } catch { /* Ignore invalid launch URLs. */ }
  return null
}
export const defaultUrl = localEndpoint(new URLSearchParams(location.search).get("url") ?? "") ?? "ws://127.0.0.1:47822"

function readPreference(key: string) {
  try { return localStorage.getItem(prefix + key) } catch { return null }
}
function writePreference(key: string, value: string) {
  try { localStorage.setItem(prefix + key, value) } catch { /* Keep the in-window preference. */ }
}

function subscribeDarkMode(update: () => void) {
  darkMedia.addEventListener("change", update)
  return () => darkMedia.removeEventListener("change", update)
}

export function useTheme() {
  const [theme, updateTheme] = useState<Theme>(() => {
    const saved = readPreference("theme")
    return saved === "light" || saved === "dark" ? saved : "system"
  })
  const systemDark = useSyncExternalStore(subscribeDarkMode, () => darkMedia.matches)
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme
  useLayoutEffect(() => { document.documentElement.dataset.theme = resolvedTheme }, [resolvedTheme])
  function setTheme(next: Theme) {
    writePreference("theme", next)
    updateTheme(next)
  }
  function cycle() { setTheme(({ system: "light", light: "dark", dark: "system" } as const)[theme]) }
  return { theme, resolvedTheme, cycle, setTheme }
}

export function clampStageWidth(width: number) {
  return Number.isFinite(width) ? Math.min(MAX_STAGE_WIDTH, Math.max(MIN_STAGE_WIDTH, width)) : 300
}
export function readStageWidth() {
  return clampStageWidth(Number(readPreference("stageWidth")?.trim() || NaN))
}
export function readStageSide(): "left" | "right" {
  return readPreference("stageSide") === "right" ? "right" : "left"
}

export function useStageLayout() {
  const [collapsed, setCollapsed] = useState(() => narrowMedia.matches || readPreference("stageCollapsed") === "true")
  const [stageWidth, setStageWidth] = useState(readStageWidth)
  const [stageSide, updateSide] = useState(readStageSide)
  useEffect(() => {
    const update = () => setCollapsed(narrowMedia.matches || readPreference("stageCollapsed") === "true")
    narrowMedia.addEventListener("change", update)
    return () => narrowMedia.removeEventListener("change", update)
  }, [])
  function toggle() {
    writePreference("stageCollapsed", String(!collapsed))
    setCollapsed(!collapsed)
  }
  function saveWidth(width: number) {
    const next = clampStageWidth(width)
    writePreference("stageWidth", String(next))
    setStageWidth(next)
  }
  function setStageSide(next: "left" | "right") {
    writePreference("stageSide", next)
    updateSide(next)
  }
  return { collapsed, toggle, stageWidth, saveWidth, stageSide, setStageSide }
}
