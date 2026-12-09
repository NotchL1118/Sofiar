import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronRight, FolderOpen, Terminal } from "lucide-react"
import { SegmentedControl, Switch } from "@sofia/panel/react"
import type { useStageLayout, useTheme } from "./preferences"
import type { Launcher } from "./useLauncher"

export interface AppearanceProps {
  theme: ReturnType<typeof useTheme>
  layout: ReturnType<typeof useStageLayout>
}

export function Appearance({ theme, layout }: AppearanceProps) {
  return <div className="app-preferences">
    <h1>外观</h1>
    <section><h2>界面</h2><div className="panel preference-row">
      <span>界面主题</span>
      <SegmentedControl label="界面主题" value={theme.theme} onChange={theme.setTheme} options={[
        { value: "system", label: "跟随系统" }, { value: "light", label: "浅色" }, { value: "dark", label: "深色" },
      ]} />
    </div></section>
    <section><h2>陪伴舞台</h2><div className="panel">
      <div className="preference-row"><span>舞台位置</span>
        <SegmentedControl label="舞台位置" value={layout.stageSide} onChange={layout.setStageSide}
          options={[{ value: "left", label: "左侧" }, { value: "right", label: "右侧" }]} />
      </div>
      <div className="preference-row"><span>展开陪伴舞台</span>
        <Switch label="展开陪伴舞台" checked={!layout.collapsed} onChange={layout.toggle} />
      </div>
    </div></section>
  </div>
}

const statusNames = { running: "运行中", stopped: "未启动", starting: "启动中", stopping: "停止中", error: "异常" }

function ServiceTerminal({ open, visible, toggle, onLogs, notify }: {
  open: boolean
  visible: boolean
  toggle: () => void
  onLogs: Launcher["onLogs"]
  notify: (message: string, error?: boolean) => void
}) {
  const [lines, setLines] = useState<{ id: number; text: string }[]>([])
  const [follow, setFollow] = useState(true)
  const output = useRef<HTMLDivElement>(null)
  useEffect(() => onLogs(batch => setLines(previous => {
    const first = (previous.at(-1)?.id ?? 0) + 1
    return [...previous, ...batch.map((text, i) => ({ id: first + i, text }))].slice(-300)
  })), [onLogs])
  useLayoutEffect(() => {
    if (visible && open && follow && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [lines, visible, open, follow])
  function copy() {
    void navigator.clipboard.writeText(lines.map(line => line.text).join("\n"))
      .then(() => notify("已复制服务日志"), err => notify(err.message, true))
  }
  return <div className="service-terminal">
    <div className="service-terminal-head">
      <button className="service-terminal-toggle" aria-expanded={open} aria-controls="service-output" onClick={toggle}>
        <ChevronRight size={14} /><Terminal size={15} />服务日志
      </button>
      {open && <div className="service-terminal-actions">
        <button disabled={follow} onClick={() => setFollow(true)}>{follow ? "已锁定最新" : "滚到底部"}</button>
        <button disabled={!lines.length} onClick={copy}>复制</button>
        <button disabled={!lines.length} title="仅清空当前显示，不影响日志文件" onClick={() => { setLines([]); setFollow(true) }}>清空视图</button>
      </div>}
    </div>
    <div className="service-terminal-output" id="service-output" role="log" aria-label="服务日志" aria-live="off" tabIndex={0} ref={output} hidden={!open}
      onScroll={({ currentTarget: el }) => {
        if (visible && open) setFollow(el.scrollHeight - el.clientHeight - el.scrollTop <= 8)
      }}>
      {!lines.length && <div className="service-terminal-empty">暂无日志</div>}
      {lines.map(({ id, text }) => {
        const parts = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} )(\[[^\]]+\] (?:(WARN|ERROR)\b)?.*)$/.exec(text)
        return <div key={id} data-level={parts?.[3]}>{parts ? <><time>{parts[1]}</time>{parts[2]}</> : text}</div>
      })}
    </div>
  </div>
}

export function General({ visible, launcher, goModels, notify }: {
  visible: boolean
  launcher: Launcher | null
  goModels: () => void
  notify: (message: string, error?: boolean) => void
}) {
  const failed = launcher?.status === "error" || !!launcher?.configError
  const [terminalOpen, setTerminalOpen] = useState(failed)
  useEffect(() => { if (failed) setTerminalOpen(true) }, [failed])
  if (!launcher) return <div className="app-preferences"><h1>常规</h1><p className="muted">请在 Sofia 桌面应用中管理后台服务和启动偏好。</p></div>
  const { status, configError, error, hasModel } = launcher
  const report = (err: Error) => notify(err.message, true)
  function startOrRestart(action: () => Promise<void>) {
    setTerminalOpen(true)
    void action().catch(report)
  }
  return <div className="app-preferences">
    <h1>常规</h1>
    <section><h2>后台服务</h2><div className="panel">
      <div className="preference-row"><div>{launcher.mode === "managed"
        ? <><strong>应用托管</strong><p>由当前应用管理启停，退出应用时会一并停止</p></>
        : <><strong>外部服务</strong><p>已连接到外部启动的服务，退出应用不会停止它</p></>}
        {status === "running" && launcher.pid && <p>PID {launcher.pid}</p>}
      </div><span className="badge"><i className={`dot ${status === "running" ? "green" : status === "error" ? "red" : ""}`} />{statusNames[status]}</span></div>
      {(configError || error) && <p className="service-error" role="alert">{configError || error}</p>}
      {(status === "stopped" || status === "error") && <div className="preference-row service-actions">
        {!hasModel && <button className="inline-action" onClick={goModels}>前往配置主对话模型</button>}
        <button className="btn" disabled={!hasModel} onClick={() => startOrRestart(launcher.startDaemon)}>启动服务</button>
      </div>}
      {status === "running" && <div className="preference-row service-actions">
        {launcher.mode === "managed" && <button className="btn" onClick={() => launcher.stopDaemon().catch(report)}>停止服务</button>}
        <button className="btn" onClick={() => startOrRestart(launcher.restartDaemon)}>重启服务</button>
      </div>}
      <ServiceTerminal open={terminalOpen} visible={visible} toggle={() => setTerminalOpen(!terminalOpen)} onLogs={launcher.onLogs} notify={notify} />
    </div></section>
    <section><h2>启动偏好</h2><div className="panel preference-row">
      <span>打开应用时自动启动后台服务</span>
      <Switch label="打开应用时自动启动后台服务" checked={launcher.autoStart} onChange={checked => launcher.setAutoStart(checked).catch(report)} />
    </div></section>
    <section><h2>数据目录</h2><div className="panel">
      <div className="preference-row"><div><strong>数据存储位置</strong><p>存放对话记录、记忆与配置文件（SOFIA_HOME）</p><p><code>{launcher.home}</code></p></div>
        <button className="btn" onClick={() => launcher.openHomeDir().catch(report)}><FolderOpen size={14} />在访达中显示</button>
      </div>
    </div></section>
  </div>
}
