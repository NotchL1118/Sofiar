import portraitUrl from "./sofia.png"
import type { SofiaAvatar } from "./types"

const expressionLabels = {
  neutral: "平静", smile: "开心", shy: "害羞", sad: "低落", angry: "生气", surprised: "惊讶",
}
const motionLabels = { wave: "挥手", nod: "点头", shake: "摇头", jump: "轻跃" }

let host: HTMLElement | undefined
let expression: keyof typeof expressionLabels = "neutral"
let speaking = false
let motionTimer: ReturnType<typeof setTimeout> | undefined

function describePose() {
  if (!host) return
  const motion = host.dataset.motion
  const pose = motion ? `${expressionLabels[expression]}，正在${motionLabels[motion as keyof typeof motionLabels]}` : expressionLabels[expression]
  host.querySelector("img")!.alt = `Sofia 的手绘肖像：深靛蓝短发，戴金色星形发夹，穿燕麦色针织衫。神情${pose}。`
}

function resetMotion() {
  clearTimeout(motionTimer)
  motionTimer = undefined
  if (host) delete host.dataset.motion
  describePose()
}

export const avatar: SofiaAvatar = {
  expressions: Object.keys(expressionLabels),
  motions: Object.keys(motionLabels),

  mount(container) {
    this.unmount?.()
    host = container
    host.dataset.expression = expression
    host.classList.toggle("is-speaking", speaking)

    const portrait = document.createElement("img")
    portrait.className = "portrait"
    portrait.src = portraitUrl
    portrait.draggable = false
    host.replaceChildren(portrait)
    describePose()
  },

  unmount() {
    resetMotion()
    if (host) {
      host.replaceChildren()
      host.classList.remove("is-speaking")
      delete host.dataset.expression
    }
    host = undefined
  },

  setExpression(name) {
    if (!Object.hasOwn(expressionLabels, name)) return
    expression = name as keyof typeof expressionLabels
    if (host) host.dataset.expression = expression
    describePose()
  },

  playMotion(name) {
    if (!host || !Object.hasOwn(motionLabels, name)) return
    resetMotion()
    // Commit the neutral pose before replaying consecutive identical motions.
    host.getBoundingClientRect()
    host.dataset.motion = name
    describePose()
    motionTimer = setTimeout(resetMotion, 950)
  },

  setSpeaking(on) {
    speaking = on
    host?.classList.toggle("is-speaking", on)
  },
}

if (typeof window !== "undefined") window.SofiaAvatar = avatar
