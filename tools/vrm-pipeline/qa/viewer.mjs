import { inspectAlpha } from './alpha.mjs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin } from '@pixiv/three-vrm'
import { createVRMAnimationClip, VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation'
import { checkPickingAndCameras } from './picking.mjs'
import { renderOutfit } from './outfit.mjs'
import { checkMotionClearance } from './motion-clearance.mjs'
import { inspectMotionFile, inspectEndpoints } from './motion-audit.mjs'
import { createMotionSheet } from './motion-sheet.mjs'
import { loopingMotions } from './motion-pack.mjs'

const loader = new GLTFLoader()
loader.register(parser => new VRMLoaderPlugin(parser))
loader.register(parser => new VRMAnimationLoaderPlugin(parser))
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

async function inspectModel(gltf, check) {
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
  check(triangles > 0 && triangles <= 50000, 'triangle budget: ' + triangles)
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
    check(width > 0 && height > 0 && width <= 2048 && height <= 2048, 'texture size ' + i + ': ' + width + '×' + height)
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
    if (shot === 'smile-portrait') { height = h * 0.394; target.y = h * 0.99 }
    if (shot === 'welcome') {
      height = h * 0.77
      target.set(-h * 0.039, h * 0.834, 0)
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
    if (shot === 'smile-portrait') {
      ambient.color.set(0xfff6ef)
      ambient.intensity = 0.93
      key.position.set(-3.8, 3.2, 4)
      key.color.set(0xffefe2)
      key.intensity = 1.75
      rim.color.set(0xe2e7ef)
      rim.intensity = 0.58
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
  for (const name of [...requiredPresets.filter(n => n !== 'neutral'), 'blush', ...['shy', 'sleepy', 'smug', 'smugWink'].filter(n => manager.getExpression(n))]) {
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

// These interactions have frame-specific head, hand or hip pose assertions.
const interactivePoses = new Set(['peek', 'nod', 'shake_head', 'tilt_head', 'headpat_enjoy', 'shy_fidget', 'cheer'])

function checkMotion(vrm, motion, name, check, idleClip) {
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
  let maxTravel = 0, maxHeadAngle = 0
  const startHead = new THREE.Quaternion()
  let highestHand = -Infinity, nearestFace = Infinity
  const measured = interactivePoses.has(name) || name === 'flinch'
  const samples = measured ? Math.round(clip.duration * 30) : 12
  const headPoses = []
  const forward = new THREE.Vector3(), up = new THREE.Vector3()
  for (let i = 0; i <= samples; i++) {
    mixer.setTime(clip.duration * i / samples)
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
    nearestFace = Math.min(nearestFace, Math.min(head.distanceTo(left), head.distanceTo(right)) / head.y)
    const headRotation = raw(vrm, 'head').getWorldQuaternion(new THREE.Quaternion())
    if (!i) startHead.copy(headRotation)
    maxHeadAngle = Math.max(maxHeadAngle, startHead.angleTo(headRotation))
    if (measured) {
      const relative = headRotation.multiply(startHead.clone().invert())
      const hips = pos(raw(vrm, 'hips'))
      const chest = pos(raw(vrm, 'upperChest'))
      const leftElbow = pos(raw(vrm, 'leftLowerArm')), rightElbow = pos(raw(vrm, 'rightLowerArm'))
      forward.set(0, 0, 1).applyQuaternion(relative)
      up.set(0, 1, 0).applyQuaternion(relative)
      const degrees = THREE.MathUtils.radToDeg
      headPoses.push({ pitch: degrees(Math.asin(-forward.y)), yaw: degrees(Math.atan2(forward.x, forward.z)),
        roll: degrees(Math.atan2(-up.x, up.y)), hipsY: hips.y,
        handGap: pos(raw(vrm, 'leftIndexDistal')).distanceTo(pos(raw(vrm, 'rightIndexDistal'))),
        handsBehind: hips.z - Math.max(left.z, right.z), handsForward: Math.min(left.z, right.z) - chest.z,
        leftAboveHead: left.y - head.y, rightAboveHead: right.y - head.y,
        lowerHandAboveChest: Math.min(left.y, right.y) - chest.y,
        wristsAboveElbows: Math.min(left.y - leftElbow.y, right.y - rightElbow.y) })
    }
  }
  check(maxTravel > 0.0001 || maxHeadAngle > 0.002, 'measurable animation motion: ' + name)
  const endpoints = inspectEndpoints(name, vrm, clip, idleClip, check)
  if (name === 'idle') {
    check(start.get('leftHand').y < start.get('head').y * 0.8, 'idle lowers arms from T-pose')
  }
  if (name === 'think') check(nearestFace < 0.22, 'think brings a hand toward the face')
  if (name === 'wave') check(highestHand > 0.93, 'wave lifts a hand beside the face')
  const poseSamples = {}
  if (measured) {
    const range = key => [Math.min(...headPoses.map(v => v[key])), Math.max(...headPoses.map(v => v[key]))].map(round)
    for (const key of ['pitch', 'yaw', 'roll']) poseSamples[key + 'Degrees'] = range(key)
    const at = fraction => headPoses[Math.round(fraction * samples)]
    // A single frame at an extreme does not make a gesture readable at playback speed.
    const holdSeconds = matches => {
      let run = 0, longest = 0
      for (const frame of headPoses) {
        run = matches(frame) ? run + 1 : 0
        longest = Math.max(longest, run)
      }
      return round(Math.max(0, longest - 1) * clip.duration / samples)
    }
    if (name === 'nod') {
      const dips = headPoses.filter((v, i) => i && i < samples && v.pitch > 6 && v.pitch > headPoses[i-1].pitch && v.pitch >= headPoses[i+1].pitch)
      poseSamples.downwardNods = dips.length
      check(dips.length === 2, 'nod has two distinct downward beats')
    } else if (name === 'shake_head') {
      check(poseSamples.yawDegrees[0] < -10 && poseSamples.yawDegrees[1] > 10, 'shake_head turns in both directions')
    } else if (name === 'tilt_head') {
      check(Math.abs(at(.42).roll) > 12 && Math.abs(at(.42).roll-at(.62).roll) < 2, 'tilt_head holds its lateral tilt')
    } else if (name === 'headpat_enjoy') {
      check(Math.abs(at(.435).roll) > 12 && Math.abs(at(.435).yaw-at(.615).yaw) > 4, 'headpat_enjoy leans and reverses the head rub')
    } else if (name === 'peek') {
      poseSamples.minimumHandsBehindHipsMetres = range('handsBehind')[0]
      check(poseSamples.minimumHandsBehindHipsMetres > .07, 'peek keeps both hands behind the hips')
    } else if (name === 'flinch') {
      poseSamples.guardSeconds = holdSeconds(p => p.lowerHandAboveChest > -.07 && p.handsForward > .07 && p.wristsAboveElbows > .04)
      check(poseSamples.guardSeconds > .35, 'flinch holds both hands in front of the chest with elbows down')
    } else if (name === 'shy_fidget') {
      poseSamples.handsTogetherSeconds = holdSeconds(p => p.handGap < .08 && p.handsForward > .07 && p.pitch > 5)
      check(poseSamples.handsTogetherSeconds > .55, 'shy_fidget keeps hands together in front while looking down')
    } else if (name === 'cheer') {
      poseSamples.hipBounceMetres = round(range('hipsY')[1] - range('hipsY')[0])
      poseSamples.raisedFistSeconds = holdSeconds(p => p.rightAboveHead > .05 && p.leftAboveHead < -.10)
      check(poseSamples.raisedFistSeconds > .3 && poseSamples.hipBounceMetres > .009, 'cheer dips and raises one fist overhead')
    }
  }
  action.stop()
  mixer.uncacheRoot(vrm.scene)
  vrm.humanoid.resetNormalizedPose()
  vrm.update(0)
  return { ...(measured && { poseSamples }), duration: round(clip.duration), tracks: clip.tracks.length, maxJointTravelMetres: round(maxTravel),
    maxHeadRotationDegrees: round(THREE.MathUtils.radToDeg(maxHeadAngle)), endpoints }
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

window.sofiaQA = async ({ previewOnly, motions }) => {
  const report = { failures: [], models: {}, images: {}, bytes: {} }
  const studio = createStudio()
  const clips = new Map()
  const motionFiles = {}
  if (!previewOnly) report.motionPack = {
    profile: 'atelier', count: motions.length,
    loops: motions.filter(name => loopingMotions.has(name)), oneShots: motions.filter(name => !loopingMotions.has(name)),
    files: motionFiles,
  }
  for (const name of motions) {
    const gltf = await loader.loadAsync('/assets/motions/' + name + '.vrma')
    const ext = gltf.parser.json.extensions?.VRMC_vrm_animation
    if (ext?.specVersion !== '1.0' || !ext.humanoid?.humanBones?.hips || gltf.userData.vrmAnimations?.length !== 1) {
      throw new Error('Expected one VRMA 1.0 humanoid animation: ' + name)
    }
    clips.set(name, gltf.userData.vrmAnimations[0])
    if (!previewOnly) motionFiles[name] = await inspectMotionFile(name, gltf, (ok, message) => {
      const failure = name + ': ' + message
      if (!ok && !report.failures.includes(failure)) report.failures.push(failure)
    })
  }
  const gltf = await loader.loadAsync('/assets/model.vrm')
  const { vrm } = gltf.userData
  if (!vrm?.humanoid) throw new Error('VRM humanoid loader failed for model.vrm')
  const check = (ok, message) => {
    const failure = 'model.vrm: ' + message
    if (!ok && !report.failures.includes(failure)) report.failures.push(failure)
  }
  studio.scene.add(vrm.scene)
  const model = report.models['model.vrm'] = {}
  const idle = clips.get('idle')
  const idleClip = createVRMAnimationClip(idle, vrm)
  if (!previewOnly) {
    Object.assign(model, await inspectModel(gltf, check))
    poseForPreview(vrm, idle)
    const sheet = createSheet(4, 3, 150, 200)
    model.expressionChangedPixels = checkExpressions(vrm, studio, check, sheet)
    report.images.expressions = sheet.image()
    vrm.humanoid.resetNormalizedPose()
    vrm.update(0)
    model.hairMovement = checkHairMovement(vrm, check)
    // Exercise the full-body poses before measuring hair and alpha in idle.
    model.motions = {}
    for (const [name, motion] of clips) {
      if (!interactivePoses.has(name)) model.motions[name] = checkMotion(vrm, motion, name, check, idleClip)
    }
  }

  poseForPreview(vrm, idle)
  studio.renderer.setSize(540, 720)
  studio.frame(vrm, 'full')
  model.alpha = inspectAlpha(studio, check)
  if (!previewOnly) Object.assign(model, checkPickingAndCameras(vrm, studio, check))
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
  report.images.welcome = renderWelcome(vrm, clips.get('wave'), studio)
  if (!previewOnly) {
    for (const [name, motion] of clips) {
      if (interactivePoses.has(name)) model.motions[name] = checkMotion(vrm, motion, name, check, idleClip)
    }
    const sheet = createMotionSheet(clips.size)
    for (const [name, motion] of clips) model.motions[name].preview = sheet.add(name, vrm, motion, studio, check)
    report.images.motions = sheet.image()
    model.motionClearance = checkMotionClearance(vrm, clips, check)
  }
  studio.scene.remove(vrm.scene)
  studio.renderer.dispose()
  Object.assign(report.images, renderOutfit(vrm, createStudio()))
  return report
}
