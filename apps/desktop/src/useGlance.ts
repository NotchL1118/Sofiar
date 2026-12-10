import { useEffect, useState } from "react"
import type { GlanceEvent, GlanceState, SofiaLauncherAPI } from "./useLauncher"

/** Main-process Glance state, kept live for whichever renderer shows it. */
export function useGlanceState(api: SofiaLauncherAPI | undefined) {
  const [state, setState] = useState<GlanceState | null>(null)
  useEffect(() => {
    if (!api) return
    let current = true
    void api.getGlance().then(next => { if (current) setState(next) })
    const off = api.onGlanceState(setState)
    return () => { current = false; off() }
  }, [api])
  return state
}

export const glanceReady = (state: GlanceState | null) =>
  !!state && state.settings.enabled && state.permission === "granted" && state.helper && state.connected

/** Counts captures so the Avatar can blink an eye each time Sofia looks. */
export function useGlanceBlink(api: SofiaLauncherAPI | undefined) {
  const [blink, setBlink] = useState(0)
  useEffect(() => api?.onGlance((event: GlanceEvent) => { if (!event.blocked) setBlink(n => n + 1) }), [api])
  return blink
}

/** The Owner's own "look at my screen": sends a Glance to Sofia, or explains why none was taken. */
export function glanceNow(api: SofiaLauncherAPI, report: (message: string) => void) {
  void api.glanceNow().then(
    event => { if (event.blocked) report(`前台的「${event.app}」在不看名单里，没有截图。`) },
    (error: Error) => report(error.message))
}
