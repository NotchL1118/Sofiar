import type { AvatarTouch, TouchKind, TouchZone } from "../protocol"

/** React locally at the instant a tap/stroke is recognized, group only the messages to the daemon. */
export function watchTouch(host: HTMLElement, pick: (x: number, y: number) => TouchZone | null,
  reflex: (zone: TouchZone, kind: TouchKind) => void, report: (touch: AvatarTouch) => void) {
  const listeners = new AbortController()
  const opts = { signal: listeners.signal }
  const pending = new Map<string, { touch: AvatarTouch; timer: ReturnType<typeof setTimeout> }>()
  let held: { id: number; x: number; y: number; travel: number; segment: number; lastStroke: number } | null = null

  function touch(zone: TouchZone, kind: TouchKind) {
    reflex(zone, kind)
    const key = zone + kind
    const previous = pending.get(key)
    clearTimeout(previous?.timer)
    const touch = { zone, kind, count: (previous?.touch.count ?? 0) + 1 }
    pending.set(key, { touch, timer: setTimeout(() => {
      pending.delete(key)
      report(touch)
    }, 1200) })
  }
  host.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || !pick(e.clientX, e.clientY)) return
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, travel: 0, segment: 0, lastStroke: -Infinity }
    host.setPointerCapture(e.pointerId)
  }, opts)
  function moved(e: PointerEvent) {
    if (!held || e.pointerId !== held.id) return
    const delta = Math.hypot(e.clientX - held.x, e.clientY - held.y)
    held.travel += delta
    held.segment += delta
    held.x = e.clientX
    held.y = e.clientY
    if (held.segment >= 14 && e.timeStamp - held.lastStroke >= 600) {
      const zone = pick(e.clientX, e.clientY)
      if (zone) {
        touch(zone, "stroke")
        held.lastStroke = e.timeStamp
      }
      held.segment = 0
    }
  }
  host.addEventListener("pointermove", moved, opts)
  host.addEventListener("pointerup", e => {
    if (!held || e.pointerId !== held.id) return
    moved(e)
    const zone = held.travel < 8 && pick(e.clientX, e.clientY)
    if (zone) touch(zone, "tap")
    held = null
  }, opts)
  host.addEventListener("lostpointercapture", e => { if (held?.id === e.pointerId) held = null }, opts)
  host.addEventListener("pointercancel", e => { if (held?.id === e.pointerId) held = null }, opts)
  return () => {
    listeners.abort()
    if (held && host.hasPointerCapture(held.id)) host.releasePointerCapture(held.id)
    for (const { touch, timer } of pending.values()) {
      clearTimeout(timer)
      report(touch)
    }
    pending.clear()
  }
}
