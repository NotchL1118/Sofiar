import { inspectAlpha } from './alpha.mjs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin } from '@pixiv/three-vrm'
import { createVRMAnimationClip, VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation'
import { checkPickingAndCameras } from './picking.mjs'
import { renderFaceReview } from './face-review.mjs'
import { renderHeadViews } from './head-views.mjs'
import { renderHairMotion } from './hair-motion.mjs'
import { renderOutfitReview } from './outfit-review.mjs'

const loader = new GLTFLoader()
loader.register(parser => new VRMLoaderPlugin(parser))
loader.register(parser => new VRMAnimationLoaderPlugin(parser))
const loops = new Set(['idle', 'think', 'crossed_arms', 'drowsy'])
const requiredPresets = ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised',
  'blink', 'blinkLeft', 'blinkRight', 'aa', 'ih', 'ou', 'ee', 'oh']
const sideBones = ['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot',
  'ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal',
  ...['Index', 'Middle', 'Ring', 'Little'].flatMap(f => ['Proximal', 'Intermediate', 'Distal'].map(j => f + j))]
const productionBones = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  ...['left', 'right'].flatMap(side => sideBones.map(suffix => side + suffix))]
const pos = node => node.getWorldPosition(new THREE.Vector3())
const raw = (vrm, name) => vrm.humanoid.getRawBoneNode(name)
const round = number => Math.round(number * 10000) / 10000

async function inspectModel(gltf, check, full) {
  const { vrm } = gltf.userData
  const json = gltf.parser.json
  const ext = json.extensions.VRMC_vrm
  check(ext?.specVersion === '1.0' && vrm.meta.metaVersion === '1', 'VRM 1.0')
  vrm.scene.updateMatrixWorld(true)
  const bones = ext.humanoid.humanBones
  const triangles = json.meshes.reduce((n, mesh) => n + mesh.primitives.reduce((sum, primitive) => {
    const n = json.accessors[primitive.indices ?? primitive.attributes.POSITION].count
    const mode = primitive.mode ?? 4
    return sum + (mode === 4 ? n / 3 : mode === 5 || mode === 6 ? n - 2 : 0)
  }, 0), 0)
  check(triangles > 0 && (!full || triangles <= 50000), 'triangle budget: ' + triangles)
  const skins = new Set()
  const weightedBones = new Set()
  const textureSizes = new Set()
  vrm.scene.traverse(obj => {
    if (!obj.isMesh) return
    if (obj.isSkinnedMesh) {
      skins.add(obj.skeleton)
      const { skinIndex, skinWeight } = obj.geometry.attributes
      for (let i = 0; i < skinIndex.count; i++) {
        for (let j = 0; j < skinIndex.itemSize; j++) {
          if (skinWeight.getComponent(i, j) > 0.0001) weightedBones.add(obj.skeleton.bones[skinIndex.getComponent(i, j)])
        }
      }
    }
  })
  for (let i = 0; i < (json.textures ?? []).length; i++) {
    const texture = await gltf.parser.getDependency('texture', i)
    const { width, height } = texture.image
    textureSizes.add(width + '×' + height)
    check(width > 0 && height > 0 && (!full || (width <= 2048 && height <= 2048)), 'texture size ' + i + ': ' + width + '×' + height)
  }
  check(skins.size > 0 && weightedBones.size >= 10, 'humanoid mesh is skinned')
  const headY = pos(raw(vrm, 'head')).y
  check(headY > 0.25 && headY < 3, 'head height in metres')
  for (const side of ['left', 'right']) {
    const arm = pos(raw(vrm, side + 'UpperArm'))
    const wrist = pos(raw(vrm, side + 'Hand'))
    const lateral = (wrist.x - arm.x) * (side === 'left' ? 1 : -1)
    check(lateral > headY * 0.15 && Math.abs(wrist.y - arm.y) < lateral * 0.22, 'VRM +Z T-pose / ' + side + ' arm')
  }
  if (full) {
    for (const bone of productionBones) check(Boolean(raw(vrm, bone)), 'required bone ' + bone)
    const look = ext.lookAt
    check(look?.type === 'expression' || (look?.type === 'bone' && bones.leftEye && bones.rightEye), 'lookAt mapping')
    for (const preset of requiredPresets) {
      const expr = vrm.expressionManager?.presetExpressionMap[preset]
      check(expr && (preset === 'neutral' || expr.binds.length > 0), 'bound preset ' + preset)
    }
    check(vrm.expressionManager?.customExpressionMap.blush?.binds.length > 0, 'independent custom blush')
    for (const material of json.materials ?? []) {
      check(material.extensions?.VRMC_materials_mtoon?.specVersion === '1.0', 'MToon on ' + material.name)
    }
    const physics = json.extensions.VRMC_springBone
    const headNodes = new Set()
    function collectHeadNodes(index) {
      headNodes.add(index)
      for (const child of json.nodes[index].children ?? []) collectHeadNodes(child)
    }
    collectHeadNodes(bones.head.node)
    const hairChains = (physics?.springs ?? []).filter(s => headNodes.has(s.joints[0]?.node))
    check(hairChains.length > 0, 'hair chains descend from the head')
    const referencedColliders = new Set()
    for (const spring of hairChains) {
      check(spring.joints.length >= 2 && spring.colliderGroups?.length, 'spring chain and colliders on ' + spring.name)
      for (const group of spring.colliderGroups ?? []) {
        for (const index of physics.colliderGroups[group].colliders) referencedColliders.add(physics.colliders[index].node)
      }
    }
    for (const name of ['head', 'neck', 'upperChest', 'leftShoulder', 'rightShoulder']) {
      check(referencedColliders.has(bones[name]?.node), 'referenced hair collider ' + name)
    }
    const joints = [...(vrm.springBoneManager?.joints ?? [])].filter(j => raw(vrm, 'head').getObjectById(j.bone.id))
    check(joints.length > 0 && joints.some(j => weightedBones.has(j.bone)), 'spring bones drive skinned hair')
  }
  return { triangles, skinCount: skins.size, weightedBoneCount: weightedBones.size, mappedBones: Object.keys(bones).length,
    headHeightMetres: round(headY), textures: [...textureSizes], materials: json.materials?.length ?? 0,
    springJoints: vrm.springBoneManager?.joints.size ?? 0, colliders: vrm.springBoneManager?.colliders.length ?? 0 }
}

