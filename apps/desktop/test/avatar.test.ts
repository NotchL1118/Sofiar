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

const view: AvatarViewState = { visible: true, runState: "idle", speaking: false, theme: "light", stageSide: "left", framing: "full", snappedEdge: null, followPointer: true }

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
  const poses = [["idle", 0], ["think", 1], ["peek", 2], ["wave", 4]] as const
  const clips = new Map(poses.map(([name, x]) => [
    name, new AnimationClip(name, 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [x, x])]),
  ]))
  const body = animateBody(scene, clips)
  body.setPosture("think")
  // The hands travel up to the chin during this fade, so it lasts twice as long and starts softly.
  body.update(.15)
  expect(scene.position.x).toBeLessThan(.25)
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(.5)
  body.playGesture("wave")
  body.update(.15)
  expect(scene.position.x).toBeCloseTo(2.25)
  body.setPosture("peek")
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
  const { runtime, vrm, head, weight } = avatar({ initialCue: { emotion: "sad", blush: true, posture: "drowsy" } })
  runtime.mount(vrm, [["drowsy", headTurn(.2)]])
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

/** Steps at a display rate, since eased movements depend on the frames in between. */
function play(runtime: ReturnType<typeof createAvatarRuntime>, seconds: number) {
  for (let frame = 0; frame < seconds * 30; frame++) runtime.step(1 / 30)
}

it("turns the head after the eyes toward a pointer far outside the window, then looks back once it rests", () => {
  const { runtime, vrm, head, lookAt } = avatar({ mode: "overlay" })
  runtime.mount(vrm, [["idle", headTurn(0)]])
  play(runtime, 11)
  runtime.setPointer(-8, 2)
  expect(runtime.wantsHighFrameRate).toBe(false)
  runtime.step(1 / 30)
  const eyes = Math.atan2(lookAt.target!.position.x, lookAt.target!.position.z)
  expect(eyes).toBeLessThan(head.rotation.y)
  play(runtime, 2)
  expect(head.rotation.y).toBeLessThan(-.3)
  expect(head.rotation.y).toBeGreaterThan(-.45)
  expect(head.rotation.x).toBeLessThan(0)
  play(runtime, 4)
  expect(head.rotation.y).toBeCloseTo(0, 1)
  runtime.setPointer(.5, 0)
  expect(runtime.wantsHighFrameRate).toBe(true)
})

it("leaves the head to gestures, held postures and other gazes, and ignores the pointer when following is off", () => {
  const { runtime, vrm, head, lookAt } = avatar({ mode: "overlay" })
  const nod = headTurn(.2)
  nod.duration = 2
  runtime.mount(vrm, [["idle", headTurn(0)], ["nod", nod], ["drowsy", headTurn(.1)]])
  const keepMoving = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      runtime.setPointer(-8 - i % 2, 0)
      play(runtime, 1)
    }
  }
  keepMoving(2)
  expect(head.rotation.y).toBeLessThan(-.3)
  runtime.applyCue({ gesture: "nod" })
  keepMoving(1)
  expect(head.rotation.y).toBeCloseTo(.2)
  // A gesture started mid-follow must not bake the offset into the pose it returns to.
  play(runtime, 8)
  expect(head.rotation.y).toBeCloseTo(0)
  runtime.applyCue({ posture: "drowsy" })
  keepMoving(2)
  expect(head.rotation.y).toBeCloseTo(.1)
  expect(lookAt.target!.position.x).toBeLessThan(0)
  runtime.applyCue({ posture: "idle", gaze: "away" })
  keepMoving(3)
  expect(head.rotation.y).toBeGreaterThan(0)
  expect(lookAt.target!.position.x).toBeGreaterThan(0)
  runtime.applyCue({ gaze: "owner" })
  runtime.setView({ ...view, followPointer: false })
  keepMoving(5)
  expect(head.rotation.y).toBeCloseTo(0)
})

it("sways while speaking and fidgets at random intervals at rest, without touching the expression", () => {
  const rolls = [.9, .5, .5, .9]
  const { runtime, vrm, head, weight } = avatar({ random: () => rolls.shift() ?? .7 })
  runtime.mount(vrm, [["idle", headTurn(0)]])
  runtime.setView({ ...view, speaking: true })
  let widest = 0
  for (let frame = 0; frame < 90; frame++) {
    runtime.step(1 / 30)
    widest = Math.max(widest, Math.abs(head.rotation.x))
  }
  expect(widest).toBeGreaterThan(.02)
  expect(widest).toBeLessThan(.06)
  runtime.setView(view)
  play(runtime, 4)
  expect(Math.abs(head.rotation.x)).toBeLessThan(.001)
  let moved = 0
  for (let frame = 0; frame < 30 * 60; frame++) {
    runtime.step(1 / 30)
    moved = Math.max(moved, Math.abs(head.rotation.z))
  }
  expect(moved).toBeGreaterThan(.04)
  expect(weight("happy")).toBe(0)
  expect(weight("sad")).toBe(0)
})

