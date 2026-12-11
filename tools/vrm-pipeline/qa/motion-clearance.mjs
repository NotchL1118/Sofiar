import * as THREE from 'three'
import { createVRMAnimationClip } from '@pixiv/three-vrm-animation'

// Tests two-sided, transverse crossings of visible triangles. Hem panels and
// open collars have no reliable inside/outside volume. Their cut edges need
// no caps, normal correction or virtual thickness for this surface test.
const EPS = 0.00001 // 0.01 mm, for numeric ties at triangle edges
const v3 = () => new THREE.Vector3()
const normalA = v3(), normalB = v3(), axis = v3(), v = v3(), bary = v3()
const cutA = [v3(), v3()], cutB = [v3(), v3()], midpoint = v3(), uv = new THREE.Vector2()
const dA = [0, 0, 0], dB = [0, 0, 0], keys = ['a', 'b', 'c']

function signedCut(triangle, distances, cut) {
  let count = 0
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, a = distances[i], b = distances[j]
    if (Math.abs(a) < EPS) cut[count++].copy(triangle[keys[i]])
    else if (Math.abs(b) >= EPS && a * b < 0) cut[count++].lerpVectors(triangle[keys[i]], triangle[keys[j]], a / (a - b))
    if (count === 2) break
  }
  return count === 2
}

function visibleAt(tri, point) {
  const m = tri.mask
  if (!m) return true
  THREE.Triangle.getBarycoord(point, tri.a, tri.b, tri.c, bary)
  uv.set(0, 0)
  for (let k = 0; k < 3; k++) {
    uv.x += tri.uv.getX(tri.indices[k]) * bary.getComponent(k)
    uv.y += tri.uv.getY(tri.indices[k]) * bary.getComponent(k)
  }
  m.map.transformUv(uv)
  const x = Math.min(m.width - 1, Math.max(0, Math.floor(uv.x * m.width)))
  const y = Math.min(m.height - 1, Math.max(0, Math.floor(uv.y * m.height)))
  return m.alpha[y * m.width + x] >= m.cutoff
}

function crossing(a, b) {
  if (!a.box.intersectsBox(b.box)) return null
  THREE.Triangle.getNormal(a.a, a.b, a.c, normalA)
  THREE.Triangle.getNormal(b.a, b.b, b.c, normalB)
  for (let i = 0; i < 3; i++) {
    dA[i] = v.subVectors(a[keys[i]], b.a).dot(normalB)
    dB[i] = v.subVectors(b[keys[i]], a.a).dot(normalA)
  }
  if (Math.min(...dA) >= -EPS || Math.max(...dA) <= EPS || Math.min(...dB) >= -EPS || Math.max(...dB) <= EPS) return null
  if (!signedCut(a, dA, cutA) || !signedCut(b, dB, cutB)) return null
  axis.crossVectors(normalA, normalB).normalize()
  const a0 = cutA[0].dot(axis), a1 = cutA[1].dot(axis), b0 = cutB[0].dot(axis), b1 = cutB[1].dot(axis)
  const lo = Math.max(Math.min(a0, a1), Math.min(b0, b1)), hi = Math.min(Math.max(a0, a1), Math.max(b0, b1))
  if (hi - lo <= EPS) return null
  for (const t of [0.5, 0.15, 0.85]) {
    midpoint.copy(cutA[0]).addScaledVector(axis, lo + t * (hi - lo) - a0)
    if (visibleAt(a, midpoint) && visibleAt(b, midpoint)) return {
      worldMetres: midpoint.toArray().map(x => +x.toFixed(4)), crossingSegmentMm: +((hi - lo) * 1000).toFixed(3),
      actorBone: a.bone, material: b.material, actorTriangle: a.id, garmentTriangle: b.id,
    }
  }
  return null
}

