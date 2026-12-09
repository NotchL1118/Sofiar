const sizes = { sm: [260, 420], md: [320, 490], lg: [380, 560] }

function overlayPlacement(screen, scale, saved, snap = false) {
  const [w, h] = sizes[scale]
  const located = Number.isSafeInteger(saved?.x) && Number.isSafeInteger(saved?.y)
  const display = located
    ? screen.getDisplayMatching({ x: saved.x, y: saved.y, width: w, height: h })
    : screen.getPrimaryDisplay()
  const area = display.workArea
  const width = Math.min(w, area.width), height = Math.min(h, area.height)
  const right = area.x + area.width - width, bottom = area.y + area.height - height
  let x = Math.max(area.x, Math.min(right, located ? saved.x : right - 16))
  let y = Math.max(area.y, Math.min(bottom, located ? saved.y : bottom))
  let snappedEdge = null
  if (snap) {
    if (x - area.x <= 16) { x = area.x; snappedEdge = "left" }
    else if (right - x <= 16) { x = right; snappedEdge = "right" }
    if (bottom - y <= 16) { y = bottom; snappedEdge ??= "bottom" }
  } else if (located && ["left", "right", "bottom"].includes(saved.snappedEdge)) {
    snappedEdge = saved.snappedEdge
    if (snappedEdge === "left") x = area.x
    if (snappedEdge === "right") x = right
    if (snappedEdge === "bottom") y = bottom
  }
  return { bounds: { x, y, width, height }, snappedEdge }
}

module.exports = { overlayPlacement }
