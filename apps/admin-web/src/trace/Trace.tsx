import { Select } from "../ui/controls"
import { useEffect, useMemo, useState } from "react"
import { ChartGantt, ChevronLeft, ChevronRight, Crosshair, RefreshCw } from "lucide-react"
import { api } from "../api"
import { lanes, plottedKinds, recentRuns, traceMarks, type TraceRow } from "./chart"
import "./trace.css"

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
const dateTime = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
const width = 930
const left = 130
const right = width - 22
const top = 34
const laneHeight = 47
const height = top + lanes.length * laneHeight
const limit = 20000

type Mark = ReturnType<typeof traceMarks>[number]
interface TraceWindow {
  rows: TraceRow[]
  since: number
  until: number
}

function Swimlanes({ data }: { data: TraceWindow }) {
  const marks = useMemo(() => traceMarks(data.rows), [data])
  const [selected, setSelected] = useState(0)
  const [hovered, setHovered] = useState<number | null>(null)
  const active = hovered ?? selected
  const mark = marks[active]
  const [since, until] = useMemo(() => {
    if (data.since !== data.until) return [data.since, data.until]
    // A Run query has no fixed time window. Include spans starting before the first returned row.
    let start = marks[0]?.start ?? data.since
    let end = start
    for (const m of marks) { start = Math.min(start, m.start); end = Math.max(end, m.row.at) }
    const padding = Math.max(25, (end - start) * 0.025)
    return [start - padding, end + padding]
  }, [data, marks])
  const positions = useMemo(() => {
    const x = (at: number) => left + Math.max(0, Math.min(1, (at - since) / (until - since))) * (right - left)
    return marks.map(({ start, row, lane }) => {
      const y = top + laneHeight * (lane + 0.5) + (row.kind.startsWith("turn_") ? 8 : row.kind.startsWith("run_") ? -8 : 0)
      return { x1: x(start), x2: x(row.at), y }
    })
  }, [marks, since, until])
  const counts = useMemo(() => {
    const result = lanes.map(() => 0)
    for (const m of marks) result[m.lane] = result[m.lane]! + 1
    return result
  }, [marks])
  const shapes = useMemo(() => marks.map((m, index) => {
    const { x1, x2, y } = positions[index]!
    const color = m.error ? "var(--danger)" : lanes[m.lane]!.color
    return <g key={m.row.seq} className="trace-mark" onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)} onClick={() => setSelected(index)}>
      <title>{`#${m.row.seq} ${m.row.kind} · ${clock.format(m.row.at)}`}</title>
      <rect x={x1 - 5} y={y - 9} width={Math.max(10, x2 - x1 + 10)} height={18} fill="transparent" />
      {m.start < m.row.at
        ? <rect x={x1} y={y - 4} width={Math.max(3, x2 - x1)} height={8} rx={3} fill={color} />
        : <circle cx={x2} cy={y} r={3.8} fill={color} />}
    </g>
  }), [marks, positions])
  const pos = positions[active]
  const ticks = Array.from({ length: 6 }, (_, i) => ({ x: left + i / 5 * (right - left), time: since + i / 5 * (until - since) }))
  function select(index: number) {
    setHovered(null)
    setSelected(Math.max(0, Math.min(marks.length - 1, index)))
  }
  return <>
    <section className="panel trace-panel">
      <div className="panel-header trace-panel-head"><h2><ChartGantt size={18} />事件分布</h2><span className="badge mono">{marks.length.toLocaleString()} 个事件</span></div>
      <div className="trace-viz" tabIndex={0} role="region" aria-label="Trace 时间轴，可用左右方向键查看各事件" onKeyDown={e => {
        if (marks.length && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
          e.preventDefault()
          select(active + (e.key === "ArrowRight" ? 1 : -1))
        }
      }}>
        <svg className="trace-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`六条泳道，${marks.length} 个事件`}>
          {lanes.map((lane, i) => <g key={lane.name}>
            <rect x={0} y={top + laneHeight * i} width={width} height={laneHeight} className={i % 2 ? "trace-strip-alt" : "trace-strip"} />
            <line x1={0} x2={width} y1={top + laneHeight * i} y2={top + laneHeight * i} className="trace-gridline" />
            <circle cx={13} cy={top + laneHeight * (i + 0.5)} r={3} fill={lane.color} />
            <text x={24} y={top + laneHeight * (i + 0.5) + 4} className="trace-lane-name">{lane.name}</text>
            <text x={left - 13} y={top + laneHeight * (i + 0.5) + 4} textAnchor="end" className="trace-tick">{counts[i]}</text>
          </g>)}
          {ticks.map((tick, i) => <g key={i}>
            <line x1={tick.x} x2={tick.x} y1={top} y2={height} className="trace-gridline" strokeDasharray="3 5" />
            <text x={tick.x} y={21} textAnchor={i === 0 ? "start" : i === 5 ? "end" : "middle"} className="trace-tick">{clock.format(tick.time)}{until - since < 5000 && `.${String(new Date(tick.time).getMilliseconds()).padStart(3, "0")}`}</text>
          </g>)}
          {shapes}
          {pos && <circle cx={pos.x2} cy={pos.y} r={7} fill="none" stroke="var(--text)" strokeWidth={1.5} pointerEvents="none" />}
        </svg>
      </div>
      <div className="trace-legend"><span><i className="trace-point" />时间点</span><span><i className="trace-duration" />持续时间</span><span><i className="trace-point trace-error" />异常</span>
        {data.rows.length === limit && <span>仅显示最近 {limit.toLocaleString()} 个事件</span>}
      </div>
    </section>
    <section className="panel trace-panel">
      <div className="panel-header trace-panel-head"><h2><Crosshair size={17} />事件检查器</h2>
        {mark && <div className="trace-navigation"><button className="icon-btn" aria-label="上一个 Trace 事件" disabled={active === 0} onClick={() => select(active - 1)}><ChevronLeft size={16} /></button>
          <span className="mono">{active + 1} / {marks.length}</span><button className="icon-btn" aria-label="下一个 Trace 事件" disabled={active + 1 === marks.length} onClick={() => select(active + 1)}><ChevronRight size={16} /></button></div>}
      </div>
      {mark ? <EventDetail mark={mark} /> : <p className="trace-empty muted">所选范围内没有 Trace 事件。可切换时间范围，或在扩展管理中查看 Trace 是否已启用。</p>}
    </section>
  </>
}

