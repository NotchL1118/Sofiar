import * as THREE from 'three'

const labels = ['米色毛衣 · 原版', '孔雀蓝礼装 · 新版']
const radians = THREE.MathUtils.degToRad

function pose(vrm) {
  const bone = name => vrm.humanoid.getNormalizedBoneNode(name)
  vrm.humanoid.resetNormalizedPose()
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    // Lower the clavicle first so the sleeves follow the actual shoulder skinning.
    bone(side + 'Shoulder').rotation.z = -sign * radians(4)
    bone(side + 'UpperArm').rotation.z = -sign * radians(side === 'left' ? 66 : 65)
    bone(side + 'LowerArm').rotation.y = -sign * radians(side === 'left' ? 15 : 10)
    bone(side + 'Hand').rotation.y = sign * radians(5)
    for (const [index, finger] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
      bone(side + finger + 'Proximal').rotation.z = -sign * radians(8 + 2 * index)
      bone(side + finger + 'Intermediate').rotation.z = -sign * radians(10 + 2 * index)
    }
    bone(side + 'UpperLeg').rotation.z = sign * radians(2)
  }
  bone('head').rotation.z = radians(1.6)
  bone('neck').rotation.y = radians(3)
  vrm.expressionManager.resetValues()
  vrm.expressionManager.setValue('happy', 0.23)
  vrm.expressionManager.setValue('blush', 0.18)
  vrm.update(0)
  vrm.springBoneManager?.reset()
  for (let i = 0; i < 48; i++) vrm.update(1 / 60)
  vrm.scene.updateMatrixWorld(true)
}

function daylight(studio) {
  const { scene, renderer } = studio
  for (const light of scene.children.filter(obj => obj.isLight)) scene.remove(light)
  scene.background = new THREE.Color(0xe9e6e1)
  scene.add(new THREE.AmbientLight(0xf8f6f3, 0.74))
  const key = new THREE.DirectionalLight(0xfffbf4, 1.49)
  key.position.set(-2.0, 4.8, 3.1)
  key.target.position.y = 0.8
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  Object.assign(key.shadow.camera, { left: -1.35, right: 1.35, top: 1.4, bottom: -1.4, near: 0.1, far: 9 })
  key.shadow.bias = -0.0003
  key.shadow.camera.updateProjectionMatrix()
  const rim = new THREE.DirectionalLight(0xe3e8f0, 0.36)
  rim.position.set(2.4, 2, -2.1)
  scene.add(key, key.target, rim)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.075 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  floor.position.y = -0.006
  scene.add(floor)
  return floor
}

function frame(studio, avatarHeight, shot) {
  studio.renderer.setSize(shot.width, shot.height)
  const { camera } = studio
  camera.fov = 19
  camera.aspect = shot.width / shot.height
  const center = new THREE.Vector3(0, avatarHeight * shot.target, 0)
  const distance = avatarHeight * shot.span / (2 * Math.tan(radians(camera.fov / 2)))
  const angle = radians(shot.angle)
  const pitch = radians(shot.pitch ?? 0)
  camera.position.set(distance * Math.sin(angle) * Math.cos(pitch), distance * Math.sin(pitch), distance * Math.cos(angle) * Math.cos(pitch)).add(center)
  camera.lookAt(center)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)
}

function comparisonSheet(shots) {
  const labelHeight = 55, gap = 4, width = shots[0].width
  const canvas = document.createElement('canvas')
  canvas.width = 2 * width + gap
  canvas.height = labelHeight + shots.reduce((n, shot) => n + shot.height, 0) + gap * (shots.length - 1)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#d6d1ca'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#f7f4ef'
  ctx.fillRect(0, 0, canvas.width, labelHeight)
  ctx.fillStyle = '#35323a'
  ctx.font = '500 24px "Hiragino Sans GB", "PingFang SC", system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  labels.forEach((label, i) => ctx.fillText(label, 22 + (width + gap) * i, labelHeight / 2 + 1))
  return { canvas, ctx, gap, labelHeight }
}

export async function renderOutfitReview(loader, studio) {
  const avatars = []
  for (const path of ['/baseline/model.vrm', '/assets/model.vrm']) {
    const { userData: { vrm } } = await loader.loadAsync(path)
    if (vrm?.meta.metaVersion !== '1' || !vrm.lookAt) throw new Error('Expected a Sofia VRM 1.0 model at ' + path)
    pose(vrm)
    vrm.scene.traverse(mesh => { if (mesh.isMesh) mesh.castShadow = true })
    avatars.push(vrm)
  }
  const head = avatars[0].humanoid.getRawBoneNode('head').getWorldPosition(new THREE.Vector3()).y
  const floor = daylight(studio)
  const images = {}, comparisons = {}
  const target = new THREE.Object3D()

  function render(vrm) {
    studio.scene.add(vrm.scene)
    target.position.copy(studio.camera.position)
    target.updateMatrixWorld(true)
    vrm.lookAt.target = target
    vrm.update(0)
    studio.render()
    studio.scene.remove(vrm.scene)
  }

  const full = { name: 'full', width: 500, height: 1010, span: 1.245, target: 0.567, angle: 9, pitch: 3 }
  const bust = { name: 'bust', width: 760, height: 865, span: 0.55, target: 0.899, angle: 14 }
  const skirts = { name: 'skirt', width: 760, height: 640, span: 0.52, target: 0.511, angle: 27, pitch: 1 }
  for (const [key, shots] of [['outfit-comparison', [full]], ['outfit-details', [bust, skirts]]]) {
    const { canvas, ctx, labelHeight, gap } = comparisonSheet(shots)
    let y = labelHeight
    for (const shot of shots) {
      floor.visible = shot.name === 'full'
      frame(studio, head, shot)
      const frames = []
      for (const [column, vrm] of avatars.entries()) {
        render(vrm)
        const x = column * (shot.width + gap)
        ctx.drawImage(studio.renderer.domElement, x, y)
        frames.push(ctx.getImageData(x, y, shot.width, shot.height).data)
      }
      let changed = 0
      for (let p = 0; p < frames[0].length; p += 4) {
        if ([0, 1, 2].some(channel => Math.abs(frames[0][p + channel] - frames[1][p + channel]) >= 5)) changed++
      }
      comparisons[shot.name] = { changedPixels: changed, totalPixels: shot.width * shot.height, angle: shot.angle }
      y += shot.height + gap
    }
    images[key] = canvas.toDataURL('image/png')
  }

  floor.visible = false
  frame(studio, head, { width: 960, height: 1040, span: 0.50, target: 0.922, angle: 12 })
  render(avatars[1])
  images['outfit-portrait'] = studio.renderer.domElement.toDataURL('image/png')
  floor.visible = true
  frame(studio, head, { ...full, width: 670, height: 1120, angle: 150 })
  render(avatars[1])
  images['outfit-back'] = studio.renderer.domElement.toDataURL('image/png')
  studio.renderer.dispose()
  return { failures: [], comparisons, images }
}
