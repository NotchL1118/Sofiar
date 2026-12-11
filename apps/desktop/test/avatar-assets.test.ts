import { readFile, readdir } from "node:fs/promises"
import { Quaternion, Vector3 } from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { VRMLoaderPlugin, type VRM } from "@pixiv/three-vrm"
import { VRMAnimationLoaderPlugin, type VRMAnimation } from "@pixiv/three-vrm-animation"
import { expect, it, onTestFinished, vi } from "vitest"
import { GESTURES, POSTURES } from "../src/avatar/motion"
import { createAvatarRuntime, type AvatarViewState } from "../src/avatar/runtime"

const view: AvatarViewState = { visible: true, runState: "idle", speaking: false, theme: "light", stageSide: "left", framing: "full", snappedEdge: null, followPointer: true }

async function mountAvatar() {
  // The asset test exercises real geometry and bones with opaque one-pixel textures.
  vi.stubGlobal("self", globalThis)
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close() {} }))
  onTestFinished(() => { vi.unstubAllGlobals() })
  const loader = new GLTFLoader().register(parser => new VRMLoaderPlugin(parser))
    .register(parser => new VRMAnimationLoaderPlugin(parser))
  const assets = new URL("../assets/avatar/", import.meta.url)
  async function load(file: string) {
    const bytes = await readFile(new URL(file, assets))
    return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "")
  }
  const vrm: VRM = (await load("model.vrm")).userData.vrm
  const files = await readdir(new URL("motions/", assets))
  const motions = new Map(await Promise.all(files.filter(file => file.endsWith(".vrma")).map(async file => {
    const { userData } = await load("motions/" + file)
    return [file.slice(0, -5), userData.vrmAnimations[0] as VRMAnimation] as const
  })))
  const runtime = createAvatarRuntime({ mode: "stage", sampleAlpha: () => 1, view })
  const capabilities = runtime.mount(vrm, motions)
  onTestFinished(() => runtime.dispose())
  return { runtime, vrm, motions, capabilities }
}

it("plays the thinking posture and every advertised motion on the shipped humanoid", async () => {
  const { runtime, vrm, motions, capabilities } = await mountAvatar()
  expect(capabilities.emotions).toEqual(expect.arrayContaining(["neutral", "happy", "shy", "sleepy", "smug"]))
  expect(capabilities.emotions).not.toContain("blush")
  expect(vrm.expressionManager!.getExpression("smugWink")?.binds.length).toBeGreaterThan(0)
  expect(capabilities.emotions).not.toContain("smugWink")
  expect(capabilities.postures).toEqual(POSTURES.filter(name => name !== "think"))
  expect(capabilities.gestures).toEqual(GESTURES)
  const names = [...new Set([...POSTURES, ...GESTURES])]
  expect([...motions.keys()].sort()).toEqual([...names].sort())

  for (const name of names) {
    const motion = motions.get(name)!
    runtime.setView(name === "think" ? { ...view, runState: "thinking" } : view)
    if (name !== "think") runtime.applyCue(POSTURES.includes(name) ? { posture: name } : { gesture: name })
    const t = motion.duration / 2
    runtime.step(t)
    expect(motion.humanoidTracks.rotation.size, name).toBeGreaterThan(0)
    for (const [bone, track] of motion.humanoidTracks.rotation) {
      const expected = new Quaternion().fromArray(track.InterpolantFactoryMethodLinear().evaluate(t))
      const actual = vrm.humanoid.getNormalizedBoneNode(bone)!.quaternion
      expect(actual.angleTo(expected), name + " " + bone).toBeLessThan(.001)
    }
  }
})

it("picks the head, face, torso and hands on the shipped avatar in the full-body Stage view", async () => {
  const { runtime, vrm } = await mountAvatar()
  runtime.step(1 / 60)
  expect(runtime.hitTest(0, .82)).toBe("head")
  expect(runtime.hitTest(0, .70)).toBe("face")
  expect(runtime.hitTest(0, .36)).toBe("torso")
  for (const side of ["left", "right"] as const) {
    const wrist = vrm.humanoid.getRawBoneNode(`${side}Hand`)!.getWorldPosition(new Vector3())
    const knuckle = vrm.humanoid.getRawBoneNode(`${side}MiddleProximal`)!.getWorldPosition(new Vector3())
    const palm = wrist.lerp(knuckle, .8).project(runtime.camera)
    expect(runtime.hitTest(palm.x, palm.y)).toBe("hands")
  }
  expect(runtime.hitTest(-.8, .7)).toBeNull()
})
