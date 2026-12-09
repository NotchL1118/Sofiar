import { expect, it, vi } from "vitest"
import { cueToPresencePatch } from "../src/avatar/runtime"
import { sessionCapabilities } from "../src/useAvatarSession"

vi.mock("../src/preferences", () => ({ defaultUrl: "ws://localhost:47822" }))

const capabilities = { emotions: ["neutral", "happy"], postures: ["idle", "think"], gestures: ["wave"] }
const loaded = { url: "sofia.vrm", capabilities }

it("offers capabilities only while the current model, renderer and daemon are ready", () => {
  const ready = { active: true, running: true, modelUrl: loaded.url, loaded }
  expect(sessionCapabilities(ready)).toBe(capabilities)
  expect(sessionCapabilities({ ...ready, modelUrl: "another.vrm" })).toBeNull()
  expect(sessionCapabilities({ ...ready, active: false })).toBeNull()
  expect(sessionCapabilities({ ...ready, running: false })).toBeNull()
  expect(sessionCapabilities({ ...ready, loaded: null })).toBeNull()
})

it("resets blush on a supported emotion unless the Cue supplies it", () => {
  expect(cueToPresencePatch({ emotion: "happy" }, capabilities)).toEqual({ emotion: "happy", blush: false })
  expect(cueToPresencePatch({ emotion: "happy", blush: true }, capabilities)).toEqual({ emotion: "happy", blush: true })
})

it("ignores an unsupported emotion while keeping explicit blush and posture changes", () => {
  expect(cueToPresencePatch({ emotion: "angry", posture: "think" }, capabilities)).toEqual({ posture: "think" })
  expect(cueToPresencePatch({ emotion: "angry", blush: false }, capabilities)).toEqual({ blush: false })
  expect(cueToPresencePatch({ blush: true, posture: "peek" }, capabilities)).toEqual({ blush: true })
})

it("accepts emotions before loading and checks postures against the built-in list", () => {
  expect(cueToPresencePatch({ emotion: "angry", posture: "think" }, null)).toEqual({
    emotion: "angry", blush: false, posture: "think",
  })
  expect(cueToPresencePatch({ posture: "unknown" }, null)).toBeNull()
})

it("produces no presence update for empty, unsupported or transient Cues", () => {
  expect(cueToPresencePatch({}, capabilities)).toBeNull()
  expect(cueToPresencePatch({ emotion: "angry", posture: "unknown" }, capabilities)).toBeNull()
  expect(cueToPresencePatch({ gesture: "wave", gaze: "chat", distance: "close" }, capabilities)).toBeNull()
})
