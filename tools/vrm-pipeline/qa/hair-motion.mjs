import * as THREE from 'three'

const poses = [
  { tick: 0, pitch: 0, yaw: 0, roll: 0, caption: '静止', key: 'rest' },
  { tick: 14, pitch: 19, yaw: 2, roll: 0, caption: '低头', key: 'nod' },
  { tick: 32, pitch: 5, yaw: -11, roll: 18, caption: '歪头', key: 'tilt' },
  { tick: 46, pitch: 0, yaw: 0, roll: 0, caption: '回正', key: 'return' },
]

const isHair = material => material?.visible && !material.isOutline && /hair|bangs|locks/i.test(material.name) && !/HairBack|scalp/i.test(material.name)
const rounded = n => Math.round(n * 100) / 100

function hairSurfaces(vrm, jointBones) {
  const surfaces = []
  vrm.scene.traverseVisible(mesh => {
    if (!mesh.isSkinnedMesh) return
    const materials = [].concat(mesh.material)
    if (!materials.some(isHair)) return
    const geometry = mesh.geometry
    const count = geometry.index?.count ?? geometry.attributes.position.count
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }]
    const used = new Set()
    for (const group of groups) {
      if (!isHair(materials[group.materialIndex])) continue
      for (let i = group.start; i < Math.min(group.start + group.count, count); i++) {
        used.add(geometry.index ? geometry.index.getX(i) : i)
      }
    }
    let weighted = 0
    const { skinWeight, skinIndex } = geometry.attributes
    for (const i of used) {
      let springWeight = 0
      for (let k = 0; k < skinIndex.itemSize; k++) {
        if (jointBones.has(mesh.skeleton.bones[skinIndex.getComponent(i, k)])) springWeight += skinWeight.getComponent(i, k)
      }
      if (springWeight > 0.02) weighted++
    }
    if (used.size) surfaces.push({ mesh, indices: [...used], weighted })
  })
  return surfaces
}

function localPositions(surfaces, head) {
  const out = new Float64Array(surfaces.reduce((n, s) => n + s.indices.length * 3, 0))
  const inverseHead = head.matrixWorld.clone().invert()
  const v = new THREE.Vector3(), toHead = new THREE.Matrix4()
  let i = 0
  for (const { mesh, indices } of surfaces) {
    toHead.multiplyMatrices(inverseHead, mesh.matrixWorld)
    for (const index of indices) {
      mesh.getVertexPosition(index, v).applyMatrix4(toHead)
      if (!Number.isFinite(v.x + v.y + v.z)) throw new Error('Nonfinite skinned hair vertex on ' + mesh.name)
      v.toArray(out, i)
      i += 3
    }
  }
  return out
}

function displacement(rest, current) {
  const mm = new Float64Array(rest.length / 3)
  for (let i = 0; i < mm.length; i++) {
    const j = i * 3
    mm[i] = 1000 * Math.hypot(rest[j] - current[j], rest[j + 1] - current[j + 1], rest[j + 2] - current[j + 2])
  }
  mm.sort()
  return { p95Mm: rounded(mm[Math.floor(mm.length * 0.95)]), maxMm: rounded(mm.at(-1)), verticesOver1Mm: mm.filter(n => n > 1).length }
}

function frozenPixels(studio, vrm, joints, reference) {
  const current = joints.map(j => j.bone.quaternion.clone())
  function restore(rotations) {
    for (const [i, joint] of joints.entries()) {
      joint.bone.quaternion.copy(rotations[i])
      joint.bone.updateMatrix()
    }
    vrm.scene.updateMatrixWorld(true)
  }
  try {
    restore(reference)
    return studio.pixels().data
  } finally { restore(current) }
}

function changedPixels(a, b) {
  let changed = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 6) changed++
  }
  return changed
}

function applyAngles(vrm, pitch, yaw, roll) {
  for (const [name, weight] of [['neck', 0.32], ['head', 0.68]]) {
    const node = vrm.humanoid.getNormalizedBoneNode(name)
    node.rotation.set(...[pitch, yaw, roll].map(deg => THREE.MathUtils.degToRad(deg * weight)), 'YXZ')
  }
}

