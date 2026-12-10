import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { ArrowLeft, Blocks, Braces, Check, CircleAlert, Cpu, History, KeyRound, LayoutDashboard, Palette, Plug, Power, ScanEye, Settings2, UserRound, X } from "lucide-react"
import { DynamicIcon, dynamicIconImports, type IconName } from "lucide-react/dynamic"
import { Appearance, Avatar, General, type AppearanceProps } from "./AppPreferences"
import ConfigCenter, { ConfigHeader, type ConfigPage } from "./config/ConfigCenter"
import { useConfigEditor } from "./config/useConfigEditor"
import { Overview } from "./Overview"
import PanelHost from "./PanelHost"
import { ScreenGlance } from "./ScreenGlance"
import Timeline from "./timeline/Timeline"
import { useAdmin } from "./useAdmin"

const application = [
  { id: "general", label: "常规", icon: <Settings2 size={16} /> },
  { id: "appearance", label: "外观", icon: <Palette size={16} /> },
  { id: "avatar", label: "形象", icon: <UserRound size={16} /> },
  { id: "glance", label: "屏幕监控", icon: <ScanEye size={16} /> },
] as const
const configuration = [
  { id: "providers", label: "供应商", icon: <Plug size={16} /> },
  { id: "models", label: "模型", icon: <Cpu size={16} /> },
  { id: "extensions", label: "扩展", icon: <Blocks size={16} /> },
  { id: "secrets", label: "密钥", icon: <KeyRound size={16} /> },
  { id: "advanced", label: "高级", icon: <Braces size={16} /> },
] as const
const observations = [
  { id: "overview", label: "运行概览", icon: <LayoutDashboard size={16} /> },
  { id: "timeline", label: "时间线", icon: <History size={16} /> },
] as const
export type SettingsPage = typeof application[number]["id"] | ConfigPage | typeof observations[number]["id"] | `p/${string}`

interface Props extends Omit<AppearanceProps, "notify"> {
  page: SettingsPage
  onNavigate: (page: SettingsPage) => void
  active: boolean
  close: () => void
  desktopUrl: string
}

