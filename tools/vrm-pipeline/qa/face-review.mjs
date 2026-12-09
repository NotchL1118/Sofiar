import * as THREE from 'three'
import { VRMUtils } from '@pixiv/three-vrm'

export async function renderFaceReview(loader, studio, poseForPreview, sample = false) {
  const vrms = []
  for (const url of ['/baseline/model.vrm', '/assets/model.vrm']) {
    const { userData: { vrm } } = await loader.loadAsync(url)
    if (!vrm?.humanoid || !vrm.expressionManager) throw new Error('Expected a loaded facial VRM at ' + url)
    VRMUtils.rotateVRM0(vrm)
    if (sample) {
      // The two standards have opposite bind-space forward and lateral axes.
      // Pose the arms in each model's native axes and photograph hair at rest.
      const facing = vrm.meta.metaVersion === '0' ? -1 : 1
      for (const side of ['left', 'right']) {
        const arm = vrm.humanoid.getNormalizedBoneNode(side + 'UpperArm')
        arm.rotation.z = (side === 'left' ? -1 : 1) * facing * 1.28
      }
      vrm.humanoid.update()
      vrm.scene.updateMatrixWorld(true)
      vrm.springBoneManager?.reset()
    } else poseForPreview(vrm)
    vrm.expressionManager.resetValues()
    vrm.expressionManager.setValue('neutral', 1)
    if (!sample) vrm.expressionManager.setValue('blush', 0.2)
    vrm.update(0)
    vrms.push(vrm)
  }

  const width = sample ? 570 : 900, height = sample ? 640 : 900, labelHeight = 60, gap = 4
  const views = [{ name: '正面', key: 'front', angle: 0 }]
  if (!sample) views.push({ name: '四分之三侧面', key: 'threeQuarter', angle: 35 })
  const canvas = document.createElement('canvas')
  canvas.width = 2 * width + gap
  canvas.height = views.length * (height + labelHeight + gap) - gap
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e1dbd7'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  studio.renderer.setSize(width, height)
  studio.scene.background = new THREE.Color(0xf0ebe7)
  const comparisons = {}
  const images = {}
  for (const [row, view] of views.entries()) {
    // Both files use the baseline bone height and identical view/projection matrices.
    studio.frame(vrms[0], sample ? 'sample-bust' : 'face-review', view.angle)
    const y = row * (height + labelHeight + gap)
    const frames = []
    for (const [column, vrm] of vrms.entries()) {
      studio.scene.add(vrm.scene)
      frames.push(studio.pixels().data)
      const x = column * (width + gap)
      ctx.fillStyle = '#faf7f4'
      ctx.fillRect(x, y, width, labelHeight)
      ctx.fillStyle = '#302d30'
      ctx.font = '500 25px "PingFang SC", system-ui, sans-serif'
      const label = sample ? (column ? 'Sofia · 示例 A 改版' : 'AvatarSample_A · 原版') : (column ? '新版' : '旧版') + ' · ' + view.name
      ctx.fillText(label, x + 24, y + 40)
      ctx.drawImage(studio.renderer.domElement, x, y + labelHeight, width, height)
      if (sample && column === 1) images['sample-a-portrait'] = studio.image()
      studio.scene.remove(vrm.scene)
    }
    let changed = 0
    for (let i = 0; i < frames[0].length; i += 4) {
      const [a, b] = frames
      if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 5) changed++
    }
    comparisons[view.key] = { angleDegrees: view.angle, changedPixels: changed, pixels: width * height }
  }
  if (sample) {
    const avatar = vrms[1]
    studio.frame(avatar, 'sample-bust', 18)
    const target = new THREE.Object3D()
    target.position.copy(studio.camera.position)
    target.updateMatrixWorld()
    avatar.lookAt.target = target
    avatar.expressionManager.resetValues()
    avatar.expressionManager.setValue('happy', 0.23)
    avatar.expressionManager.setValue('aa', 0.2)
    avatar.expressionManager.setValue('blush', 0.22)
    avatar.update(0)
    studio.scene.add(avatar.scene)
    images['sample-a-smile'] = studio.image()
    studio.scene.remove(avatar.scene)
  }
  studio.renderer.dispose()
  images[sample ? 'sample-a-comparison' : 'face-comparison'] = canvas.toDataURL('image/png')
  return { failures: [], comparisons, images }
}