export async function renderHairMotion(loader, studio, poseForPreview, file) {
  const { userData: { vrm } } = await loader.loadAsync('/assets/' + file)
  if (!vrm?.springBoneManager) throw new Error('No VRM spring manager')
  studio.scene.add(vrm.scene)
  poseForPreview(vrm)
  vrm.expressionManager.resetValues()
  vrm.expressionManager.setValue('neutral', 1)
  for (let i = 0; i < 90; i++) vrm.update(1 / 60)
  vrm.scene.updateMatrixWorld(true)
  const head = vrm.humanoid.getRawBoneNode('head')
  const joints = [...vrm.springBoneManager.joints].filter(j => head.getObjectById(j.bone.id))
  const surfaces = hairSurfaces(vrm, new Set(joints.map(j => j.bone)))
  const rest = localPositions(surfaces, head)
  if (!rest.length) throw new Error('No indexed strand vertices on renderable hair materials')
  const reference = joints.map(j => j.bone.quaternion.clone())
  const width = 700, height = 690, header = 48, gap = 4
  studio.renderer.setSize(width, height)
  studio.scene.background = new THREE.Color(0xf0ebe7)
  studio.frame(vrm, 'head-review', 10) // Freeze the camera for the entire sequence.
  const canvas = document.createElement('canvas')
  canvas.width = width * 2 + gap
  canvas.height = (height + header) * 2 + gap
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#dbd5d0'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const report = { failures: [], fps: 60, hairVertices: rest.length / 3,
    springWeightedVertices: surfaces.reduce((n, s) => n + s.weighted, 0), hairJoints: joints.length, poses: {}, images: {} }
  report.surfaces = surfaces.map(s => ({ mesh: s.mesh.name, materials: [].concat(s.mesh.material).filter(isHair).map(m => m.name),
    vertices: s.indices.length, springWeightedVertices: s.weighted, peakP95Mm: 0 }))
  for (const [i, pose] of poses.entries()) {
    const prev = poses[Math.max(i - 1, 0)]
    for (let tick = prev.tick + 1; tick <= pose.tick; tick++) {
      const p = (tick - prev.tick) / (pose.tick - prev.tick)
      const t = p * p * (3 - 2 * p)
      const lerp = key => THREE.MathUtils.lerp(prev[key], pose[key], t)
      applyAngles(vrm, lerp('pitch'), lerp('yaw'), lerp('roll'))
      vrm.update(1 / 60)
    }
    vrm.scene.updateMatrixWorld(true)
    const real = studio.pixels().data
    const x = i % 2 * (width + gap), y = Math.floor(i / 2) * (height + header + gap)
    ctx.fillStyle = '#faf6f3'
    ctx.fillRect(x, y, width, header)
    ctx.fillStyle = '#3e3734'
    ctx.font = '500 20px "PingFang SC", system-ui, sans-serif'
    ctx.fillText(pose.caption + ' · ' + (pose.tick / 60).toFixed(2) + ' s', x + 18, y + 31)
    ctx.drawImage(studio.renderer.domElement, x, y + header)
    const deformed = localPositions(surfaces, head)
    const d = displacement(rest, deformed)
    let offset = 0
    for (const surface of report.surfaces) {
      const end = offset + surface.vertices * 3
      const local = displacement(rest.subarray(offset, end), deformed.subarray(offset, end))
      surface.peakP95Mm = Math.max(surface.peakP95Mm, local.p95Mm)
      offset = end
    }
    d.frame = pose.tick
    d.springChangedPixels = changedPixels(real, frozenPixels(studio, vrm, joints, reference))
    report.poses[pose.key] = d
  }
  if (report.poses.rest.springChangedPixels !== 0) report.failures.push('Rest and identical frozen control differ')
  if (!report.springWeightedVertices) report.failures.push('No rendered hair vertices are weighted to the simulated joints')
  const driven = Object.values(report.poses)
  if (Math.max(...driven.map(p => p.p95Mm)) < 0.2) report.failures.push('No distributed movement in deformed hair vertices')
  if (Math.max(...driven.map(p => p.springChangedPixels)) < 20) report.failures.push('No visible response to hair spring motion')
  for (let i = 0; i < 120; i++) vrm.update(1 / 60)
  vrm.scene.updateMatrixWorld(true)
  report.afterTwoSecondsUpright = displacement(rest, localPositions(surfaces, head))
  report.images['hair-motion-review'] = canvas.toDataURL('image/png')
  studio.renderer.dispose()
  return report
}
