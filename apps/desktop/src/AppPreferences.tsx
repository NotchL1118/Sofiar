import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronRight, FolderOpen, Play, RotateCw, Square, Terminal, Upload } from "lucide-react"
import { SegmentedControl, Select, Switch } from "@sofia/panel/react"
import { bubbleDurations, parseOverlayBubbleSeconds, stageLayouts, stageScenes, useOverlayBubbleSeconds, type useStageLayout, type useTheme } from "./preferences"
import type { AvatarChoice, AvatarPatch, DesktopPresence, Launcher } from "./useLauncher"

export interface AppearanceProps {
  theme: ReturnType<typeof useTheme>
  layout: ReturnType<typeof useStageLayout>
  launcher: Launcher | null
  presence: DesktopPresence | null
  notify: (message: string, error?: boolean) => void
}

function AvatarPreferences({ launcher, presence, notify }: {
  launcher: Launcher
  presence: DesktopPresence
  notify: AppearanceProps["notify"]
}) {
  const [avatars, setAvatars] = useState<AvatarChoice[]>([])
  const [overlayBubbleSeconds, setOverlayBubbleSeconds] = useOverlayBubbleSeconds()
  const [importing, setImporting] = useState(false)
  const { listAvatars, importAvatar } = launcher
  const report = (error: Error) => notify(error.message, true)
  useEffect(() => {
    let current = true
    void listAvatars().then(list => { if (current) setAvatars(list) }, err => { if (current) notify(err.message, true) })
    return () => { current = false }
  }, [listAvatars, notify])
  const update = (patch: AvatarPatch) => launcher.updateAvatarState(patch).catch(report)
  async function importModel() {
    setImporting(true)
    try {
      const result = await importAvatar()
      if (result) setAvatars(result.avatars)
    } catch (error) {
      notify(error instanceof Error ? error.message : "导入 VRM 失败", true)
    } finally {
      setImporting(false)
    }
  }
  return <>
    <section><h2>形象模型</h2><div className="panel">
      <div className="preference-row"><span>形象模型</span>
        <div className="avatar-choices">
          <Select label="形象模型" value={presence.avatarId} options={avatars.map(({ id, label }) => ({ value: id, label }))}
            onChange={avatarId => update({ avatarId })} />
          <button className="btn" disabled={importing} onClick={importModel}><Upload size={14} />导入 VRM…</button>
        </div>
        <p className="avatar-credit">内置形象基于 VRoid Studio AvatarSample_A（© pixiv Inc.），13 个骨骼动作采用 CC0 1.0。</p>
      </div>
      <div className="preference-row"><div><strong>视线跟随鼠标</strong><p>Sofia 的眼睛和头会转向鼠标，桌宠模式下跟随整个屏幕</p></div>
        <Switch label="视线跟随鼠标" checked={presence.followPointer} onChange={followPointer => update({ followPointer })} />
      </div>
    </div></section>
    <section><h2>桌宠</h2><div className="panel">
      <div className="preference-row"><span>桌宠尺寸</span>
        <SegmentedControl label="桌宠尺寸" value={presence.overlayScale} onChange={overlayScale => update({ overlayScale })}
          options={[{ value: "sm", label: "小" }, { value: "md", label: "标准" }, { value: "lg", label: "大" }]} />
      </div>
      <div className="preference-row"><span>气泡停留时长</span>
        <SegmentedControl label="气泡停留时长" value={String(overlayBubbleSeconds)}
          options={bubbleDurations.map(seconds => ({ value: String(seconds), label: seconds ? `${seconds} 秒` : "常驻" }))}
          onChange={value => setOverlayBubbleSeconds(parseOverlayBubbleSeconds(value))} />
      </div>
      <div className="preference-row"><div><strong>专注勿扰</strong><p>暂停桌宠气泡与触碰唤醒</p></div>
        <Switch label="专注勿扰" checked={presence.dnd} onChange={dnd => update({ dnd })} />
      </div>
      <div className="preference-row avatar-actions">
        <button className="btn" onClick={() => launcher.resetOverlayPosition().catch(report)}>重置桌宠位置</button>
        <button className="btn btn-primary" onClick={() => launcher.setPresenceMode("overlay").catch(report)}>立即切换至桌宠模式</button>
      </div>
    </div></section>
  </>
}

export function Avatar({ launcher, presence, notify }: Pick<AppearanceProps, "launcher" | "presence" | "notify">) {
  return <div className="app-preferences">
    <h1>形象</h1>
    {launcher && presence
      ? <AvatarPreferences launcher={launcher} presence={presence} notify={notify} />
      : <p className="muted">请在 Sofia 桌面应用中设置形象与桌宠。</p>}
  </div>
}

