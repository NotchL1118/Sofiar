import * as THREE from 'three'

const views = [
  ['角色右侧 35°', -35], ['正面', 0], ['角色左侧 35°', 35],
  ['角色右侧 65°', -65], ['后脑', 180], ['角色左侧 65°', 65],
]

function sheet(vrm, studio, diagnostic) {
  const width = 640, height = 652, label = 46, gap = 3
  const canvas = document.createElement('canvas')
  canvas.width = 3 * width + 2 * gap
  canvas.height = 2 * (height + label) + gap
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e2dcd6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  studio.renderer.setSize(width, height)
  studio.scene.background = new THREE.Color(0xf0ebe7)
  for (const [i, [caption, degrees]] of views.entries()) {
    const x = i % 3 * (width + gap), y = Math.floor(i / 3) * (height + label + gap)
    studio.frame(vrm, 'head-review', degrees)
    studio.render()
    ctx.fillStyle = '#f8f5f2'
    ctx.fillRect(x, y, width, label)
    ctx.fillStyle = '#3e3734'
    ctx.font = '500 19px "PingFang SC", system-ui, sans-serif'
    ctx.fillText(diagnostic ? caption + ' · 去发诊断' : caption, x + 16, y + 30)
    ctx.drawImage(studio.renderer.domElement, x, y + label)
  }
  return canvas.toDataURL('image/png')
}

function isolateHead(vrm, studio) {
  const enabled = new Set()
  const materials = new Set()
  vrm.scene.traverseVisible(node => {
    if (node.isMesh) for (const material of [].concat(node.material)) materials.add(material)
  })
  for (const material of materials) {
    const name = material.name
    const isSkin = /(?:Body|Face)_00_SKIN|(?:^|\W)(?:ear|ears|neck|scalp)[ _-]*(?:shell|skin)(?:\W|$)/i.test(name)
    const isFace = /FaceMouth|FaceEyeline|FaceEyelash|FaceBrow|Eye(?:White|Iris|Extra|Highlight)|cheek flush/i.test(name)
    material.visible = !material.isOutline && !/hair|clip|wig/i.test(name) && (isSkin || isFace)
    if (material.visible) {
      enabled.add(name)
      if (isSkin) {
        material.side = THREE.FrontSide
        material.needsUpdate = true
      }
    }
  }
  if (![...enabled].some(n => /Body_00_SKIN/i.test(n)) || ![...enabled].some(n => /Face_00_SKIN/i.test(n))) {
    throw new Error('The bare diagnostic needs both the head/body skin shell and the face skin shell.')
  }
  // Keep their original triangles, UV alpha masks and winding. Do not fill or weld seams.
  const neck = vrm.humanoid.getRawBoneNode('neck').getWorldPosition(new THREE.Vector3())
  studio.renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), -neck.y)]
  return { retainedMaterials: [...enabled], neckCutHeightM: neck.y }
}

export async function renderHeadViews(loader, studio, poseForPreview, file, bare) {
  const { userData: { vrm } } = await loader.loadAsync('/assets/' + file)
  if (!vrm?.humanoid?.getRawBoneNode('neck')) throw new Error('Expected a humanoid VRM with a neck.')
  studio.scene.add(vrm.scene)
  poseForPreview(vrm)
  vrm.expressionManager.resetValues()
  vrm.expressionManager.setValue('neutral', 1)
  vrm.update(0)
  const report = { failures: [], angles: views.map(view => view[1]), images: {} }
  report.images['head-turnaround'] = sheet(vrm, studio, false)
  if (bare) {
    report.bareHead = isolateHead(vrm, studio)
    report.images['bare-head-diagnostic'] = sheet(vrm, studio, true)
  }
  studio.renderer.dispose()
  return report
}
