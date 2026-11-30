import { useCallback, useEffect, useRef, useState } from "react"
import type { ExtensionInfo, RunInfo, SofiaConfig, SofiaEvent } from "@sofia/core"
import { api } from "./api"
import { isObject, isModelRef } from "./config/model"

export interface Status {
  run: Pick<RunInfo, "id" | "focusRoom"> | null
  extensions: Pick<ExtensionInfo, "name" | "status">[]
}
export interface EventRow { id: number; event: SofiaEvent }
const BUFFER_SIZE = 500
const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

export function useAdmin() {
  const [status, setStatus] = useState<Status>()
  const [config, setConfig] = useState<SofiaConfig>()
  const [statusError, setStatusError] = useState("")
  const [configError, setConfigError] = useState("")
  const [updatedAt, setUpdatedAt] = useState<number>()
  const [connected, setConnected] = useState(false)
  const [events, setEvents] = useState<EventRow[]>([])
  const [eventVersion, setEventVersion] = useState(0)
  const [usageVersion, setUsageVersion] = useState(0)
  const sequence = useRef(0)
  const statusRequest = useRef(0)
  const configRequest = useRef(0)
  const socket = useRef<WebSocket | null>(null)
  const restarting = useRef(false)

  const loadStatus = useCallback(async () => {
    const id = ++statusRequest.current
    try {
      const result = await api<Status>("/api/status", { signal: AbortSignal.timeout(5000) })
      if (id === statusRequest.current) {
        setStatus(result)
        setUpdatedAt(Date.now())
        setStatusError("")
      }
    } catch (err) {
      if (id === statusRequest.current) setStatusError(err instanceof Error ? err.message : "连接失败")
    }
  }, [])

  const loadConfig = useCallback(async () => {
    const id = ++configRequest.current
    try {
      const result = await api<SofiaConfig>("/api/config")
      if (!isObject(result)) throw new Error("配置必须是 JSON 对象")
      if (!isModelRef(result.model)) throw new Error("主对话模型格式无效，请检查原始 JSON")
      if (id === configRequest.current) {
        setConfig(result)
        setConfigError("")
      }
    } catch (err) {
      if (id === configRequest.current) setConfigError(err instanceof Error ? err.message : "连接失败")
    }
  }, [])
  const refresh = useCallback(() => Promise.all([loadStatus(), loadConfig()]), [loadStatus, loadConfig])

  useEffect(() => {
    void refresh()
    let disposed = false
    let timer: number
    function connect() {
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/events`)
      socket.current = ws
      ws.onopen = () => {
        if (disposed) return
        setConnected(true)
        void refresh()
      }
      ws.onmessage = ({ data }) => {
        if (disposed) return
        let event: SofiaEvent
        try { event = JSON.parse(data) } catch { return }
        if (!event || typeof event.type !== "string" || typeof event.at !== "number") return
        const row = { id: ++sequence.current, event }
        setEvents((prev) => [...prev.slice(1 - BUFFER_SIZE), row])
        setEventVersion(row.id)
        if (event.type === "llm_request") setUsageVersion((version) => version + 1)
        if (event.type === "run_start" || event.type === "run_end") void loadStatus()
      }
      ws.onclose = () => {
        if (disposed) return
        setConnected(false)
        timer = window.setTimeout(connect, 1500)
      }
    }
    connect()
    return () => {
      disposed = true
      window.clearTimeout(timer)
      socket.current?.close()
    }
  }, [loadStatus, refresh])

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
      await api("/api/restart", { method: "POST" })
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        await delay(800)
        if (ws?.readyState === WebSocket.OPEN) continue
        try {
          await api<Status>("/api/status", { signal: AbortSignal.timeout(2000) })
        } catch { continue }
        await refresh()
        return
      }
      throw new Error("已请求重启，等待 Daemon 恢复超时")
    } finally {
      restarting.current = false
    }
  }, [refresh])
  return { status, config, statusError, configError, updatedAt, connected, events, eventVersion, usageVersion,
    clearEvents: () => setEvents([]), restart, refresh, loadConfig, loadStatus }
}
