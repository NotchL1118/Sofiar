import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { avatar } from "./avatar/placeholder"
import { chatReducer, initialChatState, parseServerFrame, type ChatImage } from "./protocol"

export type Connection = "idle" | "connecting" | "offline" | "online"

export function useDesktop(url: string, enabled: boolean) {
  const [chat, dispatch] = useReducer(chatReducer, initialChatState)
  const [connection, setConnection] = useState<Connection>("idle")
  const [attempt, retry] = useReducer((n: number) => n + 1, 0)
  const socket = useRef<WebSocket | null>(null)
  const pageInFlight = useRef(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyUpdate, setHistoryUpdate] = useState({ reset: true })
  const [expression, setExpression] = useState("neutral")
  const [motion, setMotion] = useState<{ name: string; key: number }>()

  useEffect(() => {
    dispatch({ type: "reset" })
    setExpression("neutral")
    setMotion(undefined)
  }, [url])

  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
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
        ws.send(JSON.stringify({ type: "hello", expressions: avatar.expressions, motions: avatar.motions }))
        setConnection("online")
      }
      ws.onmessage = ({ data }) => {
        if (disposed) return
        const frame = parseServerFrame(data)
        if (!frame) return
        switch (frame.type) {
          case "expression":
            setExpression(frame.name)
            break
          case "motion":
            setMotion(previous => ({ name: frame.name, key: (previous?.key ?? 0) + 1 }))
            break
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
    if (!enabled) {
      setConnection("idle")
      return
    }
    setConnection("connecting")
    connect()
    return () => {
      disposed = true
      clearTimeout(timer)
      socket.current?.close()
      socket.current = null
    }
  }, [url, enabled, attempt])

  useEffect(() => {
    if (!chat.silenced) return
    const timer = setTimeout(() => dispatch({ type: "clear_notice" }), 5000)
    return () => clearTimeout(timer)
  }, [chat.silenced, chat.noticeRevision])

  function transmit(frame: object) {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(frame))
    return true
  }
  function say(text: string, images: ChatImage[]) {
    const clientId = crypto.randomUUID()
    if (!transmit({ type: "say", text, images, clientId })) return false
    dispatch({ type: "optimistic", clientId, text, images, at: Date.now() })
    return true
  }
  function stop() {
    transmit({ type: "stop" })
  }
  function loadOlder() {
    if (!chat.hasMore || pageInFlight.current) return
    const oldest = chat.items.find(item => item.seq > 0)
    if (!oldest || !transmit({ type: "history", beforeSeq: oldest.seq })) return
    pageInFlight.current = true
    setLoadingHistory(true)
  }
  const reportError = useCallback((message: string) => dispatch({ type: "localError", message }), [])

  return { chat, connection, expression, motion, historyUpdate, loadingHistory, say, stop, loadOlder, retry, reportError }
}
