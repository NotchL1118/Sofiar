import { useCallback, useEffect, useLayoutEffect, useState } from "react"
import { Boxes, Check, ChevronRight, CircleAlert, Cpu, FilePenLine, History, Layers3, LayoutDashboard, LoaderCircle, Menu, Monitor, Moon, RotateCw, SlidersHorizontal, Square, Sun, X } from "lucide-react"
import { Dialog, SegmentedControl } from "@sofia/panel/react"
import { DynamicIcon, dynamicIconImports, type IconName } from "lucide-react/dynamic"
import { version } from "../package.json"
import { api } from "./api"
import { useAdmin } from "./useAdmin"
import { Overview } from "./Overview"
import PanelHost from "./PanelHost"
import Timeline from "./timeline/Timeline"
import ConfigCenter from "./config/ConfigCenter"
import Persona from "./persona/Persona"

const navigation = [
  { id: "overview", label: "概览", icon: LayoutDashboard },
  { id: "extensions", label: "扩展管理", icon: Boxes },
  { id: "config", label: "配置中心", icon: SlidersHorizontal },
  { id: "persona", label: "人设设定", icon: FilePenLine },
  { id: "timeline", label: "Timeline", icon: History },
] as const
type Page = typeof navigation[number]["id"] | `p/${string}`
function parseHash(): Page {
  const path = location.hash.slice(2).split("?", 1)[0]
  if (path?.startsWith("p/")) return `p/${path.slice(2)}`
  return navigation.find(({ id }) => id === path)?.id ?? "overview"
}
function panelIcon(name?: string): IconName {
  return name && Object.hasOwn(dynamicIconImports, name) ? name as IconName : "puzzle"
}
const themes = [{ id: "light", label: "浅色", icon: Sun }, { id: "dark", label: "深色", icon: Moon }, { id: "system", label: "跟随系统", icon: Monitor }] as const
type Theme = typeof themes[number]["id"]
function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return themes.find((t) => t.id === localStorage.getItem("sofia.theme"))?.id ?? "system" } catch { return "system" }
  })
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem("sofia.theme", theme) } catch { /* Storage is optional. */ }
  }, [theme])
  return <SegmentedControl<Theme> label="界面主题" className="theme-switch" value={theme} onChange={setTheme}
    options={themes.map(({ id, label, icon: Icon }) => ({ value: id, label: <><Icon size={15} /><span className={id === theme ? "" : "sr-only"}>{label}</span></> }))} />
}
const actions = {
  stop: { title: "停止当前 Run", body: "Daemon 将中止正在进行的 Run。", done: "已请求停止当前 Run", icon: Square },
  compact: { title: "立即压缩", body: "请求一次 Compaction，压缩工作上下文。完整的 Timeline 会保留。", done: "已提交 Compaction 请求", icon: Layers3 },
  restart: { title: "重启 Daemon", body: "当前连接将短暂断开。Daemon 恢复后将使用已保存的配置和密钥。", done: "Daemon 已重新连接", icon: RotateCw },
} as const
type Action = keyof typeof actions

function ActionDialog({ action, busy, close, confirm }: { action: Action; busy: boolean; close: () => void; confirm: () => void }) {
  const { title, body } = actions[action]
  return <Dialog title={title + "？"} description={body} busy={busy} close={close}>
    <div className="dialog-actions"><button autoFocus className="btn" disabled={busy} onClick={close}>取消</button><button className="btn btn-primary" disabled={busy} onClick={confirm}>{busy && <LoaderCircle className="spin" size={15} />}{busy ? "正在处理…" : title}</button></div>
  </Dialog>
}

