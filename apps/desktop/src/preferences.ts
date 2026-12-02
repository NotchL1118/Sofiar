import { useEffect, useLayoutEffect, useState } from "react"

type Theme = "system" | "light" | "dark"
const prefix = "sofia.desktop."
const darkMedia = matchMedia("(prefers-color-scheme: dark)")
const narrowMedia = matchMedia("(max-width: 599px)")

export function localEndpoint(value: string) {
  try {
    const parsed = new URL(value)
    if (parsed.protocol === "ws:" && ["127.0.0.1", "localhost"].includes(parsed.hostname) &&
      !parsed.username && !parsed.password && !parsed.hash) return value.trim()
  } catch { /* An incomplete URL can be edited in connection settings. */ }
  return null
}
export const defaultUrl = localEndpoint(new URLSearchParams(location.search).get("url") ?? "") ?? "ws://127.0.0.1:47822"

export function readPreference(key: string) {
  try { return localStorage.getItem(prefix + key) } catch { return null }
}
export function writePreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(prefix + key)
    else localStorage.setItem(prefix + key, value)
  } catch { /* Preferences stay available for this window. */ }
}

export const themeNames = { system: "跟随系统", light: "浅色", dark: "暗色" }
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readPreference("theme")
    return saved === "light" || saved === "dark" ? saved : "system"
  })
  useLayoutEffect(() => {
    const apply = () => { document.documentElement.dataset.theme = theme === "system" ? (darkMedia.matches ? "dark" : "light") : theme }
    apply()
    darkMedia.addEventListener("change", apply)
    return () => darkMedia.removeEventListener("change", apply)
  }, [theme])
  function cycle() {
    const next = ({ system: "light", light: "dark", dark: "system" } as const)[theme]
    writePreference("theme", next)
    setTheme(next)
  }
  return { theme, cycle }
}

export function useStageVisibility() {
  const [collapsed, setCollapsed] = useState(() => narrowMedia.matches || readPreference("stageCollapsed") === "true")
  useEffect(() => {
    const update = () => setCollapsed(narrowMedia.matches || readPreference("stageCollapsed") === "true")
    narrowMedia.addEventListener("change", update)
    return () => narrowMedia.removeEventListener("change", update)
  }, [])
  function toggle() {
    writePreference("stageCollapsed", String(!collapsed))
    setCollapsed(!collapsed)
  }
  return { collapsed, toggle }
}
