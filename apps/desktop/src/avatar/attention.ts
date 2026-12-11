import { Euler, MathUtils, Object3D, Quaternion, Vector2, Vector3 } from "three"
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm"
import type { AvatarGaze } from "../protocol"

/** Seconds of stillness after which she stops watching the pointer and looks back at the Owner. */
const POINTER_INTEREST = 3
const HEAD_SHARE = .45
const MAX_YAW = .42
const MAX_PITCH = .22
/** Motions that leave the head free. Every other motion owns it while it plays. */
const HEAD_FREE = ["idle", "wave", "flinch", "sigh"]
/** Looping postures that hold the head still but let the eyes follow a little. */
const SOFT_EYES = ["think", "drowsy", "peek"]

export interface AttentionInput {
  gaze: AvatarGaze
  side: "left" | "right"
  /** The body motion on screen: the current gesture, or else the base posture. */
  motion: string
  speaking: boolean
  /** Nothing is going on, so small idle movements are welcome. */
  resting: boolean
  followPointer: boolean
}

/**
 * Where she looks, plus the small movements that carry no meaning: a head that follows the gaze,
 * nods in time with speech, and shifts of weight at rest. Anything expressive stays with Cues.
 * Offsets are layered on top of the clips for one vrm.update(). restore() must run right after it: the
 * mixer reads the bones back when a motion starts, and would otherwise keep the offset for good.
 */
export function animateAttention(vrm: VRM, h: number, random = Math.random) {
  const eyeTarget = new Object3D()
  eyeTarget.position.set(0, h, 1.5)
  eyeTarget.updateMatrixWorld()
  if (vrm.lookAt) vrm.lookAt.target = eyeTarget
  const rawHead = vrm.humanoid.getRawBoneNode("head")!
  // VRM 0.x models are rotated half a turn, which flips the local pitch and roll axes.
  const facing = vrm.meta.metaVersion === "0" ? -1 : 1

  function layer(name: VRMHumanBoneName) {
    const node = vrm.humanoid.getNormalizedBoneNode(name)
    return node && { node, clip: node.quaternion.clone() }
  }
  const head = layer("head")!
  const neck = layer("neck")
  const spine = layer("spine")
  const layers = [head, neck, spine].filter(bone => bone !== null)
  const euler = new Euler(0, 0, 0, "YXZ")
  const offset = new Quaternion()
  function turn(bone: typeof neck, pitch: number, yaw: number, roll: number) {
    bone?.node.quaternion.premultiply(offset.setFromEuler(euler.set(pitch * facing, yaw, roll * facing)))
  }

  const pointer = new Vector2()
  const goal = new Vector3()
  const origin = new Vector3()
  let t = 0
  let pointerSeen = -Infinity
  let headWeight = 1, talk = 0
  let yaw = 0, pitch = 0, roll = 0, lean = 0
  const idleDelay = () => 8 + random() * 12
  let nextIdle = idleDelay()
  let leanGoal = 0
  let drift = { x: 0, y: 0, until: 0 }
  let tilt = { roll: 0, until: 0 }

  function fidget() {
    nextIdle = t + idleDelay()
    const direction = random() < .5 ? -1 : 1
    const kind = Math.floor(random() * 3)
    if (kind === 0) leanGoal = leanGoal ? 0 : direction * .035
    else if (kind === 1) drift = { x: direction * (.35 + random() * .3) * h, y: (random() * .3 - .18) * h, until: t + 1.2 + random() * 1.2 }
    else tilt = { roll: direction * .08, until: t + 2 + random() * 1.5 }
  }

  return {
    eyeTarget,
    /** The pointer relative to the head, in head heights; right and up are positive. */
    setPointer(x: number, y: number) {
      if (Math.hypot(pointer.x - x, pointer.y - y) > .005) pointerSeen = t
      pointer.set(x, y)
    },
    clearPointer() { pointerSeen = -Infinity },
    restore() {
      for (const { node, clip } of layers) node.quaternion.copy(clip)
    },
    update(dt: number, { gaze, side, motion, speaking, resting, followPointer }: AttentionInput) {
      t += dt
      for (const bone of layers) bone.clip.copy(bone.node.quaternion)

      if (!resting) {
        nextIdle = Math.max(nextIdle, t + 2)
        leanGoal = 0
        drift.until = tilt.until = 0
      } else if (t >= nextIdle) fidget()

      const watching = followPointer && gaze === "owner" && t - pointerSeen < POINTER_INTEREST
      if (watching) goal.set(pointer.x * h, pointer.y * h, .55 * h)
      else if (gaze === "away") goal.set(.48 * h, -.12 * h, 1.1)
      else if (gaze === "chat") goal.set((side === "left" ? .45 : -.45) * h, -.04 * h, 1.2)
      else if (gaze === "down") goal.set(0, -.45 * h, 1)
      else if (t < drift.until) goal.set(drift.x, drift.y, 1)
      else goal.set(0, 0, 1.5)
      if (watching && SOFT_EYES.includes(motion)) {
        goal.x *= .35
        goal.y *= .35
      }

      // The head trails the eyes, and settles back more slowly than it turns.
      const toYaw = MathUtils.clamp(Math.atan2(goal.x, goal.z) * HEAD_SHARE, -MAX_YAW, MAX_YAW)
      const toPitch = MathUtils.clamp(-Math.atan2(goal.y, Math.hypot(goal.x, goal.z)) * HEAD_SHARE, -MAX_PITCH, MAX_PITCH)
      const rate = watching ? 4 : 2.5
      yaw = MathUtils.damp(yaw, toYaw, rate, dt)
      pitch = MathUtils.damp(pitch, toPitch, rate, dt)
      roll = MathUtils.damp(roll, t < tilt.until ? tilt.roll : 0, 3, dt)
      lean = MathUtils.damp(lean, leanGoal, 1.5, dt)
      talk = MathUtils.damp(talk, speaking ? 1 : 0, 4, dt)
      headWeight = MathUtils.damp(headWeight, HEAD_FREE.includes(motion) ? 1 : 0, 8, dt)

      // Two unrelated frequencies keep the speech nods from looking mechanical.
      const nod = talk * (.028 * Math.sin(t * 5.3) + .018 * Math.sin(t * 3.1))
      const sway = talk * .025 * Math.sin(t * 1.7)
      const neckShare = neck ? .4 : 0
      for (const [bone, share] of [[neck, neckShare], [head, 1 - neckShare]] as const) {
        const weight = share * headWeight
        turn(bone, (pitch + nod) * weight, yaw * weight, (roll + sway) * weight)
      }
      // The neck undoes most of the lean, so her face stays level.
      turn(spine, 0, 0, lean)
      turn(neck, 0, 0, -lean * .7)

      rawHead.getWorldPosition(origin)
      goal.y += origin.y
      eyeTarget.position.lerp(goal, 1 - Math.exp(-dt * 9))
      eyeTarget.updateMatrixWorld()
    },
  }
}