function createStudio() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setClearColor(0x000000, 0)
  renderer.setSize(540, 720)
  const scene = new THREE.Scene()
  const ambient = new THREE.AmbientLight()
  const key = new THREE.DirectionalLight()
  const rim = new THREE.DirectionalLight()
  key.position.set(-2.5, 4, 4)
  rim.position.set(2, 3, -2)
  scene.add(ambient, key, rim)
  const camera = new THREE.PerspectiveCamera(24, 0.75, 0.01, 30)
  const copy = document.createElement('canvas')
  const ctx = copy.getContext('2d', { willReadFrequently: true })

  function frame(vrm, shot, degrees = 0, night = false) {
    const head = pos(raw(vrm, 'head'))
    const h = head.y
    const target = new THREE.Vector3(0, h * 0.55, 0)
    let height = h * 1.35
    if (shot === 'portrait') { height = h * 0.69; target.y = h * 0.87 }
    if (shot === 'face') { height = h * 0.30; target.y = h * 1.045 }
    if (shot === 'face-review') { height = h * 0.276; target.y = h * 1.044 }
    if (shot === 'head-review') { height = h * 0.305; target.y = h * 1.042 }
    if (shot === 'smile-portrait') { height = h * 0.394; target.y = h * 0.99 }
    if (shot === 'sample-bust') { height = h * 0.36; target.y = h * 1.001 }
    if (shot === 'welcome') {
      height = h * 0.77
      target.set(-h * 0.039, h * 0.834, 0)
    }
    if (shot === 'motion') {
      const highest = Math.max(h * 1.2, ...['leftHand', 'rightHand'].map(n => pos(raw(vrm, n)).y + h * 0.12))
      target.y = highest * 0.5
      height = highest * 1.13
    }
    const distance = height * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const angle = THREE.MathUtils.degToRad(degrees)
    camera.position.set(target.x + Math.sin(angle) * distance, target.y, target.z + Math.cos(angle) * distance)
    camera.aspect = renderer.domElement.width / renderer.domElement.height
    camera.updateProjectionMatrix()
    camera.lookAt(target)
    camera.updateMatrixWorld()
    ambient.color.set(night ? 0xc4cee9 : 0xfff5eb)
    ambient.intensity = night ? 0.75 : 1.20
    key.position.set(-2.5, 4, 4)
    key.color.set(night ? 0xffe6cb : 0xfff1df)
    key.intensity = night ? 1.5 : 1.95
    rim.color.set(night ? 0xb4cdfa : 0xdae8fc)
    rim.intensity = night ? 1 : 0.65
    rim.position.set(2, 3, -2)
    if (shot === 'sample-bust') {
      ambient.color.set(0xffffff)
      ambient.intensity = 0.85
      key.color.set(0xfffbf7)
      key.intensity = 1.45
      rim.intensity = 0.35
    }
    if (shot === 'face-review' || shot === 'smile-portrait' || shot === 'head-review') {
      ambient.color.set(0xfff6ef)
      ambient.intensity = 0.93
      key.position.set(-3.8, 3.2, 4)
      key.color.set(0xffefe2)
      key.intensity = 1.75
      rim.color.set(0xe2e7ef)
      rim.intensity = 0.58
    }
    if (shot === 'head-review') {
      const up = new THREE.Vector3(0, 1, 0)
      key.position.applyAxisAngle(up, angle)
      rim.position.applyAxisAngle(up, angle)
    }
  }

  function render() { renderer.render(scene, camera) }
  function pixels() {
    render()
    const { width, height } = renderer.domElement
    if (copy.width !== width || copy.height !== height) { copy.width = width; copy.height = height }
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(renderer.domElement, 0, 0)
    return ctx.getImageData(0, 0, width, height)
  }
  function image() { render(); return renderer.domElement.toDataURL('image/png') }
  return { renderer, scene, camera, frame, pixels, image, render }
}

