import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api"
import { mergeEntries, type TimelineEntry, type TimelineMeta } from "./records"

const pageSize = 100
const emptyMeta: TimelineMeta = { rooms: [], runs: {} }

export function useTimeline(httpUrl: string, room: string, eventVersion: number) {
  const [entries, setEntries] = useState<TimelineEntry[]>([])
  const [meta, setMeta] = useState(emptyMeta)
  const [canLoadOlder, setCanLoadOlder] = useState(false)
  const [loading, setLoading] = useState<"first" | "older" | "refresh" | null>("first")
  const [error, setError] = useState("")
  const [seenVersion, setSeenVersion] = useState(eventVersion)
  const request = useRef<AbortController | null>(null)
  const liveVersion = useRef(eventVersion)
  useEffect(() => { liveVersion.current = eventVersion }, [eventVersion])

  const load = useCallback(async (mode: "first" | "older" | "refresh", boundary?: number) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const version = liveVersion.current
    setLoading(mode)
    setError("")
    const readPage = (before?: number) => {
      const query = new URLSearchParams({ limit: String(pageSize) })
      if (room) query.set("room", room)
      if (before !== undefined) query.set("beforeSeq", String(before))
      return api<TimelineEntry[]>(httpUrl, "/api/timeline?" + query, { signal: controller.signal })
    }
    const readRecords = async () => {
      let page = await readPage(mode === "older" ? boundary : undefined)
      const pages = [page]
      // A busy Room can produce more than one page between refreshes.
      while (mode === "refresh" && boundary !== undefined && page.length === pageSize && page[0]!.seq > boundary) {
        page = await readPage(page[0]!.seq)
        pages.push(page)
      }
      return { entries: mergeEntries(...pages), older: page.length === pageSize }
    }
    const [records, metadata] = await Promise.allSettled([
      readRecords(),
      mode === "older" ? Promise.resolve(undefined) : api<TimelineMeta>(httpUrl, "/api/timeline/meta", { signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    if (records.status === "fulfilled") {
      const incoming = records.value
      setEntries(old => mode === "first" ? incoming.entries : mergeEntries(old, incoming.entries))
      if (mode !== "refresh" || boundary === undefined) setCanLoadOlder(incoming.older)
      if (mode !== "older") setSeenVersion(version)
    }
    if (metadata.status === "fulfilled" && metadata.value) setMeta(metadata.value)
    const failure = records.status === "rejected" ? records : metadata.status === "rejected" ? metadata : null
    if (failure) setError(failure.reason instanceof Error ? failure.reason.message : "无法读取时间线")
    setLoading(null)
  }, [httpUrl, room])

  useEffect(() => {
    setEntries([])
    setCanLoadOlder(false)
    void load("first")
    return () => request.current?.abort()
  }, [load])

  return {
    entries, meta, canLoadOlder, loading, error, hasEvents: eventVersion !== seenVersion,
    refresh: () => load("refresh", entries.at(-1)?.seq),
    older: () => load("older", entries[0]?.seq),
  }
}
