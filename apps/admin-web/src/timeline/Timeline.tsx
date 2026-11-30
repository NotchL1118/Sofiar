import { Select, Switch, Input, SegmentedControl, optionsFrom } from "../ui/controls"
import { memo, useEffect, useMemo, useRef, useState } from "react"
import { AlignEndHorizontal, CalendarClock, ChevronDown, ChevronUp, Clock3, FileClock, GalleryVerticalEnd, Layers, ListTree, MapPin, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react"
import { EntryBody, Tag, when } from "./Entry"
import { useTimeline } from "./useTimeline"
import {
  duration, filterEntries, groupEntries, isQuietRun, json, pairTools, roomOf, summaryOf,
  type RunMeta, type TimelineEntry, type TimelineMeta, type ToolIndex,
} from "./records"
import "./timeline.css"

const types = ["signal", "assistant", "toolResult", "compaction", "notice", "recall"]
const viewKey = "sofia.timeline.view"
type View = "cards" | "inspector"

function initialView(): View {
  try { return localStorage.getItem(viewKey) === "inspector" ? "inspector" : "cards" }
  catch { return "cards" }
}

function Status({ run }: { run: RunMeta }) {
  const label = run.status ?? (run.endedAt === undefined ? "进行中" : "已结束")
  const tone = run.status === "ok" ? "accent" : run.status ? "failure" : "neutral"
  return <span className={"tl-tag tl-" + tone}>{label}</span>
}

function RunCard({ entries, visible, meta, tools }: { entries: TimelineEntry[]; visible: TimelineEntry[]; meta?: RunMeta; tools: ToolIndex }) {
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
        <a className="tl-trace-link" href={`#/trace?run=${encodeURIComponent(id)}`} title="在 Trace 中查看此 Run 的执行轨迹"><AlignEndHorizontal size={12} />查看轨迹</a>
      </div>
    </header>
    <div className="tl-run-body">{content.map(entry =>
      <div key={entry.seq} className="tl-run-entry"><EntryBody entry={entry} tools={tools} /></div>)}</div>
  </article>
}

const Cards = memo(function Cards({ entries, visible, meta, tools }: { entries: TimelineEntry[]; visible: TimelineEntry[]; meta: TimelineMeta; tools: ToolIndex }) {
  const selection = new Set(visible.map(entry => entry.seq))
  return <div className="tl-cards">{groupEntries(entries).map(group => {
    if (group.kind === "run") {
      const matches = group.entries.filter(entry => selection.has(entry.seq))
      return matches.length > 0 && <RunCard key={group.entries[0]!.seq} entries={group.entries} visible={matches} meta={meta.runs[group.id]} tools={tools} />
    }
    return selection.has(group.entry.seq) && <article className="panel tl-standalone" key={group.entry.seq}>
      <div className="tl-standalone-meta"><Tag type={group.entry.type} /><span>#{group.entry.seq}</span><time>{when(group.entry.at, true)}</time></div>
      <EntryBody entry={group.entry} tools={tools} />
    </article>
  })}</div>
})

const Inspector = memo(function Inspector({ entries, meta, tools }: { entries: TimelineEntry[]; meta: TimelineMeta; tools: ToolIndex }) {
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const selected = entries.find(entry => entry.seq === selectedSeq) ?? entries.at(-1)!
  const run = selected.runId ? meta.runs[selected.runId] : undefined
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
          {selected.runId && <><dt>Run</dt><dd>{selected.runId} <a className="tl-trace-link" href={`#/trace?run=${encodeURIComponent(selected.runId)}`}><AlignEndHorizontal size={11} />查看轨迹</a></dd></>}
          {run && <><dt>Run 状态</dt><dd><Status run={run} /></dd><dt>开始时间</dt><dd>{when(run.startedAt, true)}</dd>
            {run.endedAt !== undefined && <><dt>结束时间</dt><dd>{when(run.endedAt, true)} · {duration(run.endedAt - run.startedAt)}</dd></>}</>}
          {run?.focusRoom && <><dt>Focus Room</dt><dd>{run.focusRoom}</dd></>}
          {selected.room && <><dt>Room</dt><dd>{selected.room}</dd></>}
        </dl>
        <div className="tl-detail-entry"><EntryBody entry={selected} tools={tools} inspect /></div>
        <details className="tl-raw"><summary><ChevronDown size={14} />原始 JSON</summary><pre>{json(selected)}</pre></details>
      </div>
    </aside>
  </div>
})

export default function Timeline({ eventVersion }: { eventVersion: number }) {
  const [view, setView] = useState<View>(initialView)
  const [room, setRoom] = useState("")
  const [query, setQuery] = useState("")
  const [selectedTypes, setTypes] = useState<string[]>([])
  const [showSystem, setShowSystem] = useState(false)
  const { entries, meta, canLoadOlder, loading, error, hasEvents, refresh, older } = useTimeline(room, eventVersion)
  const tools = useMemo(() => pairTools(entries), [entries])
  const filtered = useMemo(() =>
    filterEntries(entries, { room, query, types: selectedTypes, showSystem }, meta.runs),
  [entries, room, query, selectedTypes, showSystem, meta.runs])
  const rooms = useMemo(() => [...new Set([...meta.rooms, ...entries.flatMap(entry => entry.room ? [entry.room] : []), ...(room ? [room] : [])])].sort(), [entries, meta.rooms, room])
  const setMode = (next: View) => {
    setView(next)
    try { localStorage.setItem(viewKey, next) } catch { /* Storage may be unavailable in private browsing. */ }
  }
  return <div className="tl-page">
    <div className="page-head tl-page-head"><div><h1>Timeline</h1><p>按时间查看 Sofia 的经历与对话记录。</p></div>
      <SegmentedControl<View> label="Timeline 视图" value={view} onChange={setMode} options={[
        { value: "cards", label: <><GalleryVerticalEnd size={15} />按 Run 聚合卡片</> },
        { value: "inspector", label: <><ListTree size={15} />列表 + 详情检查器</> },
      ]} />
    </div>
    <div className="panel tl-filters">
      <div className="tl-top-filters">
        <div className="tl-room"><Select label="Room" value={room} onChange={setRoom} options={[{ value: "", label: "全部 Room" }, ...optionsFrom(rooms)]} /></div>
        <label className="tl-search"><Search size={15} /><Input aria-label="搜索 Timeline" placeholder="搜索正文、发送者、Room 或工具…" value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button aria-label="清除搜索" onClick={() => setQuery("")}><X size={14} /></button>}</label>
        <button className="btn tl-refresh" disabled={!!loading} onClick={() => void refresh()}><RefreshCw size={14} />刷新
          {hasEvents && <span className="tl-live-dot" title="有新事件" aria-label="有新事件" />}</button>
      </div>
      <div className="tl-bottom-filters"><span className="tl-filter-label">类型</span>
        <div className="tl-type-pills">{types.map(type => <button key={type} aria-pressed={selectedTypes.includes(type)} onClick={() => setTypes(old =>
          old.includes(type) ? old.filter(item => item !== type) : [...old, type])}>{type}</button>)}</div>
        <label className="tl-switch"><Switch label="显示 system 补丁" checked={showSystem} onChange={setShowSystem} />显示 system 补丁</label>
      </div>
    </div>
    {error && <div role="alert" className="tl-failure-box">读取 Timeline 失败 · {error}</div>}
    <div className="tl-results-bar"><div><CalendarClock size={15} /><strong>{filtered.length}</strong> 条记录</div>
      {canLoadOlder && <button className="btn" disabled={!!loading} onClick={() => void older()}><ChevronUp size={14} />{loading === "older" ? "读取中…" : "加载更早记录"}</button>}
    </div>
    {filtered.length ? (view === "cards" ? <Cards entries={entries} visible={filtered} meta={meta} tools={tools} /> : <Inspector entries={filtered} meta={meta} tools={tools} />)
      : <div className="panel tl-empty"><FileClock size={30} /><h2>{loading === "first" ? "正在读取 Timeline…" : entries.length ? "没有符合筛选条件的记录" : error ? "暂时无法显示记录" : "暂无 Timeline 记录"}</h2>
        {entries.length > 0 && <button className="btn" onClick={() => { setQuery(""); setTypes([]); setRoom(""); setShowSystem(true) }}>显示全部记录</button>}
      </div>}
  </div>
}