it("plays think as a short gesture without disturbing the looping thinking posture", () => {
  const { runtime, vrm, head } = avatar()
  const think = headTurn(.4)
  think.duration = 7
  runtime.mount(vrm, [["idle", headTurn(0)], ["think", think]])
  runtime.applyCue({ gesture: "think" })
  play(runtime, 2)
  expect(head.rotation.y).toBeCloseTo(.4)
  play(runtime, 3)
  expect(head.rotation.y).toBeCloseTo(0)
  runtime.setView({ ...view, runState: "thinking" })
  play(runtime, 12)
  expect(head.rotation.y).toBeCloseTo(.4)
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

it("opens smug with a brief wink, then rests on smug with blinks that just close the lids", () => {
  const { runtime, vrm, weight } = avatar()
  for (const name of ["smug", "smugWink"]) vrm.expressionManager!.registerExpression(new VRMExpression(name))
  const { emotions } = runtime.mount(vrm, [])
  expect(emotions).toContain("smug")
  expect(emotions).not.toContain("smugWink")
  runtime.step(2)
  runtime.applyCue({ emotion: "smug" })
  // The regular blink would fall due at 2.8 s, inside the wink.
  runtime.step(.87)
  expect(weight("smugWink")).toBeCloseTo(1)
  expect(weight("smug")).toBeCloseTo(0)
  expect(weight("blink")).toBe(0)
  runtime.step(1.23)
  runtime.step(.07)
  expect(weight("blink")).toBeCloseTo(.72)
  expect(weight("smugWink")).toBeCloseTo(0)
  expect(weight("smug")).toBeCloseTo(1)
  // Repeating the held emotion does not wink again.
  runtime.applyCue({ emotion: "smug" })
  runtime.step(.5)
  expect(weight("smugWink")).toBeCloseTo(0)
})

it("holds smug directly on a model without the wink", () => {
  const { runtime, vrm, weight } = avatar()
  vrm.expressionManager!.registerExpression(new VRMExpression("smug"))
  runtime.mount(vrm, [])
  runtime.applyCue({ emotion: "smug" })
  runtime.step(1)
  expect(weight("smug")).toBeCloseTo(1)
})

it.each([["left", 0, 25], ["right", .75, 31]] as const)(
  "briefly peeks when idle on the %s edge and follows the run's thinking state", (snappedEdge, random, delay) => {
    const { runtime, vrm, head } = avatar({ mode: "overlay", view: { ...view, snappedEdge }, random: () => random })
    runtime.mount(vrm, [["idle", headTurn(0)], ["peek", headTurn(.4)], ["think", headTurn(-.4)]])
    runtime.step(delay - .1)
    expect(head.rotation.y).toBeCloseTo(0)
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(.4)
    runtime.step(4.9)
    expect(head.rotation.y).toBeCloseTo(.4)
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(0)
    runtime.setView({ ...view, snappedEdge: "bottom" })
    runtime.step(60)
    expect(head.rotation.y).toBeCloseTo(0)
    runtime.setView({ ...view, snappedEdge, runState: "thinking" })
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(-.4)
    runtime.setView({ ...view, snappedEdge })
    runtime.step(.4)
    expect(head.rotation.y).toBeCloseTo(0)
  })

it("uses think only during thinking and relaxes held pose, expression, gaze and distance after 30 quiet seconds", () => {
  vi.useFakeTimers()
  const onPoseIdle = vi.fn()
  const { runtime, vrm, head, weight, lookAt } = avatar({ onPoseIdle })
  runtime.mount(vrm, [["idle", headTurn(0)], ["think", headTurn(-.4)], ["drowsy", headTurn(.4)]])
  runtime.applyCue({ posture: "drowsy", emotion: "happy", blush: true, gaze: "away", distance: "close" })
  runtime.step(1)
  expect(weight("happy")).toBeCloseTo(1)
  expect(weight("blush")).toBeCloseTo(1)
  expect(lookAt.target!.position.x).toBeGreaterThan(0)
  const closeZ = runtime.camera.position.z

  vi.advanceTimersByTime(29_000)
  runtime.setView({ ...view, runState: "thinking" })
  runtime.step(.3)
  expect(head.rotation.y).toBeCloseTo(-.4)
  vi.advanceTimersByTime(30_000)
  runtime.setView(view)
  runtime.applyCue({ posture: "think" })
  runtime.step(.3)
  expect(head.rotation.y).toBeCloseTo(.4)

  vi.advanceTimersByTime(29_000)
  runtime.setView({ ...view, speaking: true })
  vi.advanceTimersByTime(30_000)
  runtime.setView(view)
  vi.advanceTimersByTime(29_000)
  runtime.applyCue({ emotion: "happy", blush: true })
  vi.advanceTimersByTime(29_000)
  expect(onPoseIdle).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  expect(onPoseIdle).toHaveBeenCalledOnce()
  runtime.step(3)
  expect(head.rotation.y).toBeCloseTo(0)
  expect(weight("neutral")).toBeCloseTo(1)
  expect(weight("happy")).toBeCloseTo(0)
  expect(weight("blush")).toBeCloseTo(0)
  expect(lookAt.target!.position.x).toBeCloseTo(0)
  expect(runtime.camera.position.z).toBeGreaterThan(closeZ)
})

it("plays the latest gesture held before mount and returns to the requested base posture", () => {
  const { runtime, vrm, head } = avatar()
  const nod = headTurn(.4)
  nod.duration = 12
  runtime.applyCue({ gesture: "wave", posture: "peek" })
  runtime.applyCue({ gesture: "nod" })
  runtime.mount(vrm, [["peek", headTurn(.2)], ["wave", headTurn(.8)], ["nod", nod]])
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
    onReady: ready, onTouch: vi.fn(), onPoseIdle: vi.fn() })
  await Promise.resolve()
  expect(replaceChildren).toHaveBeenCalledWith(expect.objectContaining({ className: "avatar-fallback" }))
  expect(ready).toHaveBeenCalledWith({ emotions: EMOTIONS, postures: POSTURES.filter(name => name !== "think"), gestures: GESTURES })
  avatar.setView({ ...view, visible: false, runState: "speaking", speaking: true, theme: "dark" })
  expect(avatar.hitTest(1, 1)).toBeNull()
  avatar.dispose()
  expect(replaceChildren).toHaveBeenLastCalledWith()
})
