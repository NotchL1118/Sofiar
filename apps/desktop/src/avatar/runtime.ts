import { AmbientLight, DirectionalLight, MathUtils, PerspectiveCamera, Scene, Vector3, type AnimationClip } from "three"
import { VRMUtils, type VRM } from "@pixiv/three-vrm"
import { createVRMAnimationClip, VRMLookAtQuaternionProxy, type VRMAnimation } from "@pixiv/three-vrm-animation"
import type { AvatarCapabilities, AvatarCue, AvatarDistance, RunState, TouchKind, TouchZone } from "../protocol"
import { animateBody, GESTURES, POSTURES } from "./motion"
import { createAvatarPicker, type SampleAlpha } from "./picking"
import { animateFace, springWind, type FacePose } from "./pose"

export interface AvatarViewState {
  visible: boolean
  runState: RunState
  speaking: boolean
  theme: "light" | "dark"
  stageSide: "left" | "right"
  framing: "full" | "theater"
  snappedEdge: "left" | "right" | "bottom" | null
}

interface RuntimeOptions {
  mode: "stage" | "overlay"
  view: AvatarViewState
  initialCue?: AvatarCue
  random?: () => number
  sampleAlpha?: SampleAlpha
}

type Motions = Iterable<readonly [string, VRMAnimation]>

export function cueToPresencePatch(cue: AvatarCue, capabilities?: Pick<AvatarCapabilities, "emotions" | "postures"> | null) {
  const patch: Pick<AvatarCue, "emotion" | "blush" | "posture"> = {}
  if (cue.emotion !== undefined && (!capabilities || capabilities.emotions.includes(cue.emotion))) {
    patch.emotion = cue.emotion
    patch.blush = cue.blush ?? false
  } else if (cue.blush !== undefined) patch.blush = cue.blush
  if (cue.posture !== undefined && (capabilities?.postures ?? POSTURES).includes(cue.posture)) patch.posture = cue.posture
  return Object.keys(patch).length ? patch : null
}

function studioLights(scene: Scene) {
  const ambient = new AmbientLight()
  const key = new DirectionalLight()
  key.position.set(-2.5, 4, 4)
  const rim = new DirectionalLight()
  rim.position.set(2, 3, -2)
  scene.add(ambient, key, rim)
  return (theme: AvatarViewState["theme"]) => {
    const night = theme === "dark"
    ambient.color.set(night ? 0xc4cee9 : 0xfff5eb)
    ambient.intensity = night ? .75 : 1.2
    key.color.set(night ? 0xffe6cb : 0xfff1df)
    key.intensity = night ? 1.5 : 1.95
    rim.color.set(night ? 0xb4cdfa : 0xdae8fc)
    rim.intensity = night ? 1 : .65
  }
}

function framing(mode: RuntimeOptions["mode"], layout: AvatarViewState["framing"], distance?: AvatarDistance): [span: number, elevation: number, minWidth: number] {
  if (mode === "overlay") return distance === "close" ? [.48, .96, .46] : [.68, .88, .46]
  if (distance === "normal") return [.69, .87, .52]
  if (distance === "close") return [.36, 1.01, .32]
  if (layout === "theater") return [.82, .8, .58]
  return [1.35, .55, .72]
}

function touchReflex(zone: TouchZone, kind: TouchKind) {
  switch (zone) {
    case "head": return kind === "stroke" ? { gesture: "headpat_enjoy", emotion: "happy", blush: true } : { gesture: "tilt_head", emotion: "happy" }
    case "face": return { gesture: "shy_fidget", emotion: "shy", blush: true }
    case "torso": return { gesture: "flinch", emotion: "surprised" }
    case "hands": return { gesture: kind === "tap" ? "cheer" : "shy_fidget", emotion: "happy", blush: true }
  }
}

