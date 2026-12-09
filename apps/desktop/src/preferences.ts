import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react"

type Theme = "system" | "light" | "dark"
const prefix = "sofia.desktop."
const darkMedia = matchMedia("(prefers-color-scheme: dark)")
const narrowMedia = matchMedia("(max-width: 599px)")
export const stageLayouts = [
  { value: "side", label: "并排" },
  { value: "theater", label: "剧场" },
] as const
export const stageScenes = [
  { value: "auto", label: "跟随主题" },
  { value: "sunlit", label: "暖阳书房" },
  { value: "dusk", label: "黄昏窗边" },
  { value: "night", label: "静谧夜空" },
  { value: "minimal", label: "柔和纯色" },
] as const
export type StageScene = typeof stageScenes[number]["value"]
export const bubbleDurations = [5, 10, 20, 30, 0] as const
export type OverlayBubbleSeconds = typeof bubbleDurations[number]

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

function useStoredPreference<T extends string | number | boolean>(key: string, parse: (value: string | null) => T) {
  const [value, setValue] = useState(() => parse(readPreference(key)))
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === prefix + key || event.key === null) setValue(parse(event.newValue))
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [key, parse])
  function save(next: T) {
    writePreference(key, String(next))
    setValue(next)
  }
  return [value, save] as const
}

export function useTheme() {
  const [theme, setTheme] = useStoredPreference("theme", readTheme)
  const systemDark = useSyncExternalStore(subscribeDarkMode, () => darkMedia.matches)
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme
  useLayoutEffect(() => { document.documentElement.dataset.theme = resolvedTheme }, [resolvedTheme])
  function cycle() { setTheme(({ system: "light", light: "dark", dark: "system" } as const)[theme]) }
  return { theme, resolvedTheme, cycle, setTheme }
}

function readTheme(value: string | null): Theme {
  return value === "light" || value === "dark" ? value : "system"
}

function parseStageLayout(value: string | null) {
  return value === "theater" ? "theater" : "side"
}

function parseStageCollapsed(value: string | null) {
  return value === "true"
}

export function parseStageScene(value: string | null): StageScene {
  return stageScenes.find(scene => scene.value === value)?.value ?? "auto"
}

export function parseOverlayBubbleSeconds(value: string | null): OverlayBubbleSeconds {
  return bubbleDurations.find(seconds => String(seconds) === value) ?? 10
}

export function useOverlayBubbleSeconds() {
  return useStoredPreference("overlayBubbleSeconds", parseOverlayBubbleSeconds)
}

function subscribeNarrow(update: () => void) {
  narrowMedia.addEventListener("change", update)
  return () => narrowMedia.removeEventListener("change", update)
}

const isNarrow = () => narrowMedia.matches

export function useStageLayout() {
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, isNarrow)
  const [collapsed, setCollapsed] = useStoredPreference("stageCollapsed", parseStageCollapsed)
  const [stageLayout, setStageLayout] = useStoredPreference("stageLayout", parseStageLayout)
  const [stageScene, setStageScene] = useStoredPreference("stageScene", parseStageScene)
  function toggle() {
    setCollapsed(!collapsed)
  }
  return { collapsed: narrow || collapsed, narrow, toggle, stageLayout, setStageLayout, stageScene, setStageScene }
}