function checkHairMovement(vrm, check) {
  const manager = vrm.springBoneManager
  const head = vrm.humanoid.getNormalizedBoneNode('head')
  if (!manager || !head) return {}
  const joints = [...manager.joints].filter(j => raw(vrm, 'head').getObjectById(j.bone.id))
  const initial = joints.map(joint => joint.bone.quaternion.clone())
  const normal = new THREE.Vector3()
  let largestAngle = 0
  let largestPenetration = 0
  let worstContact = null
  for (let t = 0; t < 50; t++) {
    head.rotation.x = Math.sin(t * 0.14) * 0.24
    head.rotation.z = Math.sin(t * 0.23) * 0.3
    vrm.update(1 / 60)
    for (let i = 0; i < joints.length; i++) {
      const delta = initial[i].angleTo(joints[i].bone.quaternion)
      check(Number.isFinite(delta), 'finite hair dynamics')
      largestAngle = Math.max(largestAngle, delta)
      const joint = joints[i]
      if (!joint.child) continue
      const point = pos(joint.child)
      for (const group of joint.colliderGroups) for (const collider of group.colliders) {
        const distance = collider.shape.calculateCollision(collider.colliderMatrix, point, joint.settings.hitRadius, normal)
        if (-distance > largestPenetration) {
          largestPenetration = -distance
          worstContact = { frame: t, hair: joint.bone.name, collider: group.name,
            tailWorldMetres: point.toArray().map(round), hitRadiusMm: round(joint.settings.hitRadius * 1000) }
        }
      }
    }
  }
  check(largestAngle > 0.005, 'hair springs react to repeated head tilt')
  check(largestPenetration <= 0.002, 'tilted hair tail overlaps a body collider by ' + round(largestPenetration * 1000) + ' mm')
  vrm.humanoid.resetNormalizedPose()
  vrm.update(0)
  manager.reset()
  return { maxJointRotationDegrees: round(THREE.MathUtils.radToDeg(largestAngle)),
    maxTailColliderPenetrationMm: round(largestPenetration * 1000), worstContact }
}

function createSheet(columns, rows, width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = columns * width
  canvas.height = rows * (height + 28)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f4efe9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let next = 0
  return {
    add(label, image) {
      const x = (next % columns) * width
      const y = Math.floor(next / columns) * (height + 28)
      ctx.drawImage(image, x, y, width, height)
      ctx.fillStyle = '#403d46'
      ctx.font = '14px system-ui'
      ctx.textAlign = 'center'
      ctx.fillText(label, x + width / 2, y + height + 18)
      next++
    },
    image() { return canvas.toDataURL('image/png') },
  }
}