export function createAvatarRuntime({ mode, view, initialCue, random = Math.random, sampleAlpha }: RuntimeOptions) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(24, 1, .01, 100)
  const colorLights = studioLights(scene)
  colorLights(view.theme)
  const held: FacePose & { posture: string, distance?: AvatarDistance } = { emotion: "neutral", blush: false, posture: "idle", gaze: "owner" }
  let pendingGesture: string | undefined
  let model: ReturnType<typeof prepareModel> | undefined
  let span = 0
  let elevation = 0
  let now = 0
  let lastActivity = 0
  let nextDockPose = 25 + random() * 8
  let dockPose: { name: string, until: number } | undefined

  function active() {
    lastActivity = now
    nextDockPose = now + 25 + random() * 8
    dockPose = undefined
  }

  function basePosture() {
    if (held.posture !== "idle") return held.posture
    if (view.runState === "thinking") return "think"
    if (mode === "overlay" && view.runState === "idle" && !view.speaking && (view.snappedEdge === "left" || view.snappedEdge === "right")) {
      if (now >= nextDockPose) {
        dockPose = { name: random() < .5 ? "peek" : "think", until: now + 5 }
        nextDockPose = now + 30 + random() * 20
      }
      if (dockPose && now < dockPose.until) return dockPose.name
    }
    return "idle"
  }

  function frameCamera(h: number, dt: number) {
    const [toSpan, toElevation, minWidth] = framing(mode, view.framing, held.distance)
    const fittedSpan = Math.max(toSpan, minWidth / Math.max(camera.aspect, .2))
    span = span ? MathUtils.damp(span, fittedSpan, 7, dt) : fittedSpan
    elevation = elevation ? MathUtils.damp(elevation, toElevation, 7, dt) : toElevation
    camera.position.set(0, h * elevation, span * h * .5 / Math.tan(MathUtils.degToRad(camera.fov / 2)))
    camera.updateMatrixWorld()
  }

  function prepareModel(vrm: VRM, motions: Motions) {
    VRMUtils.rotateVRM0(vrm)
    vrm.scene.updateMatrixWorld(true)
    const h = vrm.humanoid.getRawBoneNode("head")!.getWorldPosition(new Vector3()).y
    if (!(h > 0)) throw new Error("VRM 头部高度无效")
    if (vrm.lookAt) {
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt)
      proxy.name = "VRMLookAtQuaternionProxy"
      vrm.scene.add(proxy)
    }
    const clips = new Map<string, AnimationClip>()
    for (const [name, motion] of motions) clips.set(name, createVRMAnimationClip(motion, vrm))
    const face = animateFace(vrm, h, random)
    const capabilities = { emotions: face.emotions, postures: [...POSTURES], gestures: [...GESTURES] }
    return { vrm, h, capabilities, body: animateBody(vrm.scene, clips), face,
      wind: springWind(vrm), pick: createAvatarPicker(vrm, camera, h, sampleAlpha) }
  }

  function dispose() {
    if (!model) return
    scene.remove(model.vrm.scene, model.face.eyeTarget)
    model.body.dispose()
    VRMUtils.deepDispose(model.vrm.scene)
    model = undefined
    span = elevation = 0
  }

  function applyCue(cue: AvatarCue) {
    active()
    const patch = cueToPresencePatch(cue, model?.capabilities)
    Object.assign(held, patch)
    if (cue.gaze !== undefined) held.gaze = cue.gaze
    if (cue.distance !== undefined) held.distance = cue.distance
    model?.face.apply(held, patch?.blush !== undefined)
    if (cue.gesture) {
      if (model) model.body.playGesture(cue.gesture)
      else pendingGesture = cue.gesture
    }
  }
  if (initialCue) applyCue(initialCue)

  return {
    scene, camera,
    get mounted() { return !!model },
    get wantsHighFrameRate() { return view.speaking || model?.body.gesturing === true || now - lastActivity < 10 },
    mount(vrm: VRM, motions: Motions): AvatarCapabilities {
      const next = prepareModel(vrm, motions)
      const { face, body } = next
      if (!face.emotions.includes(held.emotion)) held.emotion = "neutral"
      face.apply(held, false)
      body.setPosture(basePosture())
      if (pendingGesture) body.playGesture(pendingGesture)
      pendingGesture = undefined
      dispose()
      scene.add(vrm.scene, face.eyeTarget)
      model = next
      return next.capabilities
    },
    applyCue,
    setView(next: AvatarViewState) {
      if (view === next) return
      if (next.theme !== view.theme) colorLights(next.theme)
      view = next
      active()
    },
    setAspect(aspect: number) {
      camera.aspect = aspect
      camera.updateProjectionMatrix()
      active()
    },
    step(dt: number) {
      now += dt
      if (!model) return
      const { body, face, h, vrm, wind } = model
      frameCamera(h, dt)
      body.setPosture(basePosture())
      body.update(dt)
      face.update(dt, view.speaking, view.stageSide)
      wind.update(dt)
      vrm.update(dt)
    },
    setPointer(ndcX: number, ndcY: number) {
      model?.face.setPointer(ndcX, ndcY)
      active()
    },
    clearPointer() { model?.face.setPointer(0, 0) },
    reactToTouch(zone: TouchZone, kind: TouchKind) {
      if (!model) return
      active()
      const cue = touchReflex(zone, kind)
      model.body.playGesture(cue.gesture)
      model.face.react(cue, zone === "head" && kind === "tap")
    },
    hitTest(ndcX: number, ndcY: number): TouchZone | null {
      if (!model) return null
      model.vrm.scene.updateMatrixWorld()
      return model.pick(ndcX, ndcY)
    },
    applyDragVelocity(vx: number, vy: number) {
      model?.wind.push(vx, vy)
      active()
    },
    dispose,
  }
}
