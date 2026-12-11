import { MathUtils, Vector2, Vector3 } from "three"
import type { VRM } from "@pixiv/three-vrm"
import type { AvatarCue } from "../protocol"

export const EMOTIONS = ["neutral", "happy", "angry", "sad", "relaxed", "surprised", "shy", "sleepy", "smug"]
/** Opens `smug` with a wink on models that provide it. Never offered as an emotion of its own. */
const SMUG_WINK = "smugWink"
const WINK_SECONDS = 1.5
const vowels = ["aa", "ih", "ou", "ee", "oh"]
export type FacePose = Required<Pick<AvatarCue, "emotion" | "blush">>

export function animateFace(vrm: VRM, random = Math.random) {
  const manager = vrm.expressionManager
  const emotions = EMOTIONS.filter(name => manager?.getExpression(name))
  for (const name of Object.keys(manager?.customExpressionMap ?? {})) {
    if (name !== "blush" && name !== SMUG_WINK && !emotions.includes(name) && !/^(?:blink|look(?:up|down|left|right)|aa$|ih$|ou$|ee$|oh$)/i.test(name)) emotions.push(name)
  }
  const mouth = vowels.filter(name => manager?.getExpression(name))
  const hasBlush = Boolean(manager?.getExpression("blush"))
  const hasWink = Boolean(manager?.getExpression(SMUG_WINK))
  const hasBlink = Boolean(manager?.getExpression("blink"))
  let pose: FacePose = { emotion: "neutral", blush: false }
  let reflex: { emotion?: string; blush?: boolean; intensity: number; until: number } | undefined
  // `pose` is the caller's live object, so remember which emotion was last applied.
  let appliedEmotion = pose.emotion
  let winkUntil = 0
  let t = 0
  const blinkDelay = () => 2.8 + random() * 2.7
  let nextBlink = blinkDelay()
  let speechTime = 0

  function dampExpression(name: string, to: number, dt: number, rate = 12) {
    manager!.setValue(name, MathUtils.damp(manager!.getValue(name)!, to, rate, dt))
  }
  return {
    emotions,
    apply(next: FacePose, overrideReflex: boolean) {
      pose = next
      if (next.emotion !== appliedEmotion) {
        appliedEmotion = next.emotion
        winkUntil = hasWink && next.emotion === "smug" ? t + WINK_SECONDS : 0
      }
      if (overrideReflex) reflex = undefined
    },
    react(cue: AvatarCue, soft: boolean) {
      const available = cue.emotion && emotions.includes(cue.emotion)
      reflex = { emotion: available ? cue.emotion : pose.emotion, blush: cue.blush, intensity: soft ? .55 : 1, until: t + 1.5 }
    },
    update(dt: number, speaking: boolean) {
      t += dt
      if (reflex && t >= reflex.until) reflex = undefined
      const { emotion, blush } = pose
      const expression = reflex?.emotion ?? emotion
      const winking = expression === "smug" && t < winkUntil
      const shown = winking ? SMUG_WINK : expression
      for (const name of emotions) dampExpression(name, name === shown ? reflex?.intensity ?? 1 : 0, dt)
      if (hasWink) dampExpression(SMUG_WINK, winking ? 1 : 0, dt)
      if (hasBlush) dampExpression("blush", (reflex?.blush ?? blush) ? 1 : 0, dt)
      if (hasBlink) {
        // Blinking adds to the lids of the expression: closing an eye twice pushes it through the cheek.
        if (winking) nextBlink = Math.max(nextBlink, winkUntil + .6)
        const blink = (t - nextBlink) / .14
        const amount = expression === "smug" ? .72 : ["happy", "sleepy", "shy"].includes(expression) ? .42 : 1
        manager!.setValue("blink", blink > 0 && blink < 1 ? Math.sin(blink * Math.PI) * amount : 0)
        if (blink >= 1) nextBlink = t + blinkDelay()
      }
      speechTime = speaking ? speechTime + dt : 0
      const syllable = speechTime * 6
      for (const [index, name] of mouth.entries()) {
        const active = speaking && Math.floor(syllable) % mouth.length === index
        dampExpression(name, active ? .15 + .68 * Math.sin((syllable % 1) * Math.PI) : 0, dt, 24)
      }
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