function tree(tris) {
  const node = { box: new THREE.Box3(), count: tris.length }
  if (tris.length <= 8) node.tris = tris
  else {
    for (const tri of tris) node.box.expandByPoint(tri.center)
    const size = node.box.getSize(v)
    const axis = size.x > size.y && size.x > size.z ? 'x' : (size.y > size.z ? 'y' : 'z')
    tris.sort((a, b) => a.center[axis] - b.center[axis])
    const mid = tris.length >> 1
    node.left = tree(tris.slice(0, mid)); node.right = tree(tris.slice(mid))
  }
  return node
}

function refit(node) {
  node.box.makeEmpty()
  if (node.tris) for (const t of node.tris) {
    t.box.makeEmpty().expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c)
    node.box.union(t.box)
  } else node.box.copy(refit(node.left)).union(refit(node.right))
  return node.box
}

function intersectTrees(a, b, counters) {
  if (!a.box.intersectsBox(b.box)) return null
  if (!a.tris && (b.tris || a.count > b.count)) return intersectTrees(a.left, b, counters) ?? intersectTrees(a.right, b, counters)
  if (!b.tris) return intersectTrees(a, b.left, counters) ?? intersectTrees(a, b.right, counters)
  for (const ta of a.tris) for (const tb of b.tris) {
    counters.trianglePairTests++
    const hit = crossing(ta, tb)
    if (hit) return hit
  }
  return null
}

const directions = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)]
const probeRay = new THREE.Ray(), rayEnd = v3(), closest = v3(), triShape = new THREE.Triangle()

function rayHits(node, sample, distances) {
  if (!probeRay.intersectsBox(node.box)) return
  if (!node.tris) { rayHits(node.left, sample, distances); rayHits(node.right, sample, distances); return }
  for (const tri of node.tris) {
    if (probeRay.intersectTriangle(tri.a, tri.b, tri.c, false, rayEnd) && visibleAt(tri, rayEnd)) {
      const distance = rayEnd.distanceTo(sample)
      if (distance > EPS && !distances.some(d => Math.abs(d - distance) < EPS)) distances.push(distance)
    }
  }
}

function nearestSurface(node, p, result) {
  if (node.box.distanceToPoint(p) >= result.distance) return
  if (!node.tris) { nearestSurface(node.left, p, result); nearestSurface(node.right, p, result); return }
  for (const t of node.tris) {
    triShape.set(t.a, t.b, t.c).closestPointToPoint(p, closest)
    const d = closest.distanceTo(p)
    if (d < result.distance && visibleAt(t, closest)) { result.distance = d; result.triangle = t.id }
  }
}

function insideDepth(node, p) {
  if (!node.box.containsPoint(p)) return null
  // Both the skirt and bodice are open at the ends. Only count an interior
  // when four horizontal half-rays independently cross an odd number of
  // actual panels. Never infer a volume for ribbons, collars or the flounce.
  for (const direction of directions) {
    const distances = []
    probeRay.set(p, direction)
    rayHits(node, p, distances)
    if (!(distances.length % 2)) return null
  }
  const result = { distance: Infinity, triangle: -1 }
  nearestSurface(node, p, result)
  return result.distance > EPS && Number.isFinite(result.distance) ? result : null
}

function interiorProbes(collection) {
  const probes = []
  for (const [region, tris] of collection) {
    if (!/Fingers|Palm|Arm$/.test(region)) continue
    const bones = new Map()
    for (const tri of tris) {
      // Check real skin / cuff vertices. Hidden skin under the clothing mask
      // must not be mistaken for an exposed arm or wrist entering the skirt.
      if (/Fingers/.test(region) && !/Distal$/.test(tri.bone)) continue
      if (!bones.has(tri.bone)) bones.set(tri.bone, new Set())
      for (const point of [tri.a, tri.b, tri.c]) if (visibleAt(tri, point)) bones.get(tri.bone).add(point)
    }
    for (const [bone, points] of bones) {
      if (!points.size) continue
      const vertices = [...points]
      const center = vertices.reduce((v, p) => v.add(p), v3()).multiplyScalar(1 / points.size)
      const centralVertex = vertices.reduce((a, b) => a.distanceToSquared(center) < b.distanceToSquared(center) ? a : b)
      const farVertex = vertices.reduce((a, b) => a.distanceToSquared(center) > b.distanceToSquared(center) ? a : b)
      for (const p of new Set([centralVertex, farVertex])) probes.push({ region, bone, p })
    }
  }
  return probes
}