function EventDetail({ mark }: { mark: Mark }) {
  const { row } = mark
  const fields = [
    ["时间", `${dateTime.format(row.at)}.${String(new Date(row.at).getMilliseconds()).padStart(3, "0")}`],
    ["Run", row.run_id], ["Turn", row.turn], ["Room", row.room], ["Extension", row.ext],
    ["耗时", row.ms !== null || mark.start !== row.at ? `${row.ms ?? (row.at - mark.start)} ms` : null],
  ]
  return <div className="trace-detail">
    <div className="trace-detail-summary"><span className="mono muted">#{row.seq}</span><strong className="mono">{row.kind}</strong>
      <span className="badge">{lanes[mark.lane]!.name}</span>{mark.error && <span className="badge trace-issue">异常</span>}</div>
    <dl>{fields.map(([label, value]) => value != null && <div key={label}><dt>{label}</dt><dd className="mono">{value}</dd></div>)}</dl>
    <pre aria-label="事件数据">{JSON.stringify(row.data, null, 2)}</pre>
  </div>
}

export default function Trace() {
  const [range, setRange] = useState("10m")
  const [revision, setRevision] = useState(0)
  const [runs, setRuns] = useState<ReturnType<typeof recentRuns>>([])
  const [data, setData] = useState<TraceWindow | null>(null)
  const [rangeError, setRangeError] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    setRangeError("")
    api<TraceRow[]>("/api/trace?kinds=run_start,run_end&limit=120", { signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) setRuns(recentRuns(rows))
    }).catch((err: Error) => { if (!controller.signal.aborted) setRangeError(err.message) })
    return () => controller.abort()
  }, [revision])
  useEffect(() => {
    const controller = new AbortController()
    const until = Date.now()
    const isRun = range.startsWith("run:")
    const since = isRun ? until : until - (range === "1h" ? 60 : 10) * 60_000
    const query = new URLSearchParams({ limit: String(limit), kinds: plottedKinds })
    if (isRun) query.set("runId", range.slice(4))
    else { query.set("since", String(since)); query.set("until", String(until)) }
    setLoading(true)
    setError("")
    setData(null)
    api<TraceRow[]>(`/api/trace?${query}`, { signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) setData({ rows, since, until })
    }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [revision, range])

  return <section className="trace-page">
    <div className="page-head"><div><h1>Trace 泳道图</h1><p className="page-caption muted">沿时间轴查看调度、模型请求与 Delivery 的执行过程。</p></div>
      <div className="trace-controls"><Select label="Trace 时间范围" value={range} onChange={setRange} options={[
        { value: "10m", label: "最近 10 分钟" }, { value: "1h", label: "最近 1 小时" },
        ...(range.startsWith("run:") && !runs.some(r => "run:" + r.id === range) ? [{ value: range, label: "Run " + range.slice(4) }] : []),
        ...runs.map(r => ({ value: "run:" + r.id, label: "Run " + r.id.slice(0, 8), description: [dateTime.format(r.at), r.room ?? "internal", r.status].join(" · ") })),
      ]} /><button className="btn" disabled={loading} onClick={() => setRevision(n => n + 1)}><RefreshCw size={15} />刷新</button></div>
    </div>
    {rangeError && <p role="alert" className="trace-error-text">最近 Run 读取失败：{rangeError}</p>}
    {data ? <Swimlanes data={data} /> : <div className="panel empty-state" role="status">{error ? `Trace 读取失败：${error}` : "正在读取 Trace…"}</div>}
  </section>
}
