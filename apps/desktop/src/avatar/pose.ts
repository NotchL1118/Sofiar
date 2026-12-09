import { MathUtils, Object3D, Vector2, Vector3 } from "three"
import type { VRM } from "@pixiv/three-vrm"
import type { AvatarCue } from "../protocol"

export const EMOTIONS = ["neutral", "happy", "angry", "sad", "relaxed", "surprised", "shy", "sleepy", "smug"]
const vowels = ["aa", "ih", "ou", "ee", "oh"]
export type FacePose = Required<Pick<AvatarCue, "emotion" | "blush" | "gaze">>

export function animateFace(vrm: VRM, h: number, random = Math.random) {
  const manager = vrm.expressionManager
  const emotions = EMOTIONS.filter(name => manager?.getExpression(name))
  for (const name of Object.keys(manager?.customExpressionMap ?? {})) {
    if (name !== "blush" && !emotions.includes(name) && !/^(?:blink|look(?:up|down|left|right)|aa$|ih$|ou$|ee$|oh$)/i.test(name)) emotions.push(name)
  }
  const mouth = vowels.filter(name => manager?.getExpression(name))
  const hasBlush = Boolean(manager?.getExpression("blush"))
  const hasBlink = Boolean(manager?.getExpression("blink"))
  const eyeTarget = new Object3D()
  const head = vrm.humanoid.getRawBoneNode("head")!
  eyeTarget.position.set(0, h, 1.5)
  eyeTarget.updateMatrixWorld()
  if (vrm.lookAt) vrm.lookAt.target = eyeTarget
  const goal = new Vector3()
  const pointer = new Vector2()
  let pose: FacePose = { emotion: "neutral", blush: false, gaze: "owner" }
  let reflex: { emotion?: string; blush?: boolean; intensity: number; until: number } | undefined
  let t = 0
  const blinkDelay = () => 2.8 + random() * 2.7
  let nextBlink = blinkDelay()
  let speechTime = 0

  function dampExpression(name: string, to: number, dt: number, rate = 12) {
    manager!.setValue(name, MathUtils.damp(manager!.getValue(name)!, to, rate, dt))
  }
  return {
    emotions,
    eyeTarget,
    setPointer(x: number, y: number) {
      pointer.set(MathUtils.clamp(x, -1, 1), MathUtils.clamp(y, -1, 1))
    },
    apply(next: FacePose, overrideReflex: boolean) {
      pose = next
      if (overrideReflex) reflex = undefined
    },
    react(cue: AvatarCue, soft: boolean) {
      const available = cue.emotion && emotions.includes(cue.emotion)
      reflex = { emotion: available ? cue.emotion : pose.emotion, blush: cue.blush, intensity: soft ? .55 : 1, until: t + 1.5 }
    },
    update(dt: number, speaking: boolean, side: "left" | "right") {
      t += dt
      if (reflex && t >= reflex.until) reflex = undefined
      const { emotion, blush, gaze } = pose
      const expression = reflex?.emotion ?? emotion
      for (const name of emotions) dampExpression(name, name === expression ? reflex?.intensity ?? 1 : 0, dt)
      if (hasBlush) dampExpression("blush", (reflex?.blush ?? blush) ? 1 : 0, dt)
      if (hasBlink) {
        const blink = (t - nextBlink) / .14
        const amount = ["happy", "sleepy", "shy"].includes(expression) ? .42 : 1
        manager!.setValue("blink", blink > 0 && blink < 1 ? Math.sin(blink * Math.PI) * amount : 0)
        if (blink >= 1) nextBlink = t + blinkDelay()
      }
      speechTime = speaking ? speechTime + dt : 0
      const syllable = speechTime * 6
      for (const [index, name] of mouth.entries()) {
        const active = speaking && Math.floor(syllable) % mouth.length === index
        dampExpression(name, active ? .15 + .68 * Math.sin((syllable % 1) * Math.PI) : 0, dt, 24)
      }
      const y = head.getWorldPosition(goal).y
      if (gaze === "owner") goal.set(pointer.x * .28 * h, y + pointer.y * .16 * h, 1.5)
      else if (gaze === "away") goal.set(.48 * h, y - .12 * h, 1.1)
      else if (gaze === "chat") goal.set((side === "left" ? .45 : -.45) * h, y - .04 * h, 1.2)
      else goal.set(0, y - .45 * h, 1)
      eyeTarget.position.lerp(goal, 1 - Math.exp(-dt * 9))
      eyeTarget.updateMatrixWorld()
    },
  }
}

export function springWind(vrm: VRM) {
  const joints = Array.from(vrm.springBoneManager?.joints ?? [], joint => ({
    settings: joint.settings, direction: joint.settings.gravityDir.clone(), power: joint.settings.gravityPower,
  }))
  const wind = new Vector2()
  const gravity = new Vector3()
  let moving = false
  return {
    push(vx: number, vy: number) {
      wind.set(MathUtils.clamp(-vx / 1200, -1, 1), MathUtils.clamp(vy / 1200, -1, 1))
      moving = true
    },
    update(dt: number) {
      if (!moving) return
      wind.multiplyScalar(Math.exp(-dt / .13))
      moving = wind.lengthSq() > .00001
      for (const { settings, direction, power } of joints) {
        if (!moving) {
          settings.gravityDir.copy(direction)
          settings.gravityPower = power
          continue
        }
        gravity.copy(direction).multiplyScalar(power)
        gravity.x += wind.x
        gravity.y += wind.y
        settings.gravityPower = gravity.length()
        settings.gravityDir.copy(gravity.normalize())
      }
    },
  }
}
