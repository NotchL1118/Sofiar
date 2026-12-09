import { AnimationClip, Group, NumberKeyframeTrack, Object3D, QuaternionKeyframeTrack, Vector2, Vector3 } from "three"
import { VRM, VRMExpression, VRMExpressionManager, VRMHumanoid, VRMLookAt, VRMRequiredHumanBoneName, VRMSpringBoneJoint,
  VRMSpringBoneManager, type VRMHumanBones } from "@pixiv/three-vrm"
import { VRMAnimation } from "@pixiv/three-vrm-animation"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"
import { animateBody, GESTURES, POSTURES } from "../src/avatar/motion"
import { EMOTIONS } from "../src/avatar/pose"
import { createAvatarRuntime } from "../src/avatar/runtime"
import { watchTouch } from "../src/avatar/touch"
import { createVrmAvatar, type AvatarViewState } from "../src/avatar/vrm-avatar"

const view: AvatarViewState = { visible: true, runState: "idle", speaking: false, theme: "light", stageSide: "left", framing: "full", snappedEdge: null }

function avatar(options: Partial<Parameters<typeof createAvatarRuntime>[0]> = {}) {
  const scene = new Group()
  const bones = Object.fromEntries(Object.values(VRMRequiredHumanBoneName).map(name => {
    const node = new Object3D()
    node.name = name
    scene.add(node)
    return [name, { node }]
  })) as VRMHumanBones
  bones.hips.node.position.y = 1
  bones.head.node.position.y = 2
  const humanoid = new VRMHumanoid(bones)
  scene.add(humanoid.normalizedHumanBonesRoot)
  const expressions = new VRMExpressionManager()
  for (const name of ["neutral", "happy", "sad", "blush", "blink", "aa", "ih"]) expressions.registerExpression(new VRMExpression(name))
  const lookAt = new VRMLookAt(humanoid, { applyYawPitch() {}, lookAt() {} })
  const vrm = new VRM({ scene, humanoid, lookAt, expressionManager: expressions, springBoneManager: new VRMSpringBoneManager(),
    meta: { metaVersion: "1", name: "fixture", authors: [], licenseUrl: "" } })
  const runtime = createAvatarRuntime({ mode: "stage", view, random: () => 0, ...options })
  onTestFinished(() => runtime.dispose())
  return { runtime, vrm, head: bones.head.node, lookAt, weight: (name: string) => expressions.getValue(name)! }
}

function headTurn(angle: number) {
  const motion = new VRMAnimation()
  motion.duration = 1
  motion.humanoidTracks.rotation.set("head", new QuaternionKeyframeTrack("head", [0], [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)]))
  return motion
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("blends uninterrupted from a gesture into the latest requested looping posture", () => {
  const scene = new Object3D()
  const poses = [["idle", 0], ["think", 1], ["crossed_arms", 2], ["wave", 4]] as const
  const clips = new Map(poses.map(([name, x]) => [
    name, new AnimationClip(name, 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [x, x])]),
  ]))
  const body = animateBody(scene, clips)
  body.setPosture("think")
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(.5)
  body.playGesture("wave")
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(2.25)
  body.setPosture("crossed_arms")
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(4)
  expect(body.gesturing).toBe(true)
  body.update(.71)
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(3)
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(2)
  expect(body.gesturing).toBe(false)
  body.dispose()
  expect(scene.position.x).toBe(0)
})

