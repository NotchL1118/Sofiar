import { useEffect, useState } from "react"
import { Eye, LockKeyhole, ScanEye, X } from "lucide-react"
import { SegmentedControl, Select, Switch } from "@sofia/panel/react"
import { useGlanceState } from "./useGlance"
import type { GlanceApp, GlanceEvent, GlanceSettings, SofiaLauncherAPI } from "./useLauncher"

const intervals = [5, 10, 15, 30, 60]
const permissionText = {
  granted: "已授权",
  denied: "未授权",
  "not-determined": "尚未请求",
  restricted: "受系统限制",
  unknown: "无法确认",
}

function timeOf(at: number) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
}

function LastGlance({ glance }: { glance: GlanceEvent | undefined }) {
  if (!glance) return <div className="glance-shot glance-empty"><ScanEye size={22} /><span>还没有看过</span></div>
  if (glance.blocked) return <div className="glance-shot glance-empty"><LockKeyhole size={22} />
    <span>{timeOf(glance.at)} 前台是「{glance.app}」，在不看名单里，没有截图</span></div>
  return <figure className="glance-shot">
    <img src={glance.image} alt="最近一次看到的屏幕" />
    <figcaption><strong>{glance.app || "未知应用"}</strong>{glance.title && <span>{glance.title}</span>}
      <time>{timeOf(glance.at)}</time></figcaption>
  </figure>
}

export function ScreenGlance({ api, notify }: { api: SofiaLauncherAPI; notify: (message: string, error?: boolean) => void }) {
  const state = useGlanceState(api)
  const [running, setRunning] = useState<GlanceApp[]>([])
  const [preview, setPreview] = useState<GlanceEvent>()
  const [looking, setLooking] = useState(false)
  const report = (error: Error) => notify(error.message, true)
  useEffect(() => api.onGlance(setPreview), [api])
  useEffect(() => {
    // Apps come and go; refresh the list whenever the window regains focus.
    const load = () => { void api.listRunningApps().then(setRunning) }
    load()
    window.addEventListener("focus", load)
    return () => window.removeEventListener("focus", load)
  }, [api])
  if (!state) return null
  const { settings, permission, helper } = state
  const update = (patch: Partial<GlanceSettings>) => { void api.setGlanceSettings(patch).catch(report) }
  const blocked = new Set(settings.blockedApps.map(app => app.bundleId))
  const candidates = running.filter(app => !blocked.has(app.bundleId))
  async function look() {
    setLooking(true)
    try { setPreview(await api.previewGlance()) } catch (error) { report(error as Error) } finally { setLooking(false) }
  }
  const last = preview ?? state.lastGlance
  const granted = permission === "granted"

  return <div className="app-preferences glance-page">
    <h1>屏幕监控</h1>
    <p className="glance-lede">开启后，Sofia 会定时看一眼鼠标所在的屏幕，知道你在忙什么。你也可以让她现在就看，她自己好奇时也会看。看过的画面会作为她的记忆永久留在时间线里。</p>

    <section><h2>监控</h2><div className="panel">
      <div className="preference-row"><div><strong>让 Sofia 看我的屏幕</strong>
        <p>{settings.enabled ? (state.connected ? "正在陪着你" : "等待后台服务连接") : "关闭时她完全看不到你的屏幕"}</p></div>
        <Switch label="让 Sofia 看我的屏幕" checked={settings.enabled} onChange={enabled => update({ enabled })} />
      </div>
      <div className="preference-row"><div><strong>屏幕录制权限</strong>
        <p>{granted ? "macOS 已允许 Sofia 截取屏幕" : "需要在「系统设置 › 隐私与安全性 › 屏幕与系统录音」中允许 Sofia，授权后重启应用"}</p></div>
        {granted
          ? <span className="badge"><i className="dot green" />{permissionText[permission]}</span>
          : permission === "not-determined"
            ? <button className="btn" disabled={!helper || looking} onClick={look}>请求授权</button>
            : <button className="btn" onClick={() => api.openScreenPermission().catch(report)}>前往授权</button>}
      </div>
      {!helper && <p className="service-error" role="alert">缺少前台应用识别组件，无法判断不看名单，屏幕监控暂不可用。请重新构建桌面应用。</p>}
      <fieldset className="preference-row" disabled={!settings.enabled}><div><strong>自动看一眼的间隔</strong>
        <p>锁屏、离开电脑或专注勿扰时会跳过</p></div>
        <SegmentedControl label="自动看一眼的间隔" value={String(settings.intervalMinutes)}
          options={intervals.map(n => ({ value: String(n), label: n < 60 ? `${n} 分钟` : "1 小时" }))}
          onChange={value => update({ intervalMinutes: Number(value) })} />
      </fieldset>
    </div></section>

    <section><h2>不看这些应用</h2><div className="panel">
      <div className="preference-row glance-blocklist">
        {settings.blockedApps.length
          ? <ul aria-label="不看的应用">{settings.blockedApps.map(app => <li key={app.bundleId}>
            <span title={app.bundleId}>{app.app}</span>
            <button type="button" aria-label={`移除 ${app.app}`}
              onClick={() => update({ blockedApps: settings.blockedApps.filter(item => item.bundleId !== app.bundleId) })}><X size={12} /></button>
          </li>)}</ul>
          : <p>还没有。密码管理器、网银、私密聊天等适合放在这里。</p>}
        <Select label="添加应用" value="" placeholder="添加正在运行的应用…"
            options={candidates.map(app => ({ value: app.bundleId, label: app.app }))}
            onChange={bundleId => {
              const app = running.find(item => item.bundleId === bundleId)
              if (app) update({ blockedApps: [...settings.blockedApps, app] })
            }} />
      </div>
      <p className="glance-footnote">这些应用在最前面时不会截图。它们如果只是在后面露出一角，仍可能出现在画面里。</p>
    </div></section>

    <section><h2>她最近看到的</h2><div className="panel">
      <LastGlance glance={last} />
      <div className="preference-row service-actions">
        <span className="glance-footnote">试看只给你自己看，不会发给 Sofia</span>
        <button className="btn" disabled={!helper || looking} onClick={look}><Eye size={14} />{looking ? "正在看…" : "试看一眼"}</button>
      </div>
    </div></section>
  </div>
}
