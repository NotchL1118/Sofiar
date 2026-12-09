import { afterEach, expect, it, vi } from "vitest"
import { createOverlayInteraction } from "../src/overlay-pointer"

class Target extends EventTarget {
  private selector?: string
  constructor(selector?: string) {
    super()
    this.selector = selector
  }
  closest(selector: string) { return selector === this.selector ? this : null }
}

function overlay() {
  vi.useFakeTimers()
  const surface = new EventTarget()
  const document = Object.assign(new EventTarget(), { elementFromPoint: vi.fn(() => new Target()) })
  vi.stubGlobal("Element", Target)
  vi.stubGlobal("window", surface)
  vi.stubGlobal("document", document)

  const pick = vi.fn((x: number, y: number) => x === 42 && y === 17)
  const onHit = vi.fn(), onEngaged = vi.fn(), onDrag = vi.fn(), onDragVelocity = vi.fn()
  const interaction = createOverlayInteraction({ pick, onHit, onEngaged, onDrag, onDragVelocity })
  function move(type: "pointermove" | "mousemove", x: number, selector?: string) {
    const event = Object.assign(new Event(type), { clientX: x, clientY: 17 })
    Object.defineProperty(event, "target", { value: new Target(selector) })
    surface.dispatchEvent(event)
  }
  const leave = () => document.dispatchEvent(new Event("mouseleave"))
  return { ...interaction, move, leave, document, pick, onHit, onEngaged, onDrag, onDragVelocity }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("switches click-through only at a visible surface or control, including forwarded moves", () => {
  const { refresh, stop, move, leave, document, pick, onHit } = overlay()
  move("mousemove", 0)
  move("pointermove", 42)
  move("mousemove", 42)
  expect(pick).toHaveBeenCalledTimes(2)
  move("mousemove", 5, ".overlay-ui")
  move("mousemove", 6, ".overlay-ui")
  expect(pick).toHaveBeenCalledTimes(2)
  expect(onHit.mock.calls).toEqual([[true]])
  // The last bubble disappears while the pointer rests on the list padding.
  refresh()
  expect(document.elementFromPoint).toHaveBeenCalledWith(6, 17)
  expect(onHit.mock.calls).toEqual([[true], [false]])
  move("pointermove", 42)
  leave()
  refresh()
  expect(document.elementFromPoint).toHaveBeenCalledTimes(1)
  move("mousemove", 42)
  stop()
  move("mousemove", 42)
  expect(onHit.mock.calls).toEqual([[true], [false], [true], [false], [true], [false]])
})

it("engages immediately and waits for 180ms of uninterrupted absence to disengage", () => {
  const { move, leave, stop, onEngaged } = overlay()
  move("mousemove", 42)
  expect(onEngaged.mock.calls).toEqual([[true]])
  leave()
  vi.advanceTimersByTime(179)
  expect(onEngaged.mock.calls).toEqual([[true]])
  move("mousemove", 42)
  vi.advanceTimersByTime(180)
  expect(onEngaged.mock.calls).toEqual([[true]])
  move("mousemove", 0)
  vi.advanceTimersByTime(179)
  expect(onEngaged.mock.calls).toEqual([[true]])
  vi.advanceTimersByTime(1)
  expect(onEngaged.mock.calls).toEqual([[true], [false]])

  move("mousemove", 42)
  leave()
  stop()
  expect(onEngaged.mock.calls).toEqual([[true], [false], [true], [false]])
  expect(vi.getTimerCount()).toBe(0)
})

it("opens the context menu on the capsule or visible avatar pixels", () => {
  const { canOpenMenu, pick } = overlay()
  expect(canOpenMenu(new Target("#avatar"), 42, 17)).toBe(true)
  expect(canOpenMenu(new Target("#avatar"), 5, 17)).toBe(false)
  expect(canOpenMenu(new Target(".overlay-capsule"), 5, 17)).toBe(true)
  expect(canOpenMenu(new Target(".overlay-ui"), 42, 17)).toBe(false)
  expect(pick).toHaveBeenCalledTimes(2)
})

it.each(["pointerup", "pointercancel", "lostpointercapture"])("moves the grip and ends once on %s", type => {
  const { drag, onDrag, onDragVelocity } = overlay()
  const grip = { setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() }
  const down = { currentTarget: grip, type: "pointerdown", pointerId: 4, screenX: 10, screenY: 20,
    timeStamp: 100, isPrimary: true, button: 0 }
  drag({ ...down, isPrimary: false }, "start")
  drag({ ...down, button: 2 }, "start")
  expect(grip.setPointerCapture).not.toHaveBeenCalled()
  expect(onDrag).not.toHaveBeenCalled()

  drag(down, "start")
  expect(grip.setPointerCapture).toHaveBeenCalledWith(4)
  const move = { ...down, type: "pointermove", screenX: 16, screenY: 17, timeStamp: 125 }
  drag({ ...move, pointerId: 5 }, "move")
  drag(move, "move")
  expect(onDragVelocity.mock.calls).toEqual([[240, -120]])

  const end = { ...move, type, screenX: 40, screenY: 60 }
  drag(end, "end")
  drag({ ...end, type: "lostpointercapture" }, "end")
  expect(grip.releasePointerCapture.mock.calls).toEqual([[4]])
  expect(onDrag.mock.calls).toEqual([
    [{ phase: "start", screenX: 10, screenY: 20 }],
    [{ phase: "move", screenX: 16, screenY: 17 }],
    [{ phase: "end", screenX: type === "pointerup" ? 40 : 16, screenY: type === "pointerup" ? 60 : 17 }],
  ])
})
