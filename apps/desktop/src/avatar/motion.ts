import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationAction, type AnimationClip, type Object3D } from "three"

export const POSTURES = ["idle", "think", "crossed_arms", "drowsy", "peek"]
export const GESTURES = ["wave", "stretch", "sigh", "flinch", "nod", "shake_head", "tilt_head", "headpat_enjoy", "shy_fidget", "cheer"]

/** Retargeted VRMA clips share one mixer. Interrupted fades start at the current weights. */
export function animateBody(scene: Object3D, clips: Map<string, AnimationClip>) {
  const mixer = new AnimationMixer(scene)
  const actions = new Map<string, AnimationAction>()
  for (const [name, clip] of clips) {
    const action = mixer.clipAction(clip)
    const gesture = GESTURES.includes(name)
    action.setLoop(gesture ? LoopOnce : LoopRepeat, gesture ? 1 : Infinity)
    action.clampWhenFinished = gesture
    actions.set(name, action)
  }
  let base = "idle"
  let target: AnimationAction | undefined
  let gesture: AnimationAction | undefined
  const weights = new Map<AnimationAction, number>()
  let fadeTime = 0

  function transition(next: AnimationAction, restart: boolean) {
    const wasPlaying = next.isScheduled()
    const previousWeight = wasPlaying ? next.getEffectiveWeight() : 0
    if (restart || !wasPlaying) next.reset()
    next.setEffectiveWeight(target ? previousWeight : 1).play()
    weights.clear()
    for (const action of actions.values()) {
      if (action.isScheduled()) weights.set(action, action.getEffectiveWeight())
    }
    target = next
    fadeTime = 0
  }

  function playBase() {
    const next = actions.get(base)
    if (next && next !== target) transition(next, false)
  }
  playBase()
  mixer.addEventListener("finished", ({ action }) => {
    if (action === gesture) {
      gesture = undefined
      playBase()
    }
  })
  return {
    get gesturing() { return gesture !== undefined },
    setPosture(name: string) {
      if (!POSTURES.includes(name) || !actions.has(name)) return
      base = name
      if (!gesture) playBase()
    },
    playGesture(name: string) {
      const action = actions.get(name)
      if (action && GESTURES.includes(name)) {
        gesture = action
        transition(action, true)
      }
    },
    update(dt: number) {
      if (weights.size) {
        fadeTime += dt
        const t = Math.min(1, fadeTime / .3)
        for (const [action, from] of weights) {
          action.setEffectiveWeight(from + ((action === target ? 1 : 0) - from) * t)
          if (t === 1 && action !== target) action.stop()
        }
        if (t === 1) weights.clear()
      }
      mixer.update(dt)
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(scene)
    },
  }
}