it.each(["stage", "overlay"] as const)("frames the avatar in %s and pulls back for narrow windows", mode => {
  const { runtime, vrm, head } = avatar({ mode })
  runtime.mount(vrm, [])
  const camera = runtime.camera
  const span = () => camera.getViewSize(camera.position.z, new Vector2()).y / head.position.y
  const elevation = () => camera.position.y / head.position.y
  runtime.step(1 / 60)
  expect(span()).toBeCloseTo(mode === "stage" ? 1.35 : .68)
  expect(elevation()).toBeCloseTo(mode === "stage" ? .55 : .88)
  runtime.applyCue({ distance: "normal" })
  runtime.step(2)
  expect(span()).toBeCloseTo(mode === "stage" ? .69 : .68)
  expect(elevation()).toBeCloseTo(mode === "stage" ? .87 : .88)

  const before = span()
  runtime.applyCue({ distance: "close" })
  runtime.step(1 / 60)
  const close = mode === "stage" ? .36 : .48
  expect(span()).toBeLessThan(before)
  expect(span()).toBeGreaterThan(close)
  runtime.step(2)
  expect(span()).toBeCloseTo(close)
  expect(elevation()).toBeCloseTo(mode === "stage" ? 1.01 : .96)
  runtime.setAspect(.4)
  runtime.step(2)
  const minWidth = mode === "stage" ? .32 : .46
  expect(span()).toBeCloseTo(minWidth / .4)
  runtime.setAspect(.1)
  runtime.step(2)
  expect(span()).toBeCloseTo(minWidth / .2)
})

it("damps the stage camera from full body to thighs up and still follows distance cues", () => {
  const { runtime, vrm, head } = avatar()
  runtime.mount(vrm, [])
  const camera = runtime.camera
  const span = () => camera.getViewSize(camera.position.z, new Vector2()).y / head.position.y
  runtime.step(1 / 60)
  const full = span()
  runtime.setView({ ...view, framing: "theater" })
  runtime.step(1 / 60)
  expect(span()).toBeLessThan(full)
  expect(span()).toBeGreaterThan(.82)
  runtime.step(2)
  expect(span()).toBeCloseTo(.82)
  expect(camera.position.y / head.position.y).toBeCloseTo(.8)
  runtime.applyCue({ distance: "normal" })
  runtime.step(2)
  expect(span()).toBeCloseTo(.69)
  runtime.applyCue({ distance: "close" })
  runtime.step(2)
  expect(span()).toBeCloseTo(.36)
})

it("seeds the initial Cue on mount, damps expression changes and only resets blush for supported emotions", () => {
  const { runtime, vrm, head, weight } = avatar({ initialCue: { emotion: "sad", blush: true, posture: "think" } })
  runtime.mount(vrm, [["think", headTurn(.2)]])
  runtime.step(1)
  expect(head.rotation.y).toBeCloseTo(.2)
  expect(weight("sad")).toBeCloseTo(1)
  expect(weight("blush")).toBeCloseTo(1)
  runtime.applyCue({ emotion: "unknown" })
  runtime.step(1)
  expect(weight("sad")).toBeCloseTo(1)
  expect(weight("blush")).toBeCloseTo(1)
  runtime.applyCue({ emotion: "happy" })
  runtime.step(.05)
  expect(weight("happy")).toBeGreaterThan(0)
  expect(weight("happy")).toBeLessThan(1)
  runtime.step(1)
  expect(weight("happy")).toBeCloseTo(1)
  expect(weight("sad")).toBeCloseTo(0)
  expect(weight("blush")).toBeCloseTo(0)
  runtime.applyCue({ emotion: "sad", blush: true })
  runtime.step(1)
  expect(weight("blush")).toBeCloseTo(1)
  runtime.applyCue({ emotion: "unknown", blush: false })
  runtime.step(1)
  expect(weight("sad")).toBeCloseTo(1)
  expect(weight("blush")).toBeCloseTo(0)
})

it("softens a head tap for 1.5 s and lets a new emotion interrupt a full-strength head stroke", () => {
  const { runtime, vrm, head, weight } = avatar()
  runtime.mount(vrm, [["idle", headTurn(0)], ["tilt_head", headTurn(.3)], ["headpat_enjoy", headTurn(.6)]])
  runtime.applyCue({ emotion: "sad" })
  runtime.reactToTouch("head", "tap")
  runtime.step(.6)
  expect(head.rotation.y).toBeCloseTo(.3)
  runtime.applyCue({ emotion: "unknown" })
  runtime.step(.89)
  expect(weight("happy")).toBeCloseTo(.55)
  expect(weight("blush")).toBeCloseTo(0)
  runtime.step(.02)
  expect(weight("sad")).toBeGreaterThan(0)
  runtime.step(.6)
  expect(weight("sad")).toBeCloseTo(1)
  runtime.reactToTouch("head", "stroke")
  runtime.step(.6)
  expect(head.rotation.y).toBeCloseTo(.6)
  expect(weight("happy")).toBeCloseTo(1)
  expect(weight("blush")).toBeCloseTo(1)
  runtime.applyCue({ emotion: "neutral" })
  runtime.step(.6)
  expect(weight("neutral")).toBeCloseTo(1)
  expect(weight("happy")).toBeCloseTo(0)
  expect(weight("blush")).toBeCloseTo(0)
})

