import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { ExtensionInfo, RunInfo, SofiaConfig, SofiaEvent } from "@sofia/core"
import type { PanelContext, PanelInfo } from "@sofia/panel"
import { api } from "./api"
import { isObject, isModelRef } from "./config/model"

export interface Status {
  run: Pick<RunInfo, "id" | "focusRoom"> | null
  extensions: Pick<ExtensionInfo, "name" | "status">[]
}
export interface EventRow { id: number; event: SofiaEvent }
const BUFFER_SIZE = 500
const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function subscribers<T>() {
  const listeners = new Set<(value: T) => void>()
  return {
    subscribe(fn: (value: T) => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    publish(value: T) {
      for (const listener of [...listeners]) {
        try { listener(value) } catch { /* 一个 Panel 的异常不能中断事件分发。 */ }
      }
    },
  }
}

export function useAdmin(httpUrl: string, wsEventsUrl: string, running: boolean) {
  const [status, setStatus] = useState<Status>()
  const [config, setConfig] = useState<SofiaConfig>()
  const [statusError, setStatusError] = useState("")
  const [configError, setConfigError] = useState("")
  const [updatedAt, setUpdatedAt] = useState<number>()
  const [panels, setPanels] = useState<PanelInfo[]>()
  const [panelsError, setPanelsError] = useState("")
  const [events, setEvents] = useState<EventRow[]>([])
  const [eventVersion, setEventVersion] = useState(0)
  const sequence = useRef(0)
  const statusRequest = useRef(0)
  const configRequest = useRef(0)
  const socket = useRef<WebSocket | null>(null)
  const restarting = useRef(false)
  const [eventListeners] = useState(subscribers<SofiaEvent>)
  const [connectionListeners] = useState(subscribers<boolean>)
  const [panelEvents] = useState<PanelContext["events"]>(() => ({ subscribe: eventListeners.subscribe }))
  const [connection] = useState<PanelContext["connection"]>(() => ({
    get connected() { return socket.current?.readyState === WebSocket.OPEN },
    subscribe: connectionListeners.subscribe,
  }))
  const connected = useSyncExternalStore(connection.subscribe, () => connection.connected)

  const loadStatus = useCallback(async () => {
    if (!running) return
    const id = ++statusRequest.current
    try {
      const result = await api<Status>(httpUrl, "/api/status", { signal: AbortSignal.timeout(5000) })
      if (id === statusRequest.current) {
        setStatus(result)
        setUpdatedAt(Date.now())
        setStatusError("")
      }
    } catch (err) {
      if (id === statusRequest.current) setStatusError(err instanceof Error ? err.message : "连接失败")
    }
  }, [httpUrl, running])

  const loadConfig = useCallback(async () => {
    const id = ++configRequest.current
    try {
      const result = window.sofiaLauncher ? await window.sofiaLauncher.readConfig() : await api<SofiaConfig>(httpUrl, "/api/config")
      if (!isObject(result)) throw new Error("配置必须是 JSON 对象")
      if (result.model !== undefined && !isModelRef(result.model)) throw new Error("主对话模型格式无效，请检查原始 JSON")
      if (id === configRequest.current) {
        setConfig(result)
        setConfigError("")
      }
    } catch (err) {
      if (id === configRequest.current) setConfigError(err instanceof Error ? err.message : "连接失败")
    }
  }, [httpUrl])
  const refresh = useCallback(() => Promise.all([loadStatus(), loadConfig()]), [loadStatus, loadConfig])

  useEffect(() => {
    setPanels(undefined)
    setPanelsError("")
    setStatus(undefined)
    setStatusError("")
    setUpdatedAt(undefined)
    setEvents([])
    if (!running) return
    void refresh()
    let disposed = false
    let timer: number
    async function loadPanels(ws: WebSocket) {
      try {
        const result = await api<PanelInfo[]>(httpUrl, "/api/panels", { signal: AbortSignal.timeout(5000) })
        if (!disposed && ws === socket.current) {
          setPanels(result)
          setPanelsError("")
        }
      } catch (err) {
        if (!disposed && ws === socket.current) setPanelsError(err instanceof Error ? err.message : "页面列表加载失败")
      }
    }
    function connect(reconnecting = false) {
      const ws = new WebSocket(wsEventsUrl)
      socket.current = ws
      ws.onopen = () => {
        if (disposed) return
        connectionListeners.publish(true)
        void loadPanels(ws)
        if (reconnecting) void refresh()
      }
      ws.onmessage = ({ data }) => {
        if (disposed) return
        let event: SofiaEvent
        try { event = JSON.parse(data) } catch { return }
        if (!event || typeof event.type !== "string" || typeof event.at !== "number") return
        eventListeners.publish(event)
        const row = { id: ++sequence.current, event }
        setEvents((prev) => [...prev.slice(1 - BUFFER_SIZE), row])
        setEventVersion(row.id)
        if (event.type === "run_start" || event.type === "run_end") void loadStatus()
      }
      ws.onclose = () => {
        if (disposed) return
        socket.current = null
        setPanels(undefined)
        setPanelsError("")
        connectionListeners.publish(false)
        timer = window.setTimeout(() => connect(true), 1500)
      }
    }
    connect()
    return () => {
      disposed = true
      statusRequest.current++
      configRequest.current++
      window.clearTimeout(timer)
      socket.current?.close()
      socket.current = null
      connectionListeners.publish(false)
    }
  }, [httpUrl, wsEventsUrl, running, loadStatus, refresh, connectionListeners, eventListeners])

  const activeRun = status?.run?.id
  useEffect(() => {
    if (!connected || !activeRun) return
    // A run_end event can arrive before the daemon finishes its last hook.
    const timer = window.setInterval(loadStatus, 5000)
    return () => window.clearInterval(timer)
  }, [activeRun, connected, loadStatus])

  // The HTTP restart response precedes shutdown. An open socket belongs to the
  // old daemon until it disconnects, even if /api/status still returns 200.
  const restart = useCallback(async () => {
    if (restarting.current) throw new Error("Daemon 正在重启")
    restarting.current = true
    try {
      const ws = socket.current?.readyState === WebSocket.OPEN ? socket.current : null
      await api(httpUrl, "/api/restart", { method: "POST" })
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        await delay(800)
        if (ws?.readyState === WebSocket.OPEN) continue
        try {
          await api<Status>(httpUrl, "/api/status", { signal: AbortSignal.timeout(2000) })
        } catch { continue }
        await refresh()
        return
      }
      throw new Error("已请求重启，等待 Daemon 恢复超时")
    } finally {
      restarting.current = false
    }
  }, [httpUrl, refresh])
  return { status, config, statusError, configError, updatedAt, connected, events, eventVersion,
    panels, panelsError, panelEvents, connection,
    clearEvents: () => setEvents([]), restart, refresh, loadConfig, loadStatus }
}
