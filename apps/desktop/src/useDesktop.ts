import { useCallback, useEffect, useEffectEvent, useReducer, useRef, useState } from "react"
import {
  chatReducer, initialChatState, parseServerFrame,
  type AvatarCapabilities, type AvatarCue, type AvatarPresence, type AvatarTouch, type ChatImage, type ChatItem,
} from "./protocol"

export type Connection = "idle" | "connecting" | "offline" | "online"
type OverlayBubble = Pick<ChatItem, "id" | "role" | "text" | "images" | "proactive">

function wirePresence({ mode, posture, emotion, blush, dnd }: AvatarPresence): AvatarPresence {
  return { mode, posture, emotion, blush, dnd }
}

export function useDesktop(url: string, capabilities: AvatarCapabilities | null, presence: AvatarPresence | null, onCue: (cue: AvatarCue) => void) {
  const [chat, dispatch] = useReducer(chatReducer, initialChatState)
  const [connection, setConnection] = useState<Connection>("idle")
  const [attempt, retry] = useReducer((n: number) => n + 1, 0)
  const socket = useRef<WebSocket | null>(null)
  const pageInFlight = useRef(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyUpdate, setHistoryUpdate] = useState({ reset: true })
  const [lastCue, setLastCue] = useState<{ cue: AvatarCue; key: number } | null>(null)
  const [overlayBubbles, setOverlayBubbles] = useState<OverlayBubble[]>([])
  const [articulating, setArticulating] = useState(false)
  const currentPresence = useEffectEvent(() => presence && wirePresence(presence))
  const receiveCue = useEffectEvent(onCue)
  const receiveBubble = useEffectEvent((bubble: OverlayBubble) => {
    if (presence?.mode === "overlay" && !presence.dnd) setOverlayBubbles(previous => [...previous, bubble])
  })
  function dismissBubble(id: string) {
    setOverlayBubbles(previous => previous.filter(bubble => bubble.id !== id))
  }
  useEffect(() => {
    if (presence?.dnd || presence?.mode === "stage") setOverlayBubbles([])
  }, [presence?.dnd, presence?.mode])

  useEffect(() => {
    dispatch({ type: "reset" })
  }, [url])

  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let mouthTimer: ReturnType<typeof setTimeout>
    let delay = 1000
    const finishPage = () => {
      pageInFlight.current = false
      setLoadingHistory(false)
    }
    function connect() {
      let ws: WebSocket
      try {
        ws = new WebSocket(url)
      } catch {
        setConnection("offline")
        dispatch({ type: "localError", message: "桌面服务的连接地址无效。" })
        return
      }
      socket.current = ws
      ws.onopen = () => {
        if (disposed) return
        delay = 1000
        ws.send(JSON.stringify({ type: "hello", capabilities, presence: currentPresence() }))
        setConnection("online")
      }
      ws.onmessage = ({ data }) => {
        if (disposed) return
        const frame = parseServerFrame(data)
        if (!frame) return
        switch (frame.type) {
          case "cue":
            receiveCue(frame.cue)
            setLastCue(previous => ({ cue: frame.cue, key: (previous?.key ?? 0) + 1 }))
            break
          case "reply_end":
            receiveBubble({ id: crypto.randomUUID(), role: "her", text: frame.text, proactive: frame.proactive || undefined })
            setArticulating(true)
            clearTimeout(mouthTimer)
            mouthTimer = setTimeout(() => setArticulating(false), Math.min(4500, 300 + frame.text.length * 85))
            break
          case "user_message": {
            const { id, role, text, images } = frame.item
            if (text || images?.length) receiveBubble({ id, role, text, images: images?.length ? images : undefined })
            break
          }
          case "history":
            finishPage()
            setHistoryUpdate({ reset: frame.reset })
            break
          case "error":
            finishPage()
            break
        }
        dispatch(frame)
      }
      ws.onclose = () => {
        if (disposed) return
        socket.current = null
        finishPage()
        dispatch({ type: "disconnect" })
        setConnection("offline")
        timer = setTimeout(connect, delay)
        delay = Math.min(delay * 2, 8000)
      }
    }
    finishPage()
    dispatch({ type: "disconnect" })
    setLastCue(null)
    setOverlayBubbles([])
    setArticulating(false)
    if (!capabilities) {
      setConnection("idle")
      return
    }
    setConnection("connecting")
    connect()
    return () => {
      disposed = true
      clearTimeout(timer)
      clearTimeout(mouthTimer)
      const leaving = currentPresence()
      if (leaving?.mode === "hidden" && socket.current?.readyState === WebSocket.OPEN) {
        socket.current.send(JSON.stringify({ type: "presence", ...leaving }))
      }
      socket.current?.close()
      socket.current = null
    }
  }, [url, capabilities, attempt])

  useEffect(() => {
    if (!chat.silenced) return
    const timer = setTimeout(() => dispatch({ type: "clear_notice" }), 5000)
    return () => clearTimeout(timer)
  }, [chat.silenced, chat.noticeRevision])

  const transmit = useCallback((frame: object) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(frame))
    return true
  }, [])
  const sendPresence = useCallback((next: AvatarPresence) => transmit({ type: "presence", ...wirePresence(next) }), [transmit])
  const sendTouch = useCallback((touch: AvatarTouch) => transmit({ type: "touch", ...touch }), [transmit])
  useEffect(() => {
    const next = currentPresence()
    if (next && capabilities) sendPresence(next)
  }, [presence?.mode, presence?.emotion, presence?.posture, presence?.blush, presence?.dnd, capabilities, sendPresence])
  function say(text: string, images: ChatImage[]) {
    const clientId = crypto.randomUUID()
    if (!transmit({ type: "say", text, images, clientId })) return false
    setOverlayBubbles(previous => previous.filter(bubble => !bubble.proactive))
    dispatch({ type: "optimistic", clientId, text, images, at: Date.now() })
    return true
  }
  function stop() {
    transmit({ type: "stop" })
  }
  function newSession() {
    transmit({ type: "new_session" })
  }
  function loadOlder() {
    if (!chat.hasMore || pageInFlight.current) return
    const oldest = chat.items.find(item => item.seq > 0)
    if (!oldest || !transmit({ type: "history", beforeSeq: oldest.seq })) return
    pageInFlight.current = true
    setLoadingHistory(true)
  }
  const reportError = useCallback((message: string) => dispatch({ type: "localError", message }), [])

  const speaking = articulating || chat.runState === "speaking"
  return { chat, connection, lastCue, overlayBubbles, dismissBubble, speaking, historyUpdate, loadingHistory, say, stop, newSession, sendPresence, sendTouch, loadOlder, retry, reportError }
}