it("looks at the pointer, away, or toward the chat on either side of the Stage", () => {
  const { runtime, vrm, head, lookAt } = avatar()
  runtime.mount(vrm, [])
  const eyes = lookAt.target!.position
  runtime.setPointer(-1, 1)
  runtime.step(1)
  expect(eyes.x).toBeLessThan(0)
  expect(eyes.y).toBeGreaterThan(head.position.y)
  runtime.clearPointer()
  runtime.step(1)
  expect(eyes.x).toBeCloseTo(0)
  expect(eyes.y).toBeCloseTo(head.position.y)
  runtime.applyCue({ gaze: "away" })
  runtime.step(1)
  expect(eyes.x).toBeGreaterThan(0)
  expect(eyes.y).toBeLessThan(head.position.y)
  runtime.applyCue({ gaze: "chat" })
  runtime.setView({ ...view, stageSide: "right" })
  runtime.step(1)
  expect(eyes.x).toBeLessThan(0)
  runtime.setView(view)
  runtime.step(1)
  expect(eyes.x).toBeGreaterThan(0)
})

it("alternates speaking vowels and closes the mouth when speech stops", () => {
  const { runtime, vrm, weight } = avatar()
  runtime.mount(vrm, [])
  runtime.setView({ ...view, speaking: true })
  runtime.step(1 / 12)
  expect(weight("aa")).toBeGreaterThan(.5)
  expect(weight("ih")).toBe(0)
  runtime.step(1 / 6)
  expect(weight("ih")).toBeGreaterThan(.5)
  expect(weight("aa")).toBeLessThan(.05)
  runtime.step(11)
  expect(runtime.wantsHighFrameRate).toBe(true)
  runtime.setView(view)
  runtime.step(.5)
  expect(weight("aa")).toBeCloseTo(0)
  expect(weight("ih")).toBeCloseTo(0)
})

it("uses the supplied randomness and simulation time to blink", () => {
  const { runtime, vrm, weight } = avatar({ random: () => .5 })
  runtime.mount(vrm, [])
  runtime.step(4.14)
  expect(weight("blink")).toBe(0)
  runtime.step(.08)
  expect(weight("blink")).toBeCloseTo(1)
  runtime.step(.08)
  expect(weight("blink")).toBe(0)
})

it.each([["left", 0, 25, .4], ["right", .75, 31, -.4]] as const)(
  "plays the scheduled dock posture for five seconds on the %s edge", (snappedEdge, random, delay, angle) => {
    const { runtime, vrm, head } = avatar({ mode: "overlay", view: { ...view, snappedEdge }, random: () => random })
    runtime.mount(vrm, [["idle", headTurn(0)], ["peek", headTurn(.4)], ["think", headTurn(-.4)]])
    runtime.step(delay - .1)
    expect(head.rotation.y).toBeCloseTo(0)
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(angle)
    runtime.step(4.9)
    expect(head.rotation.y).toBeCloseTo(angle)
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(0)
    runtime.setView({ ...view, snappedEdge: "bottom" })
    runtime.step(60)
    expect(head.rotation.y).toBeCloseTo(0)
  })

it("plays the latest gesture held before mount and returns to the requested base posture", () => {
  const { runtime, vrm, head } = avatar()
  const nod = headTurn(.4)
  nod.duration = 12
  runtime.applyCue({ gesture: "wave", posture: "think" })
  runtime.applyCue({ gesture: "nod" })
  runtime.mount(vrm, [["think", headTurn(.2)], ["wave", headTurn(.8)], ["nod", nod]])
  runtime.step(11)
  expect(head.rotation.y).toBeCloseTo(.4)
  expect(runtime.wantsHighFrameRate).toBe(true)
  runtime.step(1)
  runtime.step(.4)
  expect(head.rotation.y).toBeCloseTo(.2)
  expect(runtime.wantsHighFrameRate).toBe(false)
})

