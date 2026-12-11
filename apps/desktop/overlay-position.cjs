const sizes = { sm: [260, 420], md: [320, 490], lg: [380, 560] }

function overlaps(a, b) {
  return a.x + a.width > b.x && a.x < b.x + b.width && a.y + a.height > b.y && a.y < b.y + b.height
}

function overlayPlacement(screen, scale, saved) {
  const [width, height] = sizes[scale]
  const located = Number.isSafeInteger(saved?.x) && Number.isSafeInteger(saved?.y)
  const rect = located ? { x: saved.x, y: saved.y, width, height } : null
  const displays = screen.getAllDisplays()
  const display = rect && displays.find(d => overlaps(rect, d.bounds ?? d.workArea))
  if (display) {
    const area = display.workArea
    const snappedEdge = Math.abs(rect.x - area.x) <= 16 ? "left"
      : Math.abs(area.x + area.width - (rect.x + width)) <= 16 ? "right" : null
    return { bounds: rect, snappedEdge }
  }
  const area = screen.getPrimaryDisplay().workArea
  const w = Math.min(width, area.width), h = Math.min(height, area.height)
  const right = area.x + area.width - w, bottom = area.y + area.height - h
  const x = Math.max(area.x, Math.min(right, located ? saved.x : right - 16))
  const y = Math.max(area.y, Math.min(bottom, located ? saved.y : bottom))
  return { bounds: { x, y, width: w, height: h }, snappedEdge: null }
}

module.exports = { overlayPlacement }
