export const AVATAR_GAZES = ["owner", "away", "chat", "down"] as const
export type AvatarGaze = typeof AVATAR_GAZES[number]

export const AVATAR_DISTANCES = ["close", "normal", "far"] as const
export type AvatarDistance = typeof AVATAR_DISTANCES[number]

export const TOUCH_ZONES = ["head", "face", "torso", "hands"] as const
export type TouchZone = typeof TOUCH_ZONES[number]

export const TOUCH_KINDS = ["tap", "stroke"] as const
export type TouchKind = typeof TOUCH_KINDS[number]

export const PRESENCE_MODES = ["stage", "overlay", "hidden"] as const
export type PresenceMode = typeof PRESENCE_MODES[number]

export interface AvatarCapabilities {
  emotions: string[]
  postures: string[]
  gestures: string[]
}

export interface AvatarCue {
  emotion?: string
  blush?: boolean
  posture?: string
  gesture?: string
  gaze?: AvatarGaze
  distance?: AvatarDistance
}

export interface AvatarPresence {
  mode: PresenceMode
  posture: string
  emotion: string
  blush: boolean
  dnd: boolean
}

export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((member) => member === value)
}

/** 返回这个 token 是否被识别。 */
function applyToken(cue: AvatarCue, token: string, capabilities?: AvatarCapabilities): boolean {
  if (token === "blush" || token === "blush=true") {
    cue.blush = true
    return true
  }
  if (token === "no_blush" || token === "blush=false") {
    cue.blush = false
    return true
  }
  if (token.startsWith("gaze=")) {
    const gaze = token.slice("gaze=".length)
    if (!isOneOf(AVATAR_GAZES, gaze)) return false
    cue.gaze = gaze
    return true
  }
  if (token.startsWith("distance=")) {
    const distance = token.slice("distance=".length)
    if (!isOneOf(AVATAR_DISTANCES, distance)) return false
    cue.distance = distance
    return true
  }
  for (const kind of ["emotion", "posture", "gesture"] as const) {
    const name = token.startsWith(`${kind}=`) ? token.slice(kind.length + 1) : token
    const match = capabilities?.[`${kind}s`].find(option => option.toLowerCase() === name)
    if (match) {
      cue[kind] = match
      return true
    }
  }
  return false
}

const leadingCue = /^\s*\[act:([^\[\]]*)\]\s*/i
// 换行可以折叠一串 token，空行或代码围栏则结束这段语法。
const interruptedCue = /\n(?:[ \t]*\r?\n| {0,3}(?:`{3,}|~{3,}))/

export function stripLeadingCues(text: string, onTokens?: (tokens: string) => void): string {
  let match: RegExpExecArray | null
  while ((match = leadingCue.exec(text))) {
    if (interruptedCue.test(match[1]!)) break
    onTokens?.(match[1]!)
    text = text.slice(match[0].length)
  }
  return text
}

export function parseLeadingCue(
  paragraph: string, capabilities?: AvatarCapabilities, onUnknown?: (token: string) => void,
): { text: string; cue?: AvatarCue } {
  const cue: AvatarCue = {}
  const text = stripLeadingCues(paragraph, (tokens) => {
    for (const token of tokens.toLowerCase().split(/[,，、\s]+/)) {
      if (token && !applyToken(cue, token, capabilities)) onUnknown?.(token)
    }
  }).trim()
  return Object.keys(cue).length ? { text, cue } : { text }
}
