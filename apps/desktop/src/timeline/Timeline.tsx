import * as Dialog from "@radix-ui/react-dialog"
import { Select, Switch, Input, SegmentedControl, optionsFrom } from "@sofia/panel/react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarClock, ChevronDown, ChevronUp, Clock3, FileClock, GalleryVerticalEnd, Layers, ListTree, MapPin, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react"
import { EntryBody, Tag, TimelineHttpUrl, typeLabels, when, type PreviewImage } from "./Entry"
import { useTimeline } from "./useTimeline"
import {
  assistantMetaOf, duration, filterEntries, formatUsage, groupEntries, indexRunModels, isQuietRun, json, pairTools, roomOf, summaryOf,
  type RunMeta, type TimelineEntry, type TimelineMeta, type ToolIndex,
} from "./records"
import "./timeline.css"

const types = ["signal", "assistant", "toolResult", "compaction", "session", "notice", "recall"]
const viewKey = "sofia.timeline.view"
type View = "cards" | "inspector"

function initialView(): View {
  try { return localStorage.getItem(viewKey) === "inspector" ? "inspector" : "cards" }
  catch { return "cards" }
}

const statusLabels = new Map(Object.entries({ ok: "正常完成", aborted: "已中止", error: "出错" }))

function Status({ run }: { run: RunMeta }) {
  const label = run.status == null ? (run.endedAt === undefined ? "进行中" : "已结束") : statusLabels.get(run.status) ?? run.status
  const tone = run.status === "ok" ? "accent" : run.status ? "failure" : "neutral"
  return <span className={"tl-tag tl-" + tone}>{label}</span>
}

function RunCard({ entries, visible, meta, tools, onPreview }: {
  entries: TimelineEntry[]; visible: TimelineEntry[]; meta?: RunMeta; tools: ToolIndex; onPreview: (image: PreviewImage) => void
}) {
  const first = entries[0]!
  const last = entries.at(-1)!
  const id = first.runId!
  const focus = meta?.focusRoom
  const shown = new Set(visible.map(entry => entry.seq))
  const content = visible.filter(entry => {
    const paired = tools.results.get(entry.seq)
    return !paired || !shown.has(paired.assistant.seq)
  })
  return <article className={"panel tl-run" + (isQuietRun(entries.filter(entry => entry.type !== "system")) ? " tl-run-quiet" : "")}>
    <header className="tl-run-head">
      <span className="tl-run-symbol"><Layers size={15} /></span><h2 title={id}>Run {id.slice(-8)}</h2>
      {meta && <Status run={meta} />}
      {focus && <span className="tl-room-badge" title={"Focus Room · " + focus}><MapPin size={12} />Focus Room · {focus}</span>}
      <div className="tl-run-coords">
        {meta?.endedAt !== undefined && <span><Clock3 size={12} />{duration(meta.endedAt - meta.startedAt)}</span>}
        <span>#{first.seq}{last.seq !== first.seq && "–" + last.seq}</span><time>{when(meta?.startedAt ?? first.at, true)}</time>
      </div>
    </header>
    <div className="tl-run-body">{content.map(entry =>
      <div key={entry.seq} className="tl-run-entry"><EntryBody entry={entry} tools={tools} onPreview={onPreview} /></div>)}</div>
  </article>
}

interface TimelineViewProps {
  entries: TimelineEntry[]
  meta: TimelineMeta
  tools: ToolIndex
  onPreview: (image: PreviewImage) => void
}

const Cards = memo(function Cards({ entries, visible, meta, tools, onPreview }: TimelineViewProps & { visible: TimelineEntry[] }) {
  const selection = new Set(visible.map(entry => entry.seq))
  return <div className="tl-cards">{groupEntries(entries).map(group => {
    if (group.kind === "run") {
      const matches = group.entries.filter(entry => selection.has(entry.seq))
      return matches.length > 0 && <RunCard key={group.entries[0]!.seq} entries={group.entries} visible={matches} meta={meta.runs[group.id]} tools={tools} onPreview={onPreview} />
    }
    const { entry } = group
    if (!selection.has(entry.seq)) return null
    if (entry.type === "session") return <div className="tl-session tl-blue" key={entry.seq}>
      <strong>{summaryOf(entry)}</strong><span>#{entry.seq} · <time>{when(entry.at, true)}</time></span>
    </div>
    return <article className="panel tl-standalone" key={entry.seq}>
      <div className="tl-standalone-meta"><Tag type={entry.type} /><span>#{entry.seq}</span><time>{when(entry.at, true)}</time></div>
      <EntryBody entry={entry} tools={tools} onPreview={onPreview} />
    </article>
  })}</div>
})