function checkExpressions(vrm, studio, check, sheet) {
  const manager = vrm.expressionManager
  if (!manager) return {}
  studio.renderer.setSize(300, 400)
  studio.frame(vrm, 'face')
  function sample(names = []) {
    manager.resetValues()
    for (const name of names) manager.setValue(name, 1)
    // VRM.update also uploads MToon material/UV expression values to shader uniforms.
    vrm.update(0)
    return studio.pixels().data
  }
  function difference(a, b) {
    let changed = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 9) changed++
    }
    return changed
  }
  const base = sample()
  sheet.add('neutral', studio.renderer.domElement)
  const deltas = {}
  const mouthPoses = []
  for (const name of [...requiredPresets.filter(n => n !== 'neutral'), 'blush', ...['shy', 'sleepy', 'smug'].filter(n => manager.getExpression(n))]) {
    const pose = sample([name])
    deltas[name] = difference(base, pose)
    check(deltas[name] > 2, 'visible expression: ' + name)
    if (['aa', 'ih', 'ou', 'ee', 'oh'].includes(name)) {
      for (const other of mouthPoses) check(difference(other.pose, pose) > 2, 'distinct visemes: ' + name + ' and ' + other.name)
      mouthPoses.push({ name, pose })
    }
    if (['happy', 'angry', 'sad', 'relaxed', 'surprised', 'blush', 'shy', 'sleepy', 'smug', 'blink', 'aa'].includes(name)) {
      sheet.add(name, studio.renderer.domElement)
    }
  }
  for (const name of ['angry', ...['shy'].filter(n => manager.getExpression(n))]) {
    deltas[name + '+blush'] = difference(sample([name]), sample([name, 'blush']))
    check(deltas[name + '+blush'] > 2, 'blush layers with ' + name)
  }
  for (const procedural of ['aa', 'blink']) {
    deltas['blush+' + procedural] = difference(sample(['blush']), sample(['blush', procedural]))
    check(deltas['blush+' + procedural] > 2, 'procedural ' + procedural + ' layers with blush')
  }
  manager.resetValues()
  vrm.update(0)
  if (vrm.lookAt) {
    const lookTarget = new THREE.Object3D()
    const head = pos(raw(vrm, 'head'))
    lookTarget.position.copy(head).add(new THREE.Vector3(1, 0, 1))
    lookTarget.updateMatrixWorld()
    vrm.lookAt.target = lookTarget
    vrm.update(0)
    deltas.lookAt = difference(base, studio.pixels().data)
    check(deltas.lookAt > 2 && Math.abs(vrm.lookAt.yaw) > 2, 'eye gaze physically changes visible pixels')
    vrm.lookAt.target = undefined
    vrm.lookAt.reset()
    vrm.update(0)
  }
  return deltas
}

