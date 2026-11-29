import { useState } from "react"
import { Boxes, Braces, Check, Circle, Cpu, FileJson, KeyRound, LoaderCircle, RotateCcw, Save, SlidersHorizontal } from "lucide-react"
import ExtensionsPage from "./ExtensionsPage"
import Kernel from "./Kernel"
import Models from "./Models"
import Providers from "./Providers"
import Secrets from "./Secrets"
import { Section } from "./Fields"
import { useConfigEditor, type ConfigEditor } from "./useConfigEditor"
import "./config.css"

const tabs = [
  { key: "providers", label: "供应商设置", icon: Boxes },
  { key: "models", label: "模型设置", icon: Cpu },
  { key: "kernel", label: "内核与压缩预算", icon: SlidersHorizontal },
  { key: "secrets", label: "密钥管理", icon: KeyRound },
  { key: "raw", label: "原始 JSON", icon: Braces },
] as const
type Tab = typeof tabs[number]["key"]

function SaveBar({ editor }: { editor: ConfigEditor }) {
  const { dirty, invalid, busy, changes, save, discard } = editor
  return <div className="cfg-save-bar">
    <div className="cfg-save-state">{dirty ? <Circle size={11} fill="currentColor" /> : <Check size={15} />}
      <span>{dirty ? "有未保存的修改" : "配置已同步"}</span>{changes.length > 0 && <small>{changes.join(" · ")}</small>}</div>
    <div className="cfg-actions"><button className="btn cfg-ghost" disabled={!dirty || !!busy} onClick={discard}><RotateCcw size={14} />放弃修改</button>
      <button className="btn" disabled={!dirty || invalid || !!busy} onClick={() => void save(false)}>{busy === "save" ? "保存中…" : "仅保存配置"}</button>
      <button className="btn btn-primary" disabled={!dirty || invalid || !!busy} onClick={() => void save(true)}>
        {busy === "restart" ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}{busy === "restart" ? "保存并重新连接…" : "保存并重启 Daemon"}</button>
    </div>
  </div>
}

// Both sidebar routes keep the same draft and the same pending field validation.
export default function ConfigCenter({ page, ...props }: Parameters<typeof useConfigEditor>[0] & { page: "config" | "extensions" }) {
  const editor = useConfigEditor(props)
  const { draft, catalog, info, secrets, setSecrets, refreshSecrets, change, invalidFields, revision, reportInvalid } = editor
  const [tab, setTab] = useState<Tab>("providers")
  const goTab = (next: Tab) => { setTab(next); if (page !== "config") location.hash = "/config" }
  const goProviders = () => goTab("providers")
  if (editor.loadError) return <div className="panel cfg-inset" role="alert"><p>{editor.loadError}</p><button className="btn" onClick={editor.retry}>重新加载</button></div>
  if (!editor.base || !catalog) return <div className="panel empty-state">正在读取配置…</div>
  return <div className="cfg-page">
    {page === "config" && <><header className="page-head"><div><h1>配置中心</h1><p>配置模型连接、密钥与 Daemon 运行参数。</p></div></header>
      <nav className="cfg-tabs" aria-label="配置分类">{tabs.map(({ key, label, icon: Icon }) =>
        <button key={key} aria-current={key === tab ? "page" : undefined} onClick={() => setTab(key)}><Icon size={15} />{label}</button>)}</nav></>}
    <fieldset className="cfg-content" disabled={!!editor.busy}>
      {draft && <div hidden={page !== "extensions"}><ExtensionsPage key={revision} config={draft} onChange={change} catalog={catalog} info={info} providerSecrets={secrets.providers} goProviders={goProviders} reportInvalid={reportInvalid} /></div>}
      {page === "extensions" && !draft && <header className="page-head"><h1>扩展管理</h1></header>}
      {page === "config" && <>
        {draft && tab === "providers" && <Providers config={draft} onChange={change} catalog={catalog} info={info} providerSecrets={secrets.providers} refreshSecrets={refreshSecrets} notify={props.notify} />}
        {draft && tab === "models" && <Models config={draft} onChange={change} catalog={catalog} info={info} providerSecrets={secrets.providers} goProviders={goProviders} />}
        {draft && tab === "kernel" && <Kernel catalog={catalog} config={draft} onChange={change} providerSecrets={secrets.providers} />}
        {tab === "secrets" && <Secrets keys={secrets.keys} onKeys={keys => setSecrets({ ...secrets, keys })} refreshSecrets={refreshSecrets} notify={props.notify} />}
        {tab === "raw" && <Section title="config.json" action={<button className="btn" disabled={!draft || invalidFields.size > 0} onClick={() => draft && change(draft)}><FileJson size={14} />格式化 JSON</button>}>
          <div className="cfg-inset"><textarea className="cfg-raw" aria-label="config.json 原始 JSON" value={editor.raw} spellCheck={false} aria-invalid={!!editor.error}
            disabled={invalidFields.size > 0} onChange={e => editor.editRaw(e.target.value)} /></div></Section>}
      </>}
      {!draft && (page === "extensions" || tab !== "raw") && <button className="btn" onClick={() => goTab("raw")}>检查原始 JSON</button>}
    </fieldset>
    {editor.error && <p className="error-box" role="alert">{editor.error}</p>}
    {editor.saveError && <p className="error-box" role="alert">{editor.saveError}</p>}
    {invalidFields.size > 0 && <p role="alert" className="error-box">扩展配置有无效字段，请在扩展管理中修正或放弃修改。</p>}
    <SaveBar editor={editor} />
  </div>
}
