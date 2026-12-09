import * as THREE from 'three'
import { createVRMAnimationClip } from '@pixiv/three-vrm-animation'

// Right-hand panels sample two beats; their percentages are also recorded in QA.
const probes = {
  idle: [.1, .72], think: [.18, .62], crossed_arms: [.2, .65], drowsy: [.12, .50],
  peek: [.18, .58], wave: [.33, .59], stretch: [.23, .53], sigh: [.25, .63], flinch: [.23, .52],
  nod: [.105, .285], shake_head: [.215, .474], tilt_head: [.105, .54], headpat_enjoy: [.435, .615],
  shy_fidget: [.35, .64], cheer: [.135, .335],
}

function frame(camera, points, degrees, margin) {
  const yaw = THREE.MathUtils.degToRad(degrees)
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
  const local = points.map(point => new THREE.Vector3(point.dot(right), point.y, point.dot(forward)))
  const box = new THREE.Box3().setFromPoints(local)
  const mid = box.getCenter(new THREE.Vector3())
  const target = right.clone().multiplyScalar(mid.x).addScaledVector(forward, mid.z)
  target.y = mid.y
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
  const distance = Math.max(...local.map(v => v.z - mid.z + margin *
    Math.max(Math.abs(v.y - mid.y) / tan, Math.abs(v.x - mid.x) / (tan * camera.aspect))))
  camera.position.copy(target).addScaledVector(forward, Math.max(.22, distance))
  camera.lookAt(target)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)
}

function boxCorners(box) {
  const points = []
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
    for (const z of [box.min.z, box.max.z]) points.push(new THREE.Vector3(x, y, z))
  }
  return points
}

export function createMotionSheet(count) {
  const columns = 5
  const width = 384, height = 280, label = 36
  const canvas = document.createElement('canvas')
  canvas.width = columns * width
  canvas.height = Math.ceil(count / columns) * (height + label)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f4efe9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let tile = 0

  function add(name, vrm, motion, studio, check) {
    const { renderer, camera } = studio
    vrm.humanoid.resetNormalizedPose()
    vrm.update(0)
    const x = tile % columns * width, y = Math.floor(tile / columns) * (height + label)
    const clip = createVRMAnimationClip(motion, vrm)
    const mixer = new THREE.AnimationMixer(vrm.scene)
    const action = mixer.clipAction(clip)
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    const sample = fraction => {
      // Use an actual 30 FPS key; do not average two authored gesture extrema.
      const time = Math.round(clip.duration * fraction * 30) / 30
      mixer.setTime(time)
      vrm.update(0)
      vrm.springBoneManager?.reset()
      vrm.scene.updateMatrixWorld(true)
      return +time.toFixed(6)
    }
    const bone = name => vrm.humanoid.getRawBoneNode(name).getWorldPosition(new THREE.Vector3())
    const setCamera = (w, h, degrees, points, margin) => {
      renderer.setSize(w, h)
      studio.frame(vrm, 'full', degrees)
      frame(camera, points, degrees, margin)
    }
    const [first, second] = probes[name]
    const hero = name === 'flinch' ? first : second
    const heroSeconds = sample(hero)
    const heroWidth = 172
    const bounds = new THREE.Box3().setFromObject(vrm.scene, true)
    const heroAngle = name === 'peek' ? 145 : 12
    setCamera(heroWidth * 2, height * 2, heroAngle, boxCorners(bounds), 1.06)
    const fullImage = studio.pixels()
    // Verify the actual transparent render leaves all four framing borders clear.
    let touchesBorder = false
    for (let row = 0; row < fullImage.height && !touchesBorder; row++) {
      for (const col of (row === 0 || row === fullImage.height - 1
        ? Array.from({ length: fullImage.width }, (_, i) => i) : [0, fullImage.width - 1])) {
        if (fullImage.data[4 * (row * fullImage.width + col) + 3] > 4) { touchesBorder = true; break }
      }
    }
    check(!touchesBorder, 'clipped full-body motion tile ' + name)
    ctx.drawImage(renderer.domElement, x, y, heroWidth, height)
    const seconds = []
    const panelWidth = width - heroWidth - 4, panelHeight = (height - 4)/2
    for (const [panel, fraction] of [first, second].entries()) {
      seconds.push(sample(fraction))
      const head = bone('head'), chest = bone('upperChest')
      let points, degrees
      if (name === 'peek' && panel === 1) {
        // The back view verifies both hands stay behind the waist.
        const hands = [bone('leftHand'), bone('rightHand'), bone('leftMiddleDistal'), bone('rightMiddleDistal')]
        points = boxCorners(new THREE.Box3().setFromPoints(hands).expandByScalar(.065))
        degrees = 165
      } else {
        const hairBounds = new THREE.Box3()
        vrm.scene.traverseVisible(obj => {
          if (obj.isSkinnedMesh && [].concat(obj.material).some(mat => /Hair_00_HAIR|gold clip/i.test(mat.name))) {
            hairBounds.expandByObject(obj, true)
          }
        })
        const crown = hairBounds.isEmpty() ? [head.clone().add(new THREE.Vector3(0, .22, 0))] : boxCorners(hairBounds)
        points = [...crown, chest.clone().add(new THREE.Vector3(0, -.035, 0)), bone('leftShoulder'), bone('rightShoulder')]
        for (const side of ['left', 'right']) {
          const hand = bone(side + 'Hand')
          if (hand.y >= chest.y - .035 || ['shy_fidget', 'cheer'].includes(name)) {
            const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].map(finger => bone(side + finger + 'Distal'))
            points.push(...boxCorners(new THREE.Box3().setFromPoints([hand, ...fingers]).expandByScalar(.016)))
          }
        }
        degrees = name === 'nod' ? 35 : 4
      }
      setCamera(panelWidth*2, panelHeight*2, degrees, points, 1.16)
      studio.render()
      ctx.drawImage(renderer.domElement, x + heroWidth + 2, y + panel*(panelHeight+4), panelWidth, panelHeight)
    }
    ctx.fillStyle = '#eae3da'
    ctx.fillRect(x, y + height, width, label)
    ctx.strokeStyle = '#d6cec4'
    ctx.strokeRect(x + .5, y + .5, width - 1, height + label - 1)
    ctx.fillStyle = '#403d46'
    ctx.font = '600 17px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText(name, x+width/2, y + height + 24)
    tile++
    action.stop()
    mixer.uncacheRoot(vrm.scene)
    vrm.humanoid.resetNormalizedPose()
    vrm.update(0)
    return { fullBodySeconds: heroSeconds, angle: heroAngle, fullBodyClearMargins: !touchesBorder, detailSeconds: seconds }
  }
  return { add, image: () => canvas.toDataURL('image/png') }
}