function skinMask(material) {
  if (!material.alphaTest || !material.map) return null
  const { image } = material.map
  const canvas = document.createElement('canvas')
  canvas.width = image.width; canvas.height = image.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(image, 0, 0)
  const bytes = ctx.getImageData(0, 0, image.width, image.height).data
  const alpha = new Uint8Array(image.width * image.height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = bytes[i * 4 + 3]
  return { alpha, map: material.map, width: image.width, height: image.height, cutoff: 255 * material.alphaTest / material.opacity }
}

function kindOf(material, name) {
  if (/petticoat/i.test(name)) return 'underskirt'
  if (/palmette border/i.test(material)) return 'outerSkirt'
  if (/cordovan|sash edging|waist fastening/i.test(name)) return 'sash'
  if (/garnet|ribbon selvedge|brooch|cabochon|amber facets|amber glint/i.test(name)) return 'bow'
  if (/collar underlap|evening collar|collar piping/i.test(name)) return 'collar'
  if (/embroidered bodice/i.test(material)) return 'bodice'
  if (/embroidered sleeve|couched wristbands/i.test(material)) return 'sleeve'
  if (/Body_00_SKIN/.test(material)) return 'skin'
  return null
}

function surfaces(vrm) {
  const human = new Map(), positions = {}
  for (const [label, { node }] of Object.entries(vrm.humanoid.rawHumanBones)) {
    human.set(node, label); positions[label] = node.getWorldPosition(v3())
  }
  const collection = new Map(), masks = new Map(), deformers = [], trackedBones = new Set()
  vrm.scene.traverseVisible(mesh => {
    if (!mesh.isSkinnedMesh) return
    const geo = mesh.geometry, materials = [].concat(mesh.material)
    const { skinWeight, skinIndex, position } = geo.attributes
    const vertices = new Map(), boneNames = mesh.skeleton.bones.map(b => human.get(b) ?? '')
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index?.count ?? position.count, materialIndex: 0 }]
    function vertex(i) {
      if (!vertices.has(i)) vertices.set(i, new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld))
      return vertices.get(i)
    }
    for (const group of groups) {
      const mat = materials[group.materialIndex]
      if (!mat?.visible || mat.isOutline) continue
      const type = kindOf(mat.name, [mesh.name, mesh.parent.name, mat.name].join(' ').replaceAll('_', ' '))
      if (!type) continue
      if (!masks.has(mat)) masks.set(mat, skinMask(mat))
      for (let i = group.start; i < group.start + group.count; i += 3) {
        const ids = [i, i + 1, i + 2].map(j => geo.index ? geo.index.getX(j) : j)
        const [a, b, c] = ids.map(vertex), center = v3().copy(a).add(b).add(c).multiplyScalar(1 / 3)
        let region = type, dominant = ''
        if (type === 'skin' || type === 'sleeve') {
          const weights = new Map()
          for (const id of ids) for (let k = 0; k < 4; k++) {
            const bone = boneNames[skinIndex.getComponent(id, k)], w = skinWeight.getComponent(id, k)
            if (w) weights.set(bone, (weights.get(bone) ?? 0) + w / 3)
          }
          dominant = [...weights].sort((x, y) => y[1] - x[1])[0][0]
          const match = /^(left|right)(Hand|Thumb|Index|Middle|Ring|Little|LowerArm|UpperArm)/.exec(dominant)
          if (!match) continue
          const [, side, joint] = match
          if (type === 'sleeve' || /Arm$/.test(joint)) {
            const origin = positions[side + 'UpperArm'], elbow = positions[side + 'LowerArm']
            const axis = v3().subVectors(elbow, origin)
            const along = v.subVectors(center, origin).dot(axis) / axis.lengthSq()
            // The cap is sewn into the bodice. Below a hanging arm the underarm
            // cloth also folds against the side seam, out of sight, so the shared
            // attachment area ends just above the middle of the upper arm.
            const part = along < 0.48 ? 'Cap' : 'Arm'
            region = side + (type === 'sleeve' ? 'Sleeve' : 'Skin') + part
          } else region = side + (joint === 'Hand' ? 'Palm' : 'Fingers')
          trackedBones.add(dominant)
        }
        if (!collection.has(region)) collection.set(region, [])
        collection.get(region).push({ a, b, c, center, box: new THREE.Box3(), bone: dominant || undefined,
          uv: geo.attributes.uv, indices: ids, mask: masks.get(mat), material: mat.name, id: i / 3 })
      }
    }
    if (vertices.size) deformers.push({ mesh, vertices })
  })
  const probes = interiorProbes(collection)
  const roots = new Map([...collection].map(([key, tris]) => [key, tree(tris)]))
  function update() {
    vrm.scene.updateMatrixWorld(true)
    for (const { mesh, vertices } of deformers) for (const [id, p] of vertices) mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld)
    for (const root of roots.values()) refit(root)
  }
  return { roots, update, probes, trackedBones: [...trackedBones].sort() }
}