export function Appearance({ theme, layout }: Pick<AppearanceProps, "theme" | "layout">) {
  return <div className="app-preferences">
    <h1>外观</h1>
    <section><h2>界面</h2><div className="panel preference-row">
      <span>界面主题</span>
      <SegmentedControl label="界面主题" value={theme.theme} onChange={theme.setTheme} options={[
        { value: "system", label: "跟随系统" }, { value: "light", label: "浅色" }, { value: "dark", label: "深色" },
      ]} />
    </div></section>
    <section><h2>陪伴舞台</h2><div className="panel">
      <div className="preference-row"><span>布局</span>
        <SegmentedControl label="布局" value={layout.stageLayout} onChange={layout.setStageLayout} options={stageLayouts} />
      </div>
      <div className="preference-row"><span>场景</span>
        <SegmentedControl label="场景" value={layout.stageScene} onChange={layout.setStageScene} options={stageScenes} />
      </div>
      <fieldset className="preference-row" disabled={layout.narrow}><span>显示舞台</span>
        <Switch label="显示舞台" checked={!layout.collapsed} onChange={layout.toggle} />
      </fieldset>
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

export function General({ visible, launcher, presence, goModels, notify }: {
  visible: boolean
  launcher: Launcher | null
  presence: DesktopPresence | null
  goModels: () => void
  notify: (message: string, error?: boolean) => void
}) {
  const failed = launcher?.status === "error" || !!launcher?.configError
  const [terminalOpen, setTerminalOpen] = useState(failed)
  useEffect(() => { if (failed) setTerminalOpen(true) }, [failed])
  if (!launcher) return <div className="app-preferences"><h1>常规</h1><p className="muted">请在 Sofia 桌面应用中管理后台服务和启动偏好。</p></div>
  const { status, configError, error, hasModel } = launcher
  const report = (err: Error) => notify(err.message, true)
  const update = (patch: AvatarPatch) => launcher.updateAvatarState(patch).catch(report)
  const managed = launcher.mode === "managed"
  const tone = status === "running" ? "green" : status === "error" ? "red" : status === "stopped" ? "" : "amber"
  function startOrRestart(action: () => Promise<void>) {
    setTerminalOpen(true)
    void action().catch(report)
  }
  return <div className="app-preferences">
    <h1>常规</h1>
    <section><h2>后台服务</h2><div className="panel">
      <div className="preference-row service-status">
        <span className={`service-light ${tone}`} aria-hidden="true" />
        <div className="service-info">
          <div className="service-title"><strong>{statusNames[status]}</strong>
            <span className="service-mode">{managed ? "应用托管" : "外部服务"}</span></div>
          <p>{managed ? "由当前应用管理启停，退出应用时会一并停止" : "已连接到外部启动的服务，退出应用不会停止它"}
            {status === "running" && launcher.pid && <> · PID <code>{launcher.pid}</code></>}</p>
        </div>
        <div className="service-controls">
          {(status === "stopped" || status === "error") && <>
            {!hasModel && <button className="inline-action" onClick={goModels}>前往配置主对话模型</button>}
            <button className="btn btn-primary" disabled={!hasModel} onClick={() => startOrRestart(launcher.startDaemon)}><Play size={13} />启动服务</button>
          </>}
          {status === "running" && <>
            {managed && <button className="ghost-action" onClick={() => launcher.stopDaemon().catch(report)}><Square size={12} />停止</button>}
            <button className="ghost-action" onClick={() => startOrRestart(launcher.restartDaemon)}><RotateCw size={13} />重启</button>
          </>}
        </div>
      </div>
      {(configError || error) && <p className="service-error" role="alert">{configError || error}</p>}
      <ServiceTerminal open={terminalOpen} visible={visible} toggle={() => setTerminalOpen(!terminalOpen)} onLogs={launcher.onLogs} notify={notify} />
    </div></section>
    <section><h2>启动与窗口</h2><div className="panel">
      <div className="preference-row"><span>打开应用时自动启动后台服务</span>
        <Switch label="打开应用时自动启动后台服务" checked={launcher.autoStart} onChange={checked => launcher.setAutoStart(checked).catch(report)} />
      </div>
      {presence && <>
        <div className="preference-row"><span>启动时显示</span>
          <SegmentedControl label="启动时显示" value={presence.launchMode} onChange={launchMode => update({ launchMode })}
            options={[{ value: "stage", label: "主窗口" }, { value: "overlay", label: "桌宠" }, { value: "last", label: "上次的模式" }]} />
        </div>
        <div className="preference-row"><span>关闭主窗口时切换为桌宠模式</span>
          <Switch label="关闭主窗口时切换为桌宠模式" checked={presence.closeToOverlay} onChange={closeToOverlay => update({ closeToOverlay })} />
        </div>
        <div className="preference-row"><span>全局唤起快捷键</span>
          <SegmentedControl label="全局唤起快捷键" value={presence.shortcut} onChange={shortcut => update({ shortcut })}
            options={[{ value: "CommandOrControl+Shift+S", label: "⌘⇧S" }, { value: "Alt+Space", label: "⌥Space" }, { value: "", label: "关闭" }]} />
        </div>
      </>}
    </div></section>
    <section><h2>数据目录</h2><div className="panel">
      <div className="preference-row"><div><strong>数据存储位置</strong><p>存放对话记录、记忆与配置文件（SOFIA_HOME）</p><p><code>{launcher.home}</code></p></div>
        <button className="btn" onClick={() => launcher.openHomeDir().catch(report)}><FolderOpen size={14} />在访达中显示</button>
      </div>
    </div></section>
  </div>
}