it("pushes spring gravity opposite the drag and exponentially settles to its original direction and power", () => {
  const { runtime, vrm, head } = avatar()
  const tip = new Object3D()
  tip.position.y = -.1
  head.add(tip)
  const joint = new VRMSpringBoneJoint(head, tip, { gravityDir: new Vector3(0, -1, 0), gravityPower: .25 })
  vrm.springBoneManager!.addJoint(joint)
  vrm.springBoneManager!.setInitState()
  runtime.mount(vrm, [])
  const { settings } = joint
  const force = () => settings.gravityDir.clone().multiplyScalar(settings.gravityPower)
  runtime.step(10.1)
  expect(runtime.wantsHighFrameRate).toBe(false)
  runtime.applyDragVelocity(1200, 600)
  expect(runtime.wantsHighFrameRate).toBe(true)
  runtime.step(.13)
  expect(force().x).toBeCloseTo(-Math.exp(-1))
  expect(force().y).toBeCloseTo(-.25 + .5 * Math.exp(-1))
  runtime.step(.13)
  expect(force().x).toBeCloseTo(-Math.exp(-2))
  runtime.step(1)
  expect(settings.gravityDir.toArray()).toEqual([0, -1, 0])
  expect(settings.gravityPower).toBe(.25)
})

it("reacts on contact, recognizes total travel, and groups each zone and kind after 1.2 s", () => {
  vi.useFakeTimers()
  const host = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() }) as unknown as HTMLElement
  const report = vi.fn()
  const react = vi.fn()
  const stop = watchTouch(host, x => x < 0 ? null : x > 80 ? "face" : "head", react, report)
  function pointer(type: string, x: number, time: number) {
    const event = Object.assign(new Event(type), { clientX: x, clientY: 0, pointerId: 1, isPrimary: true, button: 0 })
    Object.defineProperty(event, "timeStamp", { value: time })
    host.dispatchEvent(event)
  }
  pointer("pointerdown", 0, 0)
  pointer("pointermove", 8, 4)
  pointer("pointermove", 2, 10)
  pointer("pointermove", 30, 300)
  pointer("pointermove", 1, 610)
  pointer("pointerup", 1, 620)
  pointer("pointerdown", 81, 630)
  pointer("pointerup", 84, 660)
  pointer("pointerdown", -1, 680)
  pointer("pointerup", -1, 690)
  expect(react.mock.calls).toEqual([["head", "stroke"], ["head", "stroke"], ["face", "tap"]])
  expect(report).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1199)
  expect(report).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(report.mock.calls).toEqual([[{ zone: "head", kind: "stroke", count: 2 }], [{ zone: "face", kind: "tap", count: 1 }]])
  stop()
})

it("mounts the fallback and reports capabilities when WebGL is unavailable", async () => {
  const doc = Object.assign(new EventTarget(), { createElementNS() { throw new Error("WebGL unavailable") }, createElement: () => ({}) })
  vi.stubGlobal("document", doc)
  const replaceChildren = vi.fn()
  const host = Object.assign(new EventTarget(), { replaceChildren }) as unknown as HTMLElement
  const ready = vi.fn()
  const avatar = createVrmAvatar(host, { mode: "stage", view, modelUrl: "./assets/avatar/model.vrm",
    onReady: ready, onTouch: vi.fn() })
  await Promise.resolve()
  expect(replaceChildren).toHaveBeenCalledWith(expect.objectContaining({ className: "avatar-fallback" }))
  expect(ready).toHaveBeenCalledWith({ emotions: EMOTIONS, postures: POSTURES, gestures: GESTURES })
  avatar.setView({ ...view, visible: false, runState: "speaking", speaking: true, theme: "dark" })
  expect(avatar.hitTest(1, 1)).toBeNull()
  avatar.dispose()
  expect(replaceChildren).toHaveBeenLastCalledWith()
})