export function Settings({ page, onNavigate, active, close, launcher, presence, desktopUrl, theme, layout }: Props) {
  const running = presence?.mode === "stage" && (launcher ? launcher.status === "running" : !window.sofiaLauncher)
  const httpUrl = launcher?.httpUrl ?? new URL(desktopUrl).origin.replace(/^ws/, "http")
  const admin = useAdmin(httpUrl, new URL("/api/events", desktopUrl).href, running)
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null)
  const notify = useCallback((message: string, error = false) => setToast({ message, error }), [])
  useEffect(() => {
    if (!toast || presence?.mode !== "stage") return
    const timer = setTimeout(() => setToast(null), toast.error ? 10000 : 5000)
    return () => clearTimeout(timer)
  }, [toast, presence?.mode])
  const scroll = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (active) back.current?.focus() }, [active])
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0) }, [page])

  const configPage = configuration.find(item => item.id === page)?.id
  const configRunning = launcher ? running : admin.connected
  const editor = useConfigEditor({
    httpUrl, running: configRunning, connected: admin.connected, restart: launcher?.restartDaemon ?? admin.restart,
    onSaved: running ? admin.loadConfig : undefined, notify,
  }, !!configPage)
  const panel = running && admin.panels?.find(item => page === `p/${item.name}`)
  const panelPages = (running ? admin.panels ?? [] : []).map(({ name, title, icon }) => ({
    id: `p/${name}` as const, label: title,
    icon: <DynamicIcon name={icon && Object.hasOwn(dynamicIconImports, icon) ? icon as IconName : "puzzle"} size={16} />,
  }))
  const groups = [
    { label: "应用", items: application },
    { label: "配置", items: configuration },
    { label: "陪伴与数据", items: [...observations, ...panelPages], caption: !running && "扩展页面在服务启动后加载" },
  ]
  const goModels = () => onNavigate("models")
  function runtimeContent() {
    if (page !== "overview" && page !== "timeline" && !page.startsWith("p/")) return null
    if (!running && launcher) {
      const transition = launcher.status === "starting" || launcher.status === "stopping"
      return <section className="panel runtime-empty">
        <Power size={26} /><h1>后台服务未运行</h1><p>启动后台服务后即可查看运行状态、时间线与扩展页面。</p>
        {launcher.hasModel
          ? <button className="btn btn-primary" disabled={transition} onClick={() => launcher.startDaemon().catch(err => notify(err.message, true))}>启动服务</button>
          : <button className="btn btn-primary" onClick={goModels}>前往配置模型</button>}
      </section>
    }
    if (page === "overview") return <Overview admin={admin} httpUrl={httpUrl} onExtensions={() => onNavigate("extensions")} notify={notify} />
    if (page === "timeline") return <Timeline eventVersion={admin.eventVersion} httpUrl={httpUrl} />
    if (panel) return active && <PanelHost key={panel.name} httpUrl={httpUrl} panel={panel} events={admin.panelEvents} connection={admin.connection} notify={notify} />
    return <p className="panel empty-state">{admin.panelsError || (admin.panels ? "此扩展页面当前不可用" : "正在读取扩展页面…")}</p>
  }

  return <div className="settings-window" hidden={!active}>
    <aside className="settings-sidebar">
      <header className="settings-sidebar-head">
        <button className="back-to-chat" onClick={close} ref={back}><ArrowLeft size={16} />返回聊天</button>
        <h2>设置</h2>
      </header>
      <nav aria-label="设置导航">{groups.map(({ label, items, caption }) => <section key={label}>
        <h3>{label}</h3>
        {items.map(item => <button key={item.id} aria-current={page === item.id ? "page" : undefined}
          onClick={() => onNavigate(item.id)}>{item.icon}{item.label}</button>)}
        {caption && <p>{caption}</p>}
      </section>)}</nav>
      <select className="compact-settings-nav" aria-label="设置页面" value={page} onChange={e => onNavigate(e.target.value as SettingsPage)}>
        {groups.map(({ label, items, caption }) => <optgroup label={label} key={label}>
          {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          {caption && <option disabled>{caption}</option>}
        </optgroup>)}
        {page.startsWith("p/") && !panel && <option value={page}>扩展页面</option>}
      </select>
    </aside>
    <main className="settings-detail">
      {configPage && <ConfigHeader page={configPage} editor={editor} running={configRunning} />}
      <div className="settings-scroll" ref={scroll}><div className="settings-content">
        <div hidden={page !== "general"}>
          {presence?.mode === "stage" && <General visible={active && page === "general"} launcher={launcher} presence={presence} goModels={goModels} notify={notify} />}
        </div>
        {page === "appearance" && <Appearance theme={theme} layout={layout} />}
        {page === "avatar" && <Avatar launcher={launcher} presence={presence} notify={notify} />}
        {page === "glance" && (window.sofiaLauncher
          ? <ScreenGlance api={window.sofiaLauncher} notify={notify} />
          : <div className="app-preferences"><h1>屏幕监控</h1><p className="muted">请在 Sofia 桌面应用中使用屏幕监控。</p></div>)}
        <div hidden={!configPage}>
          <ConfigCenter page={configPage} onNavigate={onNavigate} editor={editor} running={configRunning} notify={notify} />
        </div>
        {presence?.mode === "stage" && runtimeContent()}
      </div></div>
      {toast && <div className={`settings-toast${toast.error ? " bad" : ""}`} role={toast.error ? "alert" : "status"}>
        {toast.error ? <CircleAlert size={16} /> : <Check size={16} />}{toast.message}
        <button aria-label="关闭提示" onClick={() => setToast(null)}><X size={14} /></button>
      </div>}
    </main>
  </div>
}
