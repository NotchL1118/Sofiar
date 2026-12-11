import type { OverlayDrag } from "./useLauncher"

type GripEvent = Pick<PointerEvent, "type" | "pointerId" | "isPrimary" | "button" | "screenX" | "screenY" | "clientX" | "clientY" | "timeStamp"> & {
  currentTarget: Pick<Element, "setPointerCapture" | "hasPointerCapture" | "releasePointerCapture">
}

export function createOverlayInteraction({ pick, onHit, onEngaged, onDrag, onDragVelocity }: {
  pick: (x: number, y: number) => boolean
  onHit: (hit: boolean) => void
  onEngaged: (engaged: boolean) => void
  onDrag: (drag: OverlayDrag) => void
  onDragVelocity: (vx: number, vy: number) => void
}) {
  let hit = false
  let disengage: ReturnType<typeof setTimeout> | undefined
  let position: { x: number, y: number } | null = null
  let last: { id: number, x: number, y: number, time: number } | null = null
  function publish(surfaceHit: boolean) {
    const next = surfaceHit || last !== null
    if (next === hit) return
    hit = next
    onHit(next)
    if (next) {
      if (disengage === undefined) onEngaged(true)
      clearTimeout(disengage)
      disengage = undefined
    } else {
      disengage = setTimeout(() => {
        disengage = undefined
        onEngaged(false)
      }, 180)
    }
  }
  function check(target: EventTarget | null, x: number, y: number) {
    const control = target instanceof Element && target.closest(".overlay-ui")
    publish(!!control || pick(x, y))
  }
  function move(event: MouseEvent) {
    position = { x: event.clientX, y: event.clientY }
    check(event.target, position.x, position.y)
  }
  function refresh() {
    if (!position) return publish(false)
    const { x, y } = position
    check(document.elementFromPoint(x, y), x, y)
  }
  function leave() {
    position = null
    pointerX = pointerY = NaN
    publish(false)
  }
  // Forwarded mousemove may have no corresponding DOM pointermove.
  let pointerX = NaN, pointerY = NaN
  function pointer(event: PointerEvent) {
    move(event)
    pointerX = event.clientX
    pointerY = event.clientY
  }
  function mouse(event: MouseEvent) {
    if (event.clientX !== pointerX || event.clientY !== pointerY) move(event)
    pointerX = pointerY = NaN
  }
  window.addEventListener("pointermove", pointer)
  window.addEventListener("mousemove", mouse)
  document.addEventListener("mouseleave", leave)

  function drag(event: GripEvent, phase: OverlayDrag["phase"]) {
    const { timeStamp, pointerId, currentTarget } = event
    let { screenX, screenY } = event
    if (phase === "start") {
      if (!event.isPrimary || event.button !== 0) return
      currentTarget.setPointerCapture(pointerId)
      last = { id: pointerId, x: screenX, y: screenY, time: timeStamp }
      publish(true)
    } else if (last?.id !== pointerId) {
      return
    } else if (phase === "move") {
      const seconds = Math.max(1, timeStamp - last.time) / 1000
      onDragVelocity((screenX - last.x) / seconds, (screenY - last.y) / seconds)
      last = { id: pointerId, x: screenX, y: screenY, time: timeStamp }
    } else {
      if (event.type !== "pointerup") {
        screenX = last.x
        screenY = last.y
      }
      last = null
      if (currentTarget.hasPointerCapture(pointerId)) currentTarget.releasePointerCapture(pointerId)
    }
    if (event.type !== "lostpointercapture") position = { x: event.clientX, y: event.clientY }
    onDrag({ phase, screenX, screenY })
    if (phase === "end") refresh()
  }

  function stop() {
    window.removeEventListener("pointermove", pointer)
    window.removeEventListener("mousemove", mouse)
    document.removeEventListener("mouseleave", leave)
    clearTimeout(disengage)
    if (hit) onHit(false)
    if (hit || disengage !== undefined) onEngaged(false)
    position = null
    last = null
    hit = false
    disengage = undefined
  }
  return { refresh, drag, stop }
}
