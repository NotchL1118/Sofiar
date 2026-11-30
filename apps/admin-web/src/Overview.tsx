import { Select, Switch, optionsFrom } from "@sofia/panel/react"
import { useEffect, useRef, useState } from "react"
import { Activity, ArrowUpRight, Boxes, CalendarDays, Check, CircleAlert, Clock3, Cpu, Layers3, Pause, Play, Radio, RefreshCw, Trash2 } from "lucide-react"
import type { useAdmin } from "./useAdmin"
import { eventIsError, eventSummary } from "./events"

const clock = (at: number) => new Date(at).toLocaleTimeString("zh-CN", { hour12: false })
const date = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" })
type Admin = ReturnType<typeof useAdmin>

function LiveEvents({ events, connected, clearEvents }: Pick<Admin, "events" | "connected" | "clearEvents">) {
  const [type, setType] = useState("")
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [follow, setFollow] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const types = [...new Set([...events.map((row) => row.event.type), ...(type ? [type] : [])])].sort()
  const visible = events.filter(({ event }) => (!type || event.type === type) && (!errorsOnly || eventIsError(event)))
  const latest = visible.at(-1)?.id
  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [follow, latest, type, errorsOnly])
  return <section className="panel live-panel">
    <header className="panel-header">
      <h2><Radio size={18} className="accent-text" />实时事件流</h2>
      <span className="badge mono">{visible.length} 条</span>
    </header>
    <div className="event-controls">
      <div><Select label="事件类型" value={type} onChange={setType} options={[{ value: "", label: "全部事件" }, ...optionsFrom(types)]} /></div>
      <label className="toggle-label"><Switch label="仅错误" checked={errorsOnly} onChange={setErrorsOnly} />仅错误</label>
      <div className="event-actions">
        <button className="icon-btn" title={follow ? "暂停自动滚动" : "恢复自动滚动"} aria-label={follow ? "暂停自动滚动" : "恢复自动滚动"} aria-pressed={!follow} onClick={() => setFollow(!follow)}>{follow ? <Pause size={15} /> : <Play size={15} />}</button>
        <button className="icon-btn" title="清空事件缓冲" aria-label="清空事件缓冲" disabled={!events.length} onClick={clearEvents}><Trash2 size={15} /></button>
      </div>
    </div>
    <div className="event-table" ref={list} tabIndex={0} aria-label="实时事件记录">
      <div className="event-columns event-head"><span>时间</span><span>事件类型</span><span>详情</span></div>
      {visible.map(({ id, event }) => <div key={id} className={`event-columns event-row ${eventIsError(event) ? "error-row" : ""}`}>
        <time className="mono">{clock(event.at)}</time><span className="event-name mono">{event.type}</span><span>{eventSummary(event)}</span>
      </div>)}
      {!visible.length && <div className="stream-empty">
        <span className="empty-glyph"><Activity size={25} strokeWidth={1.4} /></span>
        <strong>{events.length ? "没有匹配的事件" : connected ? "等待实时事件" : "等待连接 Daemon"}</strong>
        <span>{events.length ? "调整事件类型或关闭错误筛选。" : connected ? "下一个 Sofia 事件将显示在这里。" : "连接恢复后会自动接收事件。"}</span>
      </div>}
    </div>
    <footer className="stream-footer"><span className={`dot ${connected ? "green" : ""}`} />{connected ? "正在订阅" : "等待订阅"}<code>/api/events</code><span className="push-right">最近 500 条</span></footer>
  </section>
}

export function Overview({ admin, onExtensions }: { admin: Admin; onExtensions: () => void }) {
  const { status, config, statusError, configError, updatedAt, refresh } = admin
  const [busy, setBusy] = useState(false)
  const run = status?.run
  const extensions = status?.extensions ?? []
  const loaded = extensions.filter((e) => e.status === "loaded").length
  const failed = extensions.filter((e) => e.status === "error").length
  const disabled = extensions.length - loaded - failed
  const refreshAll = async () => {
    setBusy(true)
    try { await refresh() } finally { setBusy(false) }
  }
  return <div className="overview">
    <div className="page-head"><div><h1>概览</h1><p className="page-caption"><CalendarDays size={14} />{date.format(new Date())}</p></div>
      <button className="btn" onClick={refreshAll} disabled={busy}><RefreshCw size={15} className={busy ? "spin" : ""} />刷新概览</button></div>
    {(statusError || configError) && <p role="alert" className="error-box">{[statusError && `读取 Daemon 状态失败 · ${statusError}`, configError && `读取配置失败 · ${configError}`].filter(Boolean).join(" / ")}</p>}
    <div className="summary-grid">
      <article className="stat-card run-card">
        <div className="card-label"><span className="stat-icon"><Activity size={18} /></span>当前 Run</div>
        <div className="stat-value"><span className={run ? "run-pulse" : "idle-ring"} />{!status ? "等待状态" : run ? "进行中" : "空闲"}</div>
        <div className="card-foot">{run ? <><span>Focus Room</span> {run.focusRoom?.label ?? "无"}<code title={run.id}>{run.id.slice(0, 12)}</code></> : <><Clock3 size={13} />{status ? "等待下一个 Signal" : "正在读取 Daemon 状态"}</>}</div>
      </article>
      <article className="stat-card">
        <div className="card-label"><span className="stat-icon"><Boxes size={18} /></span>扩展状态</div>
        <div className="stat-value tabular-nums">{status ? loaded : "—"}<span className="value-suffix">/ {status ? extensions.length : "—"} 已加载</span></div>
        <div className="card-foot"><span className={`dot ${failed ? "red" : "green"}`} />{status ? `${failed} 个错误 · ${disabled} 个已停用` : "等待读取扩展状态"}</div>
      </article>
      <article className="stat-card">
        <div className="card-label"><span className="stat-icon"><Cpu size={18} /></span>主对话模型</div>
        <div className="stat-value cfg-model-value">{config?.model?.id ?? "—"}</div>
        <div className="card-foot">{config?.model?.provider ?? "等待读取模型配置"}</div>
      </article>
    </div>
    <div className="overview-panels">
      <LiveEvents {...admin} />
      <section className="panel ext-summary">
        <header className="panel-header"><h2><Layers3 size={17} className="accent-text" />扩展列表</h2><button className="icon-btn" aria-label="打开扩展管理" title="打开扩展管理" onClick={onExtensions}><ArrowUpRight size={16} /></button></header>
        <div className="ext-rows">{extensions.map((ext, index) => <div className="ext-row" key={ext.name + index}>
          <span className="ext-symbol"><Boxes size={16} /></span><strong title={ext.name}>{ext.name}</strong>
          <span className={`ext-status ${ext.status}`}>{ext.status === "loaded" ? <Check size={12} /> : ext.status === "error" ? <CircleAlert size={12} /> : null}{ext.status === "loaded" ? "已加载" : ext.status === "error" ? "错误" : "已停用"}</span>
        </div>)}{!extensions.length && <p className="empty-state">{status ? "暂无扩展" : "等待读取扩展状态"}</p>}</div>
        {updatedAt && <footer className="stream-footer">最近更新 <time className="mono push-right">{clock(updatedAt)}</time></footer>}
      </section>
    </div>
  </div>
}