function checkMotion(vrm, motion, name, check, full, snapshot) {
  const clip = createVRMAnimationClip(motion, vrm)
  check(clip.duration > 0 && clip.tracks.length > 0, 'playable clip ' + name)
  check(!motion.lookAtTrack && !motion.expressionTracks.preset.size && !motion.expressionTracks.custom.size,
    'motion leaves facial tracking free: ' + name)
  const mixer = new THREE.AnimationMixer(vrm.scene)
  const action = mixer.clipAction(clip)
  action.setLoop(THREE.LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const start = new Map()
  let maxTravel = 0
  let highestHand = -Infinity, highestBothHands = -Infinity, nearestFace = Infinity, furthestCrossing = -Infinity
  for (let i = 0; i <= 12; i++) {
    mixer.setTime(clip.duration * i / 12)
    vrm.update(1 / 60)
    vrm.scene.updateMatrixWorld(true)
    for (const bone of ['head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
      const current = pos(raw(vrm, bone))
      check(current.toArray().every(Number.isFinite), 'finite pose at ' + name + '/' + bone)
      if (!i) start.set(bone, current)
      else maxTravel = Math.max(maxTravel, current.distanceTo(start.get(bone)))
    }
    const head = pos(raw(vrm, 'head'))
    const left = pos(raw(vrm, 'leftHand')), right = pos(raw(vrm, 'rightHand'))
    highestHand = Math.max(highestHand, Math.max(left.y, right.y) / head.y)
    highestBothHands = Math.max(highestBothHands, Math.min(left.y, right.y) / head.y)
    nearestFace = Math.min(nearestFace, Math.min(head.distanceTo(left), head.distanceTo(right)) / head.y)
    furthestCrossing = Math.max(furthestCrossing, (right.x - left.x) / head.y)
    if (i === (name === 'flinch' ? 3 : 6)) snapshot?.()
  }
  check(maxTravel > 0.0001, 'measurable animation motion: ' + name)
  if (loops.has(name)) {
    for (const track of clip.tracks) {
      const stride = track.getValueSize()
      const first = track.values.slice(0, stride)
      const last = track.values.slice(-stride)
      const delta = stride === 4 ? new THREE.Quaternion(...first).angleTo(new THREE.Quaternion(...last)) :
        Math.hypot(...first.map((v, i) => v - last[i]))
      check(delta < 0.015, 'loop pose seam ' + name + '/' + track.name)
      const times = track.times
      if (times.length > 2) {
        function velocity(index) {
          const dt = times[index + 1] - times[index]
          const a = track.values.slice(index * stride, (index + 1) * stride)
          const b = track.values.slice((index + 1) * stride, (index + 2) * stride)
          if (stride === 3) return new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).divideScalar(dt)
          const rotation = new THREE.Quaternion(...a).invert().multiply(new THREE.Quaternion(...b))
          return new THREE.Vector3(rotation.x, rotation.y, rotation.z).multiplyScalar(2 * Math.sign(rotation.w) / dt)
        }
        const discontinuity = velocity(0).distanceTo(velocity(times.length - 2))
        check(discontinuity < (stride === 4 ? 0.6 : 0.15), 'loop velocity seam ' + name + '/' + track.name)
      }
    }
  }
  if (full && name === 'idle') {
    check(start.get('leftHand').y < start.get('head').y * 0.8, 'idle lowers arms from T-pose')
  }
  if (name === 'think') check(nearestFace < 0.22, 'think brings a hand toward the face')
  if (name === 'crossed_arms') check(furthestCrossing > 0.015, 'crossed arms overlap across the chest')
  if (name === 'wave') check(highestHand > 0.93, 'wave lifts a hand beside the face')
  if (name === 'stretch') check(highestBothHands > 1.05, 'stretch raises both hands above the head')
  action.stop()
  mixer.uncacheRoot(vrm.scene)
  vrm.humanoid.resetNormalizedPose()
  vrm.update(0)
  return { duration: round(clip.duration), tracks: clip.tracks.length, maxJointTravelMetres: round(maxTravel) }
}

function poseForPreview(vrm, idle) {
  if (idle) {
    const clip = createVRMAnimationClip(idle, vrm)
    const mixer = new THREE.AnimationMixer(vrm.scene)
    mixer.clipAction(clip).play()
    mixer.setTime(clip.duration * 0.27)
  } else {
    for (const side of ['left', 'right']) {
      const arm = vrm.humanoid.getNormalizedBoneNode(side + 'UpperArm')
      arm.rotation.z = (side === 'left' ? -1 : 1) * 1.28
    }
  }
  vrm.update(1 / 60)
  for (let i = 0; i < 24; i++) vrm.update(1 / 60)
}

function portraitLookingAtCamera(vrm, studio) {
  const neck = vrm.humanoid.getNormalizedBoneNode('neck')
  const head = vrm.humanoid.getNormalizedBoneNode('head')
  const neckRotation = neck.quaternion.clone()
  const headRotation = head.quaternion.clone()
  const look = vrm.lookAt
  const [oldTarget, oldYaw, oldPitch] = [look.target, look.yaw, look.pitch]
  const target = new THREE.Object3D()
  target.position.copy(studio.camera.position)
  target.updateMatrixWorld()
  try {
    neck.rotateY(THREE.MathUtils.degToRad(0.5))
    neck.rotateZ(THREE.MathUtils.degToRad(0.7))
    head.rotateY(THREE.MathUtils.degToRad(1.0))
    head.rotateZ(THREE.MathUtils.degToRad(1.4))
    look.target = target
    vrm.update(0)
    return studio.image()
  } finally {
    neck.quaternion.copy(neckRotation)
    head.quaternion.copy(headRotation)
    look.target = oldTarget
    look.yaw = oldYaw
    look.pitch = oldPitch
    vrm.update(0)
  }
}

function renderSmile(vrm, studio, shot, angle, happy, blush) {
  vrm.expressionManager.resetValues()
  vrm.expressionManager.setValue('happy', happy)
  vrm.expressionManager.setValue('blush', blush)
  for (let i = 0; i < 28; i++) vrm.update(1 / 60)
  studio.renderer.setSize(900, 1000)
  studio.frame(vrm, shot, angle)
  studio.scene.background = new THREE.Color(shot === 'welcome' ? 0xf4efeb : 0xf0ebe7)
  const png = shot === 'smile-portrait' ? portraitLookingAtCamera(vrm, studio) : studio.image()
  studio.scene.background = null
  return png
}

function renderWelcome(vrm, wave, studio) {
  vrm.humanoid.resetNormalizedPose()
  const clip = createVRMAnimationClip(wave, vrm)
  const mixer = new THREE.AnimationMixer(vrm.scene)
  mixer.clipAction(clip).play()
  mixer.setTime(clip.duration * 0.47)
  return renderSmile(vrm, studio, 'welcome', 8, 0.65, 0.25)
}

window.sofiaFaceReview = (sample = false) => renderFaceReview(loader, createStudio(), poseForPreview, sample)
window.sofiaHeadReview = (file, bare) => renderHeadViews(loader, createStudio(), poseForPreview, file, bare)
window.sofiaHairMotionReview = file => renderHairMotion(loader, createStudio(), poseForPreview, file)
window.sofiaOutfitReview = () => renderOutfitReview(loader, createStudio())

window.sofiaQA = async ({ models, previewOnly, motions }) => {
  const report = { failures: [], models: {}, images: {}, bytes: {} }
  const studio = createStudio()
  const clips = new Map()
  for (const name of motions) {
    const gltf = await loader.loadAsync('/assets/motions/' + name + '.vrma')
    const ext = gltf.parser.json.extensions?.VRMC_vrm_animation
    if (ext?.specVersion !== '1.0' || !ext.humanoid?.humanBones?.hips || gltf.userData.vrmAnimations?.length !== 1) {
      throw new Error('Expected one VRMA 1.0 humanoid animation: ' + name)
    }
    clips.set(name, gltf.userData.vrmAnimations[0])
  }
  for (const file of models) {
    const gltf = await loader.loadAsync('/assets/' + file)
    const { vrm } = gltf.userData
    if (!vrm?.humanoid) throw new Error('VRM humanoid loader failed for ' + file)
    const check = (ok, message) => {
      if (!ok && !report.failures.includes(file + ': ' + message)) report.failures.push(file + ': ' + message)
    }
    const full = file === 'model.vrm'
    studio.scene.add(vrm.scene)
    const model = report.models[file] = {}
    if (!previewOnly) {
      Object.assign(model, await inspectModel(gltf, check, full))
      if (full) {
        poseForPreview(vrm, clips.get('idle'))
        const sheet = createSheet(4, 3, 150, 200)
        model.expressionChangedPixels = checkExpressions(vrm, studio, check, sheet)
        report.images.expressions = sheet.image()
        vrm.humanoid.resetNormalizedPose()
        vrm.update(0)
        model.hairMovement = checkHairMovement(vrm, check)
      }
      model.motions = {}
      const sheet = full ? createSheet(4, 2, 195, 260) : null
      for (const [name, clip] of clips) {
        model.motions[name] = checkMotion(vrm, clip, name, check, full, sheet ? () => {
          studio.renderer.setSize(270, 360)
          studio.frame(vrm, 'motion', 12)
          studio.render()
          sheet.add(name, studio.renderer.domElement)
        } : null)
      }
      if (sheet) report.images.motions = sheet.image()
    }
    poseForPreview(vrm, clips.get('idle'))
    studio.renderer.setSize(540, 720)
    studio.frame(vrm, 'full')
    model.alpha = inspectAlpha(studio, check)
    if (full && !previewOnly) Object.assign(model, checkPickingAndCameras(vrm, studio, check))
    if (full) {
      for (const [name, shot, angle, night] of [
        ['day-full-front', 'full', 0, false], ['day-portrait-front', 'portrait', 0, false],
        ['night-full-three-quarter', 'full', 32, true], ['night-portrait-three-quarter', 'portrait', 32, true],
        ['day-portrait-profile', 'portrait', 80, false],
      ]) {
        studio.frame(vrm, shot, angle, night)
        report.images[name] = studio.image()
      }
      vrm.humanoid.resetNormalizedPose()
      poseForPreview(vrm)
      report.images.portrait = renderSmile(vrm, studio, 'smile-portrait', 4, 0.80, 0.20)
      if (clips.has('wave')) report.images.welcome = renderWelcome(vrm, clips.get('wave'), studio)
    }
    studio.scene.remove(vrm.scene)
  }
  studio.renderer.dispose()
  return report
}