// A shoulder bends smoothly only when rings of cloth surround the joint. One long
// panel bridging bodice and sleeve tears into a notch when the arm goes back.
const MAX_SHOULDER_EDGE = 0.030, SHOULDER_RADIUS = 0.07

function longestShoulderEdge(vrm, roots) {
  const joints = ['left', 'right'].map(side => vrm.humanoid.getRawBoneNode(side + 'UpperArm').getWorldPosition(v3()))
  let longest = 0
  function visit(node) {
    if (!node.tris) { visit(node.left); visit(node.right); return }
    for (const { a, b, c, center } of node.tris) {
      if (!joints.some(joint => joint.distanceTo(center) < SHOULDER_RADIUS)) continue
      // Ignore the diagonal of each quad: its longest edge depends on triangulation.
      longest = Math.max(longest, [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)].sort((x, y) => x - y)[1])
    }
  }
  for (const [region, root] of roots) if (region === 'bodice' || region.endsWith('SleeveCap')) visit(root)
  return longest
}

export function checkMotionClearance(vrm, clips, check) {
  const saved = vrm.humanoid.getNormalizedPose()
  vrm.humanoid.resetNormalizedPose(); vrm.update(0); vrm.scene.updateMatrixWorld(true)
  const { roots, update, probes, trackedBones } = surfaces(vrm)
  const shoulderEdge = longestShoulderEdge(vrm, roots)
  check(shoulderEdge < MAX_SHOULDER_EDGE, 'cloth panel of ' + (shoulderEdge * 1000).toFixed(1) + ' mm spans the shoulder joint')
  const garments = ['bow', 'collar', 'bodice', 'sash', 'outerSkirt', 'underskirt']
  const pairs = []
  for (const [actor] of roots) if (/^(left|right)/.test(actor)) for (const garment of garments) {
    if (actor.endsWith('Cap') && (garment === 'bodice' || garment === 'collar')) continue
    pairs.push([actor, garment])
  }
  // The two arms have no sewn seam between them. A crossed or folded hand
  // can also enter the opposite sleeve without touching any torso panel.
  for (const side of ['left', 'right']) {
    const opposite = side === 'left' ? 'right' : 'left'
    for (const limb of ['Palm', 'Fingers']) for (const sleeve of ['SleeveArm', 'SleeveCap']) {
      pairs.push([side + limb, opposite + sleeve])
    }
  }
  for (const left of ['SleeveArm', 'SleeveCap']) for (const right of ['SleeveArm', 'SleeveCap']) {
    pairs.push(['left' + left, 'right' + right])
  }
  pairs.push(['underskirt', 'outerSkirt'])
  for (const name of [...garments, ...['left', 'right'].flatMap(s => ['Palm', 'Fingers', 'SleeveArm', 'SleeveCap'].map(n => s + n))]) {
    if (!roots.has(name)) throw new Error('Missing Atelier clearance surface: ' + name)
  }
  const report = { fps: 30, longestShoulderEdgeMm: +(shoulderEdge * 1000).toFixed(2), crossingToleranceMm: EPS * 1000, interiorProbeVertices: probes.length, trackedBones,
    triangles: Object.fromEntries([...roots].map(([key, root]) => [key, root.count])), motions: {} }
  try {
    for (const [name, animation] of clips) {
      const clip = createVRMAnimationClip(animation, vrm), mixer = new THREE.AnimationMixer(vrm.scene)
      const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true; action.play()
      const stats = report.motions[name] = { checkedFrames: 0, framesWithCrossings: 0, framesWithInsideVertices: 0,
        trianglePairTests: 0, contacts: {}, inside: {} }
      // Sample every exact baked key in addition to a 30 Hz grid. Float32
      // knot times are snapped only within 1 us of the corresponding grid frame.
      const times = new Set([0, Math.round(clip.duration * 1e6)])
      for (let frame = 0; frame < clip.duration * 30; frame++) times.add(Math.round(frame / 30 * 1e6))
      for (const track of clip.tracks) for (const t of track.times) {
        const grid = Math.round(t * 30) / 30
        times.add(Math.round((Math.abs(t - grid) < 1e-6 ? grid : t) * 1e6))
      }
      for (const micros of [...times].sort((a, b) => a - b)) {
        const t = Math.min(micros / 1e6, clip.duration)
        mixer.setTime(t); vrm.humanoid.update(); update()
        let contact = false
        for (const [actor, garment] of pairs) {
          const hit = intersectTrees(roots.get(actor), roots.get(garment), stats)
          if (!hit) continue
          contact = true
          const key = actor + '/' + garment
          const entry = stats.contacts[key] ??= { frames: 0, firstSecond: t, lastSecond: t, witness: hit }
          entry.frames++; entry.lastSecond = t
        }
        stats.checkedFrames++
        if (contact) stats.framesWithCrossings++
        let inside = false
        for (const { region, bone, p } of probes) for (const garment of ['outerSkirt', 'bodice']) {
          const hit = insideDepth(roots.get(garment), p)
          if (!hit) continue
          inside = true
          const key = region + '/' + garment
          if (!stats.inside[key] || hit.distance * 1000 > stats.inside[key].maxSampleDepthMm) {
            stats.inside[key] = { maxSampleDepthMm: +(hit.distance * 1000).toFixed(3), second: t, bone,
              worldMetres: p.toArray().map(x => +x.toFixed(4)), garmentTriangle: hit.triangle }
          }
        }
        if (inside) stats.framesWithInsideVertices++
      }
      check(stats.framesWithCrossings === 0, name + ': garment surface crossings on ' + stats.framesWithCrossings + ' frames (' + Object.keys(stats.contacts).join(', ') + ')')
      check(stats.framesWithInsideVertices === 0, name + ': limb vertices inside the garment on ' + stats.framesWithInsideVertices + ' frames (' + Object.keys(stats.inside).join(', ') + ')')
      action.stop(); mixer.uncacheRoot(vrm.scene); vrm.humanoid.resetNormalizedPose(); vrm.update(0)
    }
  } finally {
    vrm.humanoid.setNormalizedPose(saved); vrm.update(0); vrm.springBoneManager?.reset()
  }
  return report
}
