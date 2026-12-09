import * as THREE from 'three'
import { loopingMotions, seconds } from './motion-pack.mjs'

const fps = 30
const identity = [0, 0, 0, 1]
const maxAngularVelocityJump = 0.06 // radians/second
const maxTranslationVelocityJump = 0.01 // metres/second

function samePose(a, b, rotation) {
  // q and -q represent exactly the same rotation. Match the precision of glTF FLOAT.
  return [1, ...(rotation ? [-1] : [])].some(sign =>
    a.every((value, i) => Math.fround(value) === Math.fround(sign * b[i])))
}

export async function inspectMotionFile(name, gltf, check) {
  const doc = gltf.parser.json
  const ext = doc.extensions.VRMC_vrm_animation
  const animation = doc.animations[0]
  const duration = seconds[name]
  const lastFrame = Math.round(duration * fps)
  const boneNames = new Map(Object.entries(ext.humanoid.humanBones).map(([bone, def]) => [def.node, bone]))
  const bindings = new Set()
  let baked = 0, constant = 0
  check(doc.animations.length === 1 && animation.name === name, 'expected a single animation named ' + name)
  check(animation.extras?.loop === loopingMotions.has(name), 'incorrect or missing loop flag')
  check(!ext.lookAt && !Object.keys(ext.expressions?.preset ?? {}).length &&
    !Object.keys(ext.expressions?.custom ?? {}).length, 'reserved lookAt or expression binding')
  for (const channel of animation.channels) {
    const { node, path } = channel.target
    const bone = boneNames.get(node)
    const label = bone + '.' + path
    check(Boolean(bone) && !['leftEye', 'rightEye', 'jaw'].includes(bone) &&
      (path === 'rotation' || (bone === 'hips' && path === 'translation')), 'unexpected animation target ' + label)
    check(!bindings.has(label), 'duplicate animation target ' + label)
    bindings.add(label)
    const sampler = animation.samplers[channel.sampler]
    check((sampler.interpolation ?? 'LINEAR') === 'LINEAR', 'expected LINEAR interpolation on ' + label)
    const [timeline, values] = await Promise.all([sampler.input, sampler.output].map(i => gltf.parser.getDependency('accessor', i)))
    const row = index => Array.from({ length: values.itemSize }, (_, i) => values.getComponent(index, i))
    const held = timeline.count === 2 && samePose(row(0), row(1), path === 'rotation')
    if (held) constant++
    else baked++
    check(values.count === timeline.count, 'one value per key on ' + label)
    check(Math.abs(timeline.getX(0)) < 1e-7 && Math.abs(timeline.getX(timeline.count - 1) - duration) < 1e-6,
      'incorrect first or last frame on ' + label)
    check(held || (timeline.count === lastFrame + 1 &&
      Array.from({ length: timeline.count }, (_, i) => Math.abs(timeline.getX(i) - i / fps) < 1e-6).every(Boolean)),
    'expected every 30 FPS key on ' + label)
    let valid = true
    for (let i = 0; i < values.count && valid; i++) {
      const value = row(i)
      valid = value.every(Number.isFinite) && (path !== 'rotation' || Math.abs(Math.hypot(...value) - 1) < 1e-5)
    }
    check(valid, 'invalid transform value on ' + label)
  }
  check(baked > 0, 'no moving 30 FPS channels')
  return { fps, frames: lastFrame + 1, loop: animation.extras?.loop, bakedChannels: baked, heldChannels: constant,
    runtimeFacialChannels: animation.channels.filter(ch => ch.target.path === 'weights' || !boneNames.has(ch.target.node) ||
      ['leftEye', 'rightEye', 'jaw'].includes(boneNames.get(ch.target.node))).length,
    reservedTracks: {
      lookAt: gltf.userData.vrmAnimations[0].lookAtTrack ? 1 : 0,
      expressionPreset: gltf.userData.vrmAnimations[0].expressionTracks.preset.size,
      expressionCustom: gltf.userData.vrmAnimations[0].expressionTracks.custom.size,
      eyeOrJaw: [...bindings].filter(key => /^(?:leftEye|rightEye|jaw)\./.test(key)).length,
    },
    hasHeadRotation: bindings.has('head.rotation'), hasHipsTranslation: bindings.has('hips.translation') }
}