export default function App() {
  const admin = useAdmin()
  const [page, setPage] = useState(parseHash)
  const isPanel = page.startsWith("p/")
  const panel = isPanel ? admin.panels?.find(({ name }) => name === page.slice(2)) : undefined
  const title = isPanel ? panel?.title ?? "扩展页面" : navigation.find((nav) => nav.id === page)?.label
  const [drawer, setDrawer] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; error: boolean; id: number } | null>(null)
  const [visited, setVisited] = useState<Set<Page>>(() => new Set([page]))
  const notify = useCallback((message: string, error = false) => setToast({ message, error, id: Date.now() }), [])
  useEffect(() => {
    const navigate = () => {
      const next = parseHash()
      setPage(next)
      setVisited((old) => new Set(old).add(next))
      setDrawer(false)
      window.scrollTo({ top: 0 })
    }
    window.addEventListener("hashchange", navigate)
    return () => window.removeEventListener("hashchange", navigate)
  }, [])
  useEffect(() => {
    document.title = `${title} · Sofia`
  }, [title])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.error ? 10000 : 5000)
    return () => window.clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!drawer) return
    const dismiss = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false) }
    window.addEventListener("keydown", dismiss)
    return () => window.removeEventListener("keydown", dismiss)
  }, [drawer])

  const confirm = async () => {
    if (!action || busy) return
    setBusy(true)
    try {
      if (action === "restart") await admin.restart()
      else {
        await api(`/api/${action}`, { method: "POST" })
        await admin.loadStatus()
      }
      notify(actions[action].done)
    } catch (err) {
      notify(err instanceof Error ? err.message : "操作失败", true)
    } finally {
      setBusy(false)
      setAction(null)
    }
  }
  const run = admin.status?.run
  const loaded = admin.status?.extensions.filter((ext) => ext.status === "loaded").length
  const chatModel = admin.config?.model
  const port = import.meta.env.DEV ? "47820" : location.port || (location.protocol === "https:" ? "443" : "80")
  return <div className="workbench">
    <a className="skip-link" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById("content")?.focus() }}>跳至主要内容</a>
    {drawer && <button className="drawer-overlay" aria-label="收起导航" onClick={() => setDrawer(false)} />}
    <aside className={`sidebar ${drawer ? "open" : ""}`} aria-label="工作台导航">
      <div className="brand"><img src="/sofia.svg" alt="" width={40} height={40} /><div><strong>Sofia</strong><span>管理工作台</span></div><button className="mobile-close icon-btn" onClick={() => setDrawer(false)} aria-label="关闭导航"><X size={18} /></button></div>
      <div className="host-pill mono"><span className="dot green" />v{version}<i />:{port}</div>
      <nav className="side-nav">{[
        ...navigation.map(({ id, label, icon: Icon }) => ({ id, label, icon: <Icon size={18} /> })),
        ...(admin.panels ?? []).map(p => ({ id: `p/${p.name}`, label: p.title, icon: <DynamicIcon name={panelIcon(p.icon)} size={18} /> })),
      ].map(({ id, label, icon }) => <a href={`#/${id}`} key={id} className={page === id ? "selected" : ""} aria-current={page === id ? "page" : undefined} onClick={() => setDrawer(false)}>{icon}<span>{label}</span>{page === id && <ChevronRight size={14} className="nav-arrow" />}</a>)}</nav>
      <div className="side-bottom">
        <div className="sidebar-status">
          <div><Boxes size={14} /><span>已加载扩展</span><b className="mono">{loaded ?? "—"} / {admin.status?.extensions.length ?? "—"}</b></div>
          <div><Cpu size={14} /><span>主对话模型</span><b className="mono" title={chatModel ? `${chatModel.provider}/${chatModel.id}` : undefined}>{chatModel?.id ?? "—"}</b></div>
        </div>
        <ThemePicker />
      </div>
    </aside>
    <div className="workspace">
      <header className="top-bar">
        <button className="menu-btn icon-btn" aria-label="打开导航" aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={19} /></button>
        <div className="connection"><span className={`badge conn-pill ${admin.connected ? "online" : ""}`}><span className="dot" />{admin.connected ? "已连接" : "重连中…"}</span></div>
        <span className="run-indicator" title={run?.id}><span className={`dot ${run ? "green pulse" : ""}`} />{admin.status ? run ? <><span>Run</span><code>{run.id}</code><span>Focus Room · {run.focusRoom?.label ?? "无"}</span></> : "Run 空闲" : "Run 状态未知"}</span>
        <div className="quick-actions">{(Object.keys(actions) as Action[]).map((key) => {
          const { title, icon: Icon } = actions[key]
          return <button key={key} className={`btn quick ${key === "restart" ? "restart" : ""}`} title={title} aria-label={title} disabled={busy || (key === "stop" && !run)} onClick={() => setAction(key)}><Icon size={14} /><span>{title}</span></button>
        })}</div>
      </header>
      <main id="content" tabIndex={-1}>
        {isPanel && (panel ? <PanelHost key={panel.name} panel={panel} events={admin.panelEvents} connection={admin.connection} notify={notify} />
          : admin.panelsError ? <p className="error-box" role="alert">读取扩展页面失败 · {admin.panelsError}</p>
          : <p className="panel empty-state" role="status">{admin.panels ? "该扩展未加载" : "正在读取扩展页面…"}</p>)}
        {page === "overview" && <Overview admin={admin} onExtensions={() => { location.hash = "/extensions" }} />}
        {page === "timeline" && <Timeline eventVersion={admin.eventVersion} />}
        {(visited.has("config") || visited.has("extensions")) && <div className="cfg-host" hidden={page !== "config" && page !== "extensions"}><ConfigCenter page={page === "extensions" ? "extensions" : "config"} connected={admin.connected} onSaved={admin.loadConfig} restart={admin.restart} notify={notify} /></div>}
        {visited.has("persona") && <div hidden={page !== "persona"}><Persona active={page === "persona"} notify={notify} /></div>}
      </main>
    </div>
    {action && <ActionDialog action={action} busy={busy} close={() => setAction(null)} confirm={confirm} />}
    {toast && <div role={toast.error ? "alert" : "status"} className={`toast ${toast.error ? "bad" : ""}`}>{toast.error ? <CircleAlert size={17} /> : <Check size={17} />}<span>{toast.message}</span><button aria-label="关闭通知" onClick={() => setToast(null)}><X size={14} /></button></div>}
  </div>
}
