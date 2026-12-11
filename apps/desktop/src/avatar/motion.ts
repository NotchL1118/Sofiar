import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationAction, type AnimationClip, type Object3D } from "three"

export const POSTURES = ["idle", "think", "drowsy", "peek"]
export const SELECTABLE_POSTURES = POSTURES.filter(name => name !== "think")
export const GESTURES = ["wave", "sigh", "flinch", "nod", "shake_head", "tilt_head", "headpat_enjoy", "shy_fidget", "cheer", "think"]
/** As a gesture, the looping think clip only plays its opening seconds. */
const THINK_SECONDS = 4
const FADE_SECONDS = .3
/** Only a fade brings the hands up to the chin, so think needs time for the whole reach. */
const THINK_FADE_SECONDS = .6

/** Retargeted VRMA clips share one mixer. Interrupted fades start at the current weights. */
export function animateBody(scene: Object3D, clips: Map<string, AnimationClip>) {
  const mixer = new AnimationMixer(scene)
  const postures = new Map<string, AnimationAction>()
  const gestures = new Map<string, AnimationAction>()
  for (const [name, clip] of clips) {
    if (POSTURES.includes(name)) postures.set(name, mixer.clipAction(clip).setLoop(LoopRepeat, Infinity))
    if (GESTURES.includes(name)) {
      // The mixer keeps one action per clip, so a name that is also a posture needs its own copy.
      const own = postures.has(name) ? clip.clone() : clip
      if (own !== clip) own.duration = Math.min(clip.duration, THINK_SECONDS)
      const action = mixer.clipAction(own).setLoop(LoopOnce, 1)
      action.clampWhenFinished = true
      gestures.set(name, action)
    }
  }
  const actions = [...postures.values(), ...gestures.values()]
  let base = "idle"
  let gestureName = ""
  let target: AnimationAction | undefined
  let gesture: AnimationAction | undefined
  const weights = new Map<AnimationAction, number>()
  let fadeTime = 0
  let fadeSeconds = FADE_SECONDS

  function transition(next: AnimationAction, restart: boolean) {
    const wasPlaying = next.isScheduled()
    const previousWeight = wasPlaying ? next.getEffectiveWeight() : 0
    if (restart || !wasPlaying) next.reset()
    next.setEffectiveWeight(target ? previousWeight : 1).play()
    weights.clear()
    for (const action of actions) {
      if (action.isScheduled()) weights.set(action, action.getEffectiveWeight())
    }
    // A new gesture answers at once; settling into or out of the thinking pose may take its time.
    const thinking = [next, target].some(action => action?.getClip().name === "think")
    fadeSeconds = thinking && (next !== gesture || gestureName === "think") ? THINK_FADE_SECONDS : FADE_SECONDS
    target = next
    fadeTime = 0
  }

  function playBase() {
    const next = postures.get(base)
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
    /** The motion on screen: the current gesture, or else the base posture. */
    get current() { return gesture ? gestureName : base },
    setPosture(name: string) {
      if (!postures.has(name)) return
      base = name
      if (!gesture) playBase()
    },
    playGesture(name: string) {
      const action = gestures.get(name)
      if (action) {
        gesture = action
        gestureName = name
        transition(action, true)
      }
    },
    update(dt: number) {
      if (weights.size) {
        fadeTime += dt
        const elapsed = Math.min(1, fadeTime / fadeSeconds)
        const t = elapsed * elapsed * (3 - 2 * elapsed)
        for (const [action, from] of weights) {
          action.setEffectiveWeight(from + ((action === target ? 1 : 0) - from) * t)
          if (elapsed === 1 && action !== target) action.stop()
        }
        if (elapsed === 1) weights.clear()
      }
      mixer.update(dt)
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(scene)
    },
  }
}
