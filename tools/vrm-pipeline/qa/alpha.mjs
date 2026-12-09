// Eight-neighbor connectivity on the actual framebuffer, including antialiasing.
function components({ width, height, data }) {
  const labels = new Uint32Array(width * height)
  const queue = new Uint32Array(labels.length)
  let component = 0, largest = 0, largestSize = 0
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] || !data[start * 4 + 3]) continue
    labels[start] = ++component
    let end = 1
    queue[0] = start
    for (let i = 0; i < end; i++) {
      const x = queue[i] % width, y = Math.floor(queue[i] / width)
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const pixel = yy * width + xx
          if (labels[pixel] || !data[pixel * 4 + 3]) continue
          labels[pixel] = component
          queue[end++] = pixel
        }
      }
    }
    if (end > largestSize) { largest = component; largestSize = end }
  }
  return { labels, largest }
}

function recheckTile(studio, native, body, tile) {
  const { width, height } = native
  const scale = 12, padding = 14
  const xs = tile.map(p => p % width), ys = tile.map(p => Math.floor(p / width))
  const left = Math.max(0, Math.min(...xs) - padding), top = Math.max(0, Math.min(...ys) - padding)
  const w = Math.min(width, Math.max(...xs) + padding + 1) - left
  const h = Math.min(height, Math.max(...ys) + padding + 1) - top
  // An interior native pixel must be surrounded by dense, connected body.
  // Nearby opaque dust is never a seed just because it is bright.
  const seeds = []
  for (let y = Math.max(top, 1); y < Math.min(top + h, height - 1); y++) {
    for (let x = Math.max(left, 1); x < Math.min(left + w, width - 1); x++) {
      let interior = true
      for (let yy = y - 1; yy <= y + 1 && interior; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
        const p = yy * width + xx
        if (body.labels[p] !== body.largest || native.data[p * 4 + 3] < 240) { interior = false; break }
      }
      if (interior) seeds.push((x - left) * scale + Math.floor(scale / 2) + ((y - top) * scale + Math.floor(scale / 2)) * w * scale)
    }
  }
  if (!seeds.length) return []

  studio.renderer.setSize(w * scale, h * scale)
  studio.camera.setViewOffset(width, height, left, top, w, h)
  const hi = studio.pixels()
  const { labels } = components(hi)
  const attached = new Set(seeds.filter(p => hi.data[4 * p + 3] >= 240).map(p => labels[p]))
  const aliasPixels = []
  for (const p of tile) {
    const x = ((p % width) - left) * scale, y = (Math.floor(p / width) - top) * scale
    let visible = 0, detached = 0
    for (let yy = y; yy < y + scale; yy++) for (let xx = x; xx < x + scale; xx++) {
      const label = labels[yy * hi.width + xx]
      if (!label) continue
      visible++
      if (!attached.has(label)) detached++
    }
    // A disappearing speck, or a mix of connected and detached high-resolution
    // fragments, is not proof of geometry attached to the avatar.
    if (visible && !detached) aliasPixels.push(p)
  }
  return aliasPixels
}

export function inspectAlpha(studio, check) {
  const native = studio.pixels()
  const { width, height, data } = native
  const body = components(native)
  const tiles = new Map(), tileSize = 16
  let solid = 0, border = 0, candidates = 0, translucent = 0
  for (let p = 0; p < width * height; p++) {
    const alpha = data[p * 4 + 3]
    if (!alpha) continue
    const x = p % width, y = Math.floor(p / width)
    if (alpha >= 240) solid++
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) border++
    if (body.labels[p] === body.largest) continue
    candidates++
    if (alpha < 128) translucent++
    const key = Math.floor(y / tileSize) * Math.ceil(width / tileSize) + Math.floor(x / tileSize)
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key).push(p)
  }
  let aliasPixels = 0
  if (tiles.size) {
    const { renderer, camera } = studio
    const view = camera.view && { ...camera.view }, aspect = camera.aspect
    try {
      for (const tile of tiles.values()) for (const p of recheckTile(studio, native, body, tile)) {
        aliasPixels++
        if (data[p * 4 + 3] < 128) translucent--
      }
    } finally {
      renderer.setSize(width, height)
      camera.view = view
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    }
  }
  const isolated = candidates - aliasPixels
  check(solid > width * height * 0.02, 'at least 2% opaque body pixels')
  check(border === 0, 'transparent margins on full-body image: ' + border)
  check(isolated === 0, 'detached visible pixels: ' + isolated)
  return { solidPixels: solid, borderPixels: border, candidateDetachedPixels: candidates,
    connectedAt12xPixels: aliasPixels, isolatedPixels: isolated, isolatedTranslucentPixels: translucent }
}