const Inspector = memo(function Inspector({ entries, meta, tools, runModels, onPreview }: TimelineViewProps & { runModels: Map<string, string> }) {
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const selected = entries.find(entry => entry.seq === selectedSeq) ?? entries.at(-1)!
  const run = selected.runId ? meta.runs[selected.runId] : undefined
  const assistantMeta = assistantMetaOf(selected)
  const model = assistantMeta?.model ?? (selected.runId ? runModels.get(selected.runId) : undefined)
  useEffect(() => {
    const pane = list.current
    const row = pane?.querySelector("tr.active")
    if (!pane || !row) return
    const rect = pane.getBoundingClientRect()
    const item = row.getBoundingClientRect()
    if (item.bottom > rect.bottom) pane.scrollTop += item.bottom - rect.bottom
    else if (item.top < rect.top + 30) pane.scrollTop += item.top - rect.top - 30
  }, [selected.seq])
  return <div className="tl-inspector">
    <div className="panel tl-record-list">
      <div className="tl-list-head"><ListTree size={15} /><h2>条目列表</h2><span>{entries.length}</span></div>
      <div className="tl-record-scroll" ref={list}>
        <table><thead><tr><th>序号 / 时间</th><th>类型 / Room</th><th>摘要</th></tr></thead>
          <tbody>{entries.map(entry => <tr key={entry.seq} className={entry.seq === selected.seq ? "active" : ""} onClick={() => setSelectedSeq(entry.seq)}>
            <td><button type="button" aria-label={"查看条目 #" + entry.seq} aria-pressed={entry.seq === selected.seq} onClick={() => setSelectedSeq(entry.seq)}>#{entry.seq}</button><small>{when(entry.at)}</small></td>
            <td><Tag type={entry.type} /><small title={roomOf(entry, meta.runs)}>{roomOf(entry, meta.runs) || "—"}</small></td>
            <td>{summaryOf(entry).slice(0, 180) || "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <aside className="panel tl-detail" aria-label="详情检查器">
      <header className="tl-list-head"><SlidersHorizontal size={15} /><h2>详情检查器</h2><span>#{selected.seq}</span></header>
      <div key={selected.id} className="tl-detail-body">
        <Tag type={selected.type} />
        <dl className="tl-meta"><dt>时间</dt><dd>{when(selected.at, true)}</dd><dt>条目 ID</dt><dd>{selected.id}</dd>
          {selected.runId && <><dt>Run</dt><dd>{selected.runId}</dd></>}
          {run && <><dt>Run 状态</dt><dd><Status run={run} /></dd><dt>开始时间</dt><dd>{when(run.startedAt, true)}</dd>
            {run.endedAt !== undefined && <><dt>结束时间</dt><dd>{when(run.endedAt, true)} · {duration(run.endedAt - run.startedAt)}</dd></>}</>}
          {run?.focusRoom && <><dt>Focus Room</dt><dd>{run.focusRoom}</dd></>}
          {selected.room && <><dt>Room</dt><dd>{selected.room}</dd></>}
          {model && <><dt>模型</dt><dd>{model}</dd></>}
          {assistantMeta?.api && <><dt>API</dt><dd>{assistantMeta.api}</dd></>}
          {assistantMeta?.thinking && <><dt>思考等级</dt><dd>{assistantMeta.thinking}</dd></>}
          {assistantMeta?.stopReason && <><dt>结束原因</dt><dd>{assistantMeta.stopReason}</dd></>}
          {assistantMeta?.durationMs !== undefined && <><dt>请求耗时</dt><dd>{duration(assistantMeta.durationMs)}</dd></>}
          {assistantMeta?.usage && <><dt>Token 用量</dt><dd>{formatUsage(assistantMeta.usage)}</dd></>}
        </dl>
        <div className="tl-detail-entry"><EntryBody entry={selected} tools={tools} inspect onPreview={onPreview} /></div>
        <details className="tl-raw"><summary><ChevronDown size={14} />原始 JSON</summary><pre>{json(selected)}</pre></details>
      </div>
    </aside>
  </div>
})

export default function Timeline({ httpUrl, eventVersion }: { httpUrl: string; eventVersion: number }) {
  const [view, setView] = useState<View>(initialView)
  const [room, setRoom] = useState("")
  const [query, setQuery] = useState("")
  const [selectedTypes, setTypes] = useState<string[]>([])
  const [showSystem, setShowSystem] = useState(false)
  const [preview, setPreview] = useState<PreviewImage | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const openPreview = useCallback((image: PreviewImage) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPreview(image)
  }, [])
  const { entries, meta, canLoadOlder, loading, error, hasEvents, refresh, older } = useTimeline(httpUrl, room, eventVersion)
  const tools = useMemo(() => pairTools(entries), [entries])
  const runModels = useMemo(() => indexRunModels(entries), [entries])
  const filtered = useMemo(() =>
    filterEntries(entries, { room, query, types: selectedTypes, showSystem }, meta.runs),
  [entries, room, query, selectedTypes, showSystem, meta.runs])
  const rooms = useMemo(() => [...new Set([...meta.rooms, ...entries.flatMap(entry => entry.room ? [entry.room] : []), ...(room ? [room] : [])])].sort(), [entries, meta.rooms, room])
  const setMode = (next: View) => {
    setView(next)
    try { localStorage.setItem(viewKey, next) } catch { /* Storage may be unavailable in private browsing. */ }
  }
  return <div className="tl-page">
    <div className="page-head tl-page-head"><div><h1>时间线</h1><p>按时间查看 Sofia 的对话、记忆与内部活动记录。</p></div>
      <SegmentedControl<View> label="时间线视图" value={view} onChange={setMode} options={[
        { value: "cards", label: <><GalleryVerticalEnd size={15} />对话卡片视图</> },
        { value: "inspector", label: <><ListTree size={15} />明细检查视图</> },
      ]} />
    </div>
    <div className="panel tl-filters">
      <div className="tl-top-filters">
        <div className="tl-room"><Select label="Room" value={room} onChange={setRoom} options={[{ value: "", label: "全部 Room" }, ...optionsFrom(rooms)]} /></div>
        <label className="tl-search"><Search size={15} /><Input aria-label="搜索时间线" placeholder="搜索正文、发送者、Room 或工具…" value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button aria-label="清除搜索" onClick={() => setQuery("")}><X size={14} /></button>}</label>
        <button className="btn tl-refresh" disabled={!!loading} onClick={() => void refresh()}><RefreshCw size={14} />刷新
          {hasEvents && <span className="tl-live-dot" title="有新事件" aria-label="有新事件" />}</button>
      </div>
      <div className="tl-bottom-filters"><span className="tl-filter-label">类型</span>
        <div className="tl-type-pills">{types.map(type => <button key={type} aria-pressed={selectedTypes.includes(type)} onClick={() => setTypes(old =>
          old.includes(type) ? old.filter(item => item !== type) : [...old, type])}>{typeLabels.get(type)}</button>)}</div>
        <label className="tl-switch"><Switch label="显示系统提示词变更" checked={showSystem} onChange={setShowSystem} />显示系统提示词变更</label>
      </div>
    </div>
    {error && <div role="alert" className="tl-failure-box">读取时间线失败 · {error}</div>}
    <div className="tl-results-bar"><div><CalendarClock size={15} /><strong>{filtered.length}</strong> 条记录</div>
      {canLoadOlder && <button className="btn" disabled={!!loading} onClick={() => void older()}><ChevronUp size={14} />{loading === "older" ? "读取中…" : "加载更早记录"}</button>}
    </div>
    <TimelineHttpUrl.Provider value={httpUrl}>{filtered.length ? (view === "cards"
      ? <Cards entries={entries} visible={filtered} meta={meta} tools={tools} onPreview={openPreview} />
      : <Inspector entries={filtered} meta={meta} tools={tools} runModels={runModels} onPreview={openPreview} />)
      : <div className="panel tl-empty"><FileClock size={30} /><h2>{loading === "first" ? "正在读取时间线…" : entries.length ? "没有符合筛选条件的记录" : error ? "暂时无法显示记录" : "暂无时间线记录"}</h2>
        {entries.length > 0 && <button className="btn" onClick={() => { setQuery(""); setTypes([]); setRoom(""); setShowSystem(true) }}>显示全部记录</button>}
      </div>}</TimelineHttpUrl.Provider>
    <Dialog.Root open={!!preview} onOpenChange={open => { if (!open) setPreview(null) }}>
      {preview && <Dialog.Portal>
        <Dialog.Overlay className="tl-lightbox-overlay" />
        <Dialog.Content className="tl-lightbox-content" aria-describedby={undefined} onCloseAutoFocus={event => {
          if (opener.current?.isConnected) {
            event.preventDefault()
            opener.current.focus()
          }
        }}>
          <Dialog.Title className="sr-only">{preview.alt}</Dialog.Title>
          <img crossOrigin="anonymous" src={preview.src} alt={preview.alt} />
          <Dialog.Close className="tl-lightbox-close" aria-label="关闭图片预览"><X size={20} /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
  </div>
}