function trackValue(track, end) {
  const size = track.getValueSize()
  return end ? Array.from(track.values.slice(-size)) : Array.from(track.values.slice(0, size))
}

function velocity(track, index, rotation) {
  const size = track.getValueSize()
  const dt = track.times[index + 1] - track.times[index]
  if (!rotation) {
    const first = new THREE.Vector3().fromArray(track.values, size * index)
    return new THREE.Vector3().fromArray(track.values, size * (index + 1)).sub(first).divideScalar(dt)
  }
  const first = new THREE.Quaternion().fromArray(track.values, size * index).normalize()
  const last = new THREE.Quaternion().fromArray(track.values, size * (index + 1)).normalize()
  const delta = first.invert().multiply(last)
  const axis = new THREE.Vector3(delta.x, delta.y, delta.z).multiplyScalar(delta.w < 0 ? -1 : 1)
  const magnitude = axis.length()
  return magnitude === 0 ? axis : axis.multiplyScalar(2 * Math.atan2(magnitude, Math.abs(delta.w)) / (magnitude * dt))
}

export function inspectEndpoints(name, vrm, clip, idle, check) {
  const loop = loopingMotions.has(name)
  const tracks = new Map(clip.tracks.map(track => [track.name, track]))
  const idleTracks = new Map(idle.tracks.map(track => [track.name, track]))
  const boneNames = Object.keys(vrm.humanoid.normalizedRestPose)
  const rest = vrm.humanoid.normalizedRestPose
  let channels = 0, exact = true, maxRotation = 0, maxTranslation = 0
  for (const bone of boneNames) {
    const target = vrm.humanoid.getNormalizedBoneNode(bone)
    for (const path of (bone === 'hips' ? ['quaternion', 'position'] : ['quaternion'])) {
      channels++
      const key = target.name + '.' + path
      const track = tracks.get(key)
      const rotation = path === 'quaternion'
      const fallback = rotation ? identity : rest.hips.position
      const start = track ? trackValue(track, false) : fallback
      const end = track ? trackValue(track, true) : fallback
      const idleTrack = idleTracks.get(key)
      const reference = loop ? start : (idleTrack ? trackValue(idleTrack, false) : fallback)
      const ok = samePose(start, reference, rotation) && samePose(end, reference, rotation)
      // The older sinusoidal loops can retain sub-float noise around a zero component.
      // Its angular error is below a millionth of a radian; gestures must match idle exactly.
      const continuous = loop && reference.every((v, i) => Math.abs(v - end[i]) < 1e-7)
      if (!ok && !continuous) exact = false
      check(ok || continuous, (loop ? 'loop endpoint ' : 'exact idle endpoints ') + name + '/' + bone + '.' + path)
      if (loop && track && track.times.length >= 2) {
        const jump = velocity(track, 0, rotation).distanceTo(velocity(track, track.times.length - 2, rotation))
        if (rotation) maxRotation = Math.max(maxRotation, jump)
        else maxTranslation = Math.max(maxTranslation, jump)
      }
    }
  }
  if (loop) {
    check(maxRotation <= maxAngularVelocityJump, 'loop angular velocity jump ' + name + ': ' + maxRotation + ' rad/s')
    check(maxTranslation <= maxTranslationVelocityJump, 'loop translation velocity jump ' + name + ': ' + maxTranslation + ' m/s')
  }
  return loop
    ? { channelsIncludingRest: channels, continuous: exact, maxAngularJumpRadPerSec: +maxRotation.toFixed(7),
      maxPositionJumpMetresPerSec: +maxTranslation.toFixed(7) }
    : { channelsIncludingRest: channels, exactIdleStartAndEnd: exact }
}
