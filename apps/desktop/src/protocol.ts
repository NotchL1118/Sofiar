import { AVATAR_DISTANCES, AVATAR_GAZES, isOneOf, type AvatarCue, type TouchKind, type TouchZone } from "../../../packages/ext-desktop/src/cue"
export type { AvatarCapabilities, AvatarCue, AvatarDistance, AvatarGaze, AvatarPresence, PresenceMode, TouchKind, TouchZone } from "../../../packages/ext-desktop/src/cue"

export interface AvatarTouch {
  zone: TouchZone
  kind: TouchKind
  count: number
}

export interface ChatImage {
  data: string
  mimeType: string
}

export interface ChatItem {
  seq: number
  id: string
  role: "me" | "her" | "session"
  text: string
  images?: ChatImage[]
  proactive?: true
  at: number
}

export type RunState = "idle" | "thinking" | "speaking"

export type ServerFrame =
  | { type: "history"; items: ChatItem[]; hasMore: boolean; reset: boolean }
  | { type: "user_message"; item: ChatItem; clientId?: string }
  | { type: "session"; at: number }
  | { type: "run_state"; status: RunState; silenced?: boolean }
  | { type: "reply_end"; text: string; at: number; proactive?: boolean }
  | { type: "cue"; cue: AvatarCue }
  | { type: "error"; message: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isCue(value: unknown): value is AvatarCue {
  if (!isRecord(value)) return false
  const fields = Object.entries(value)
  return fields.length > 0 && fields.every(([key, field]) => {
    switch (key) {
      case "emotion":
      case "gesture":
      case "posture": return typeof field === "string" && field.length > 0 && field.length <= 64
      case "blush": return typeof field === "boolean"
      case "gaze": return isOneOf(AVATAR_GAZES, field)
      case "distance": return isOneOf(AVATAR_DISTANCES, field)
      default: return false
    }
  })
}

function isImage(value: unknown): value is ChatImage {
  return isRecord(value) && typeof value.data === "string" && typeof value.mimeType === "string"
    && /^image\/[a-z\d.+-]+$/i.test(value.mimeType)
}

// The protocol uses epoch milliseconds. Intl and toISOString need a representable JS Date.
function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 8_640_000_000_000_000
}

function isItem(value: unknown): value is ChatItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.text === "string"
    && (value.role === "me" || value.role === "her" || value.role === "session") && isTimestamp(value.at)
    && typeof value.seq === "number" && Number.isSafeInteger(value.seq) && value.seq >= 0
    && (value.proactive === undefined || value.proactive === true)
    && (value.images === undefined || (Array.isArray(value.images) && value.images.every(isImage)))
}

/** Decode only protocol fields used by the renderer, including legacy untimestamped replies. */
export function parseServerFrame(raw: unknown): ServerFrame | null {
  let frame = raw
  if (typeof raw === "string") {
    try { frame = JSON.parse(raw) } catch { return null }
  }
  if (!isRecord(frame)) return null
  const { type, text, status } = frame
  switch (type) {
    case "history":
      return Array.isArray(frame.items) && frame.items.every(isItem)
        && typeof frame.hasMore === "boolean" && typeof frame.reset === "boolean"
        ? { type, items: frame.items, hasMore: frame.hasMore, reset: frame.reset } : null
    case "user_message":
      return isItem(frame.item) && frame.item.role === "me"
        ? { type, item: frame.item, clientId: typeof frame.clientId === "string" ? frame.clientId : undefined } : null
    case "session":
      return isTimestamp(frame.at) ? { type, at: frame.at } : null
    case "run_state":
      return status === "idle" || status === "thinking" || status === "speaking"
        ? { type, status, silenced: frame.silenced === true } : null
    case "reply_end":
      return typeof text === "string" ? {
        type, text, at: isTimestamp(frame.at) ? frame.at : Date.now(),
        proactive: frame.proactive === true,
      } : null
    case "cue":
      return isCue(frame.cue) ? { type, cue: frame.cue } : null
    case "error":
      return typeof frame.message === "string" ? { type, message: frame.message } : null
    default:
      return null
  }
}

interface DisplayItem extends ChatItem {
  optimisticId?: string
}

export interface ChatState {
  items: DisplayItem[]
  hasMore: boolean
  runState: RunState
  silenced: boolean
  error: string | null
  noticeRevision: number
  liveCount: number
}

export const initialChatState: ChatState = {
  items: [], hasMore: false, runState: "idle", silenced: false, error: null,
  noticeRevision: 0, liveCount: 0,
}

type ChatAction =
  | ServerFrame
  | { type: "optimistic"; clientId: string; text: string; images?: ChatImage[]; at: number }
  | { type: "disconnect" | "clear_notice" | "reset" }
  | { type: "localError"; message: string }

const pendingId = (clientId: string) => `pending:${clientId}`

function mergeHistory(page: ChatItem[], current: DisplayItem[]): DisplayItem[] {
  const ids = new Set<string>()
  const unique = [...page, ...current].filter(item => {
    if (ids.has(item.id)) return false
    ids.add(item.id)
    return true
  })
  // Stable sorting keeps bubbles from one Timeline entry in their server-provided order.
  return unique.sort((a, b) => (a.seq || Number.MAX_VALUE) - (b.seq || Number.MAX_VALUE))
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "reset":
      return initialChatState
    case "history":
      // A fresh snapshot has the durable IDs for live replies, which have no seq on the wire.
      return { ...state, items: mergeHistory(action.items, action.reset ? [] : state.items), hasMore: action.hasMore }
    case "optimistic": {
      if (action.text.trim() === "/new" && !action.images?.length) return state
      const item: ChatItem = {
        seq: 0, id: pendingId(action.clientId), role: "me", text: action.text, at: action.at, images: action.images,
      }
      return { ...state, items: [...state.items, item], silenced: false, error: null }
    }
    case "user_message": {
      const id = action.item.id
      const pending = action.clientId === undefined ? undefined : pendingId(action.clientId)
      if (state.items.some(item => item.id === id)) {
        return pending ? { ...state, items: state.items.filter(item => item.id !== pending) } : state
      }
      const items = state.items.some(item => item.id === pending)
        ? state.items.map(item => item.id === pending ? { ...action.item, optimisticId: item.id } : item)
        : [...state.items, action.item]
      return { ...state, items, silenced: false }
    }
    case "run_state": {
      const silenced = action.status === "idle" && action.silenced === true
      return {
        ...state, runState: action.status, silenced,
        noticeRevision: silenced ? state.noticeRevision + 1 : state.noticeRevision,
      }
    }
    case "session":
    case "reply_end": {
      const liveCount = state.liveCount + 1
      const base = { seq: 0, id: `live:${liveCount}`, at: action.at }
      const item: ChatItem = action.type === "session"
        ? { ...base, role: "session", text: "新会话" }
        : { ...base, role: "her", text: action.text, ...(action.proactive ? { proactive: true } : {}) }
      return { ...state, liveCount, items: [...state.items, item], silenced: false }
    }
    case "disconnect":
      return { ...state, runState: "idle", silenced: false }
    case "error":
    case "localError":
      return { ...state, silenced: false, error: action.message, noticeRevision: state.noticeRevision + 1 }
    case "clear_notice":
      return { ...state, silenced: false, error: null }
    case "cue":
      return state
  }
}
