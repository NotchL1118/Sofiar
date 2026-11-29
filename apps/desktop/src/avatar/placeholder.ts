import portraitUrl from "./sofia.png"
import type { SofiaAvatar } from "./types"

const expressionLabels = {
  neutral: "平静",
  smile: "开心",
  shy: "害羞",
  sad: "低落",
  angry: "生气",
  surprised: "惊讶",
}
const motionLabels = { wave: "挥手", nod: "点头", shake: "摇头", jump: "轻跃" }

let host: HTMLElement | undefined
let caption: HTMLElement | undefined
let expression: keyof typeof expressionLabels = "neutral"
let speaking = false
let motionTimer: ReturnType<typeof setTimeout> | undefined

function resetMotion() {
  clearTimeout(motionTimer)
  motionTimer = undefined
  if (host) delete host.dataset.motion
  if (caption) caption.textContent = expressionLabels[expression]
}

export const avatar: SofiaAvatar = {
  expressions: Object.keys(expressionLabels),
  motions: Object.keys(motionLabels),

  mount(container) {
    this.unmount?.()
    host = container
    host.dataset.expression = expression
    host.classList.toggle("is-speaking", speaking)

    const frame = document.createElement("div")
    frame.className = "portrait-frame"
    const portrait = document.createElement("img")
    portrait.src = portraitUrl
    portrait.alt = "Sofia 的手绘肖像：深靛蓝短发，戴金色星形发夹，穿燕麦色针织衫。"
    portrait.draggable = false
    frame.append(portrait)
    const mood = document.createElement("div")
    mood.className = "stage-mood"
    mood.setAttribute("role", "status")
    mood.setAttribute("aria-label", "当前心情")
    caption = document.createElement("span")
    caption.className = "mood-capsule"
    caption.textContent = expressionLabels[expression]
    mood.append(caption)
    host.replaceChildren(frame, mood)
  },

  unmount() {
    resetMotion()
    if (host) {
      host.replaceChildren()
      host.classList.remove("is-speaking")
      delete host.dataset.expression
    }
    host = undefined
    caption = undefined
  },

  setExpression(name) {
    if (!Object.hasOwn(expressionLabels, name)) return
    expression = name as keyof typeof expressionLabels
    if (host) host.dataset.expression = expression
    if (caption && !motionTimer) caption.textContent = expressionLabels[expression]
  },

  playMotion(name) {
    if (!host || !Object.hasOwn(motionLabels, name)) return
    resetMotion()
    // Commit the neutral pose before replaying consecutive identical motions.
    host.getBoundingClientRect()
    host.dataset.motion = name
    if (caption) caption.textContent = motionLabels[name as keyof typeof motionLabels]
    motionTimer = setTimeout(resetMotion, 950)
  },

  setSpeaking(on) {
    speaking = on
    host?.classList.toggle("is-speaking", on)
  },
}

if (typeof window !== "undefined") window.SofiaAvatar = avatar
