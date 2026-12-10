import { Check, Circle, FileJson, LoaderCircle, RotateCcw, Save } from "lucide-react"
import ExtensionsPage from "./ExtensionsPage"
import Kernel from "./Kernel"
import Models from "./Models"
import Providers from "./Providers"
import Secrets, { type SecretActions } from "./Secrets"
import { Section } from "./Fields"
import type { ConfigEditor } from "./useConfigEditor"
import "./config.css"

const titles = { providers: "供应商", models: "模型", extensions: "扩展", secrets: "密钥", advanced: "高级" }
const sectionNames = new Map(Object.entries({ model: "主对话模型", providers: "供应商", extensions: "扩展", kernel: "高级参数" }))
export type ConfigPage = keyof typeof titles

export function ConfigHeader({ page, editor, running }: { page: ConfigPage; editor: ConfigEditor; running: boolean }) {
  const { dirty, invalid, busy, changes, save, discard, error, saveError, invalidFields } = editor
  const ready = editor.base && editor.catalog
  const disabled = !dirty || invalid || !!busy
  return <header className="cfg-header">
    <div className="page-head">
      <div><h1>{titles[page]}</h1>
        {ready && <p className="page-caption cfg-save-state">{dirty ? <Circle size={11} fill="currentColor" /> : <Check size={15} />}
          <span>{dirty ? "有未保存的修改" : "已保存"}</span>{changes.length > 0 && <small>{changes.map(key => sectionNames.get(key) ?? key).join(" · ")}</small>}</p>}
      </div>
      {ready && <div className="cfg-actions">
        <button className="btn cfg-ghost" disabled={!dirty || !!busy} onClick={discard}><RotateCcw size={14} />放弃修改</button>
        {running && <button className="btn" disabled={disabled} onClick={() => void save(false)}>{busy === "save" ? "保存中…" : "仅保存（重启生效）"}</button>}
        <button className="btn btn-primary" disabled={disabled || (running && !editor.draft?.model)}
          title={running && !editor.draft?.model ? "启动后台服务需要主对话模型" : undefined} onClick={() => void save(running)}>
          {busy ? <LoaderCircle size={15} className="cfg-spin" /> : <Save size={15} />}
          {busy === "restart" ? "正在重启…" : busy === "save" ? "保存中…" : running ? "保存并重启服务" : "保存配置"}
        </button>
      </div>}
    </div>
    {ready && error && <p className="error-box" role="alert">{error}</p>}
    {saveError && <p className="error-box" role="alert">{saveError}</p>}
    {invalidFields.size > 0 && <p className="error-box" role="alert">扩展配置有无效字段，请在「扩展」中修正或放弃修改。</p>}
  </header>
}

export default function ConfigCenter({ page, onNavigate, editor, running, notify }: {
  page: ConfigPage | undefined
  onNavigate: (page: ConfigPage) => void
  editor: ConfigEditor
  running: boolean
  notify: (message: string, error?: boolean) => void
}) {
  const { draft, catalog, info, secrets, setSecrets, refreshSecrets, writeSecrets, change, invalidFields, revision, reportInvalid } = editor
  const goProviders = () => onNavigate("providers")
  const secretActions: SecretActions = {
    refreshSecrets, writeSecrets, notify,
    onStored: key => setSecrets(current => ({ ...current, keys: [...current.keys.filter(item => item.name !== key.name), key] })),
  }
  if (editor.loadError) return <div className="panel cfg-inset" role="alert"><p>{editor.loadError}</p><button className="btn" onClick={editor.retry}>重新加载</button></div>
  if (!editor.base || !catalog) return <div className="panel empty-state">正在读取配置…</div>
  return <div className="cfg-page">
    {editor.extensionError && <div className="error-box" role="alert">读取扩展信息失败 · {editor.extensionError} <button className="btn" onClick={editor.retry}>重试</button></div>}
    <fieldset className="cfg-content" disabled={!!editor.busy}>
      {draft && <div hidden={page !== "extensions"}><ExtensionsPage key={revision} config={draft} onChange={change} catalog={catalog} info={info} running={running}
        providerSecrets={secrets.providers} secretKeys={secrets.keys} secretActions={secretActions} goProviders={goProviders} reportInvalid={reportInvalid} /></div>}
      {draft && page === "providers" && <Providers config={draft} onChange={change} catalog={catalog} info={info} providerSecrets={secrets.providers} {...secretActions} />}
      {draft && page === "models" && <Models config={draft} onChange={change} catalog={catalog} info={info} providerSecrets={secrets.providers} goProviders={goProviders} />}
      {page === "secrets" && <Secrets keys={secrets.keys} {...secretActions} />}
      {page === "advanced" && <div className="cfg-stack">
        {draft && <Kernel catalog={catalog} config={draft} onChange={change} providerSecrets={secrets.providers} />}
        <Section title="config.json" action={<button className="btn" disabled={!draft || invalidFields.size > 0} onClick={() => draft && change(draft)}><FileJson size={14} />格式化 JSON</button>}>
          <div className="cfg-inset"><textarea className="cfg-raw" aria-label="config.json 原始 JSON" value={editor.raw} spellCheck={false} aria-invalid={!!editor.error}
            disabled={invalidFields.size > 0} onChange={e => editor.editRaw(e.target.value)} /></div></Section>
      </div>}
      {!draft && page !== "advanced" && <button className="btn" onClick={() => onNavigate("advanced")}>检查原始 JSON</button>}
    </fieldset>
  </div>
}
