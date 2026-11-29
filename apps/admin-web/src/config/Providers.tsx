import { useState } from "react"
import { KeyRound, Plus } from "lucide-react"
import { write } from "../api"
import { Dialog, Input, Select, optionsFrom } from "../ui/controls"
import { Combobox } from "../ui/Picker"
import { Field, NumberField, Remove, Section } from "./Fields"
import { providerModels, providerUsage, renameProvider, updateField, without, type Catalog, type EditorProps, type ExtensionInfo, type Model, type Provider, type ProviderSecret, type SecretsStatus } from "./model"

type Action = { kind: "builtin" | "custom" } | { kind: "secret"; name: string } | { kind: "remove"; name: string }
interface Props extends EditorProps {
  catalog: Catalog; info: ExtensionInfo[]; providerSecrets: Record<string, ProviderSecret>
  refreshSecrets: () => Promise<SecretsStatus>; notify: (message: string, error?: boolean) => void
}

function ProviderDialog({ action, available, providerSecrets, unavailable, close, saveKey, addCustom, removeProvider }: {
  action: Action
  available: Catalog["builtinProviders"]
  providerSecrets: Record<string, ProviderSecret>
  unavailable: (name: string) => boolean
  close: () => void
  saveKey: (name: string, value: string, isBuiltinAdd: boolean) => Promise<void>
  addCustom: (name: string, value: string) => Promise<void>
  removeProvider: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(action.kind === "secret" || action.kind === "remove" ? action.name : "")
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  if (action.kind === "remove") {
    const confirmRemove = async () => {
      setBusy(true)
      try { await removeProvider(action.name); close() }
      catch { setError("移除供应商密钥失败，请检查 Daemon 连接与文件权限") }
      finally { setBusy(false) }
    }
    return <Dialog title={`移除供应商 ${action.name}？`} description="该供应商及其保存在 secrets.json 中的 API Key 将一并删除。" close={close} busy={busy}>
      {error && <div role="alert" className="error-box">{error}</div>}
      <div className="dialog-actions">
        <button className="btn" disabled={busy} onClick={close}>取消</button>
        <button className="btn btn-primary" disabled={busy} onClick={confirmRemove}>{busy ? "移除中…" : "确认移除"}</button>
      </div>
    </Dialog>
  }

  const cleanName = name.trim()
  const detectedEnv = cleanName ? providerSecrets[cleanName]?.env : undefined
  const keyOptional = action.kind === "custom" || Boolean(detectedEnv)
  const canSubmit = !busy && Boolean(cleanName) && (action.kind !== "custom" || !unavailable(cleanName)) && (keyOptional || Boolean(value))
  const title = action.kind === "secret"
    ? `${providerSecrets[action.name]?.inFile ? "更换" : "设置"} ${action.name} 的 API Key`
    : action.kind === "builtin" ? "添加内置供应商" : "添加自定义供应商"

  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    try {
      if (action.kind === "custom") await addCustom(cleanName, value)
      else await saveKey(cleanName, value, action.kind === "builtin")
      close()
    } catch {
      setError("密钥写入失败，请检查 Daemon 连接与文件权限")
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={title} close={close} busy={busy}>
    {action.kind === "builtin" && <Field label="内置供应商"><Combobox label="内置供应商" placeholder="搜索内置供应商" custom={false}
      items={available} value={name} onChange={setName} /></Field>}
    {action.kind === "custom" && <Field label="供应商名称" hint={cleanName && unavailable(cleanName) ? "该供应商名称已存在或与内置名称冲突。" : undefined}>
      <Input disabled={busy} value={name} onChange={e => setName(e.target.value)} placeholder="例如 ollama 或 my-proxy" />
    </Field>}
    <Field label={keyOptional ? "API Key（可选）" : "API Key"} hint={
      action.kind === "custom"
        ? "密钥独立保存在 secrets.json（权限 0600）；本地免鉴权服务（如 Ollama）可留空。"
        : detectedEnv
          ? `已检测到环境变量 ${detectedEnv}；留空将直接使用环境变量，填写则保存在 secrets.json 中优先使用。`
          : "密钥独立保存在 secrets.json（权限 0600），不会写入 config.json；重启 Daemon 后生效。"
    }>
      <Input type="password" autoComplete="new-password" disabled={busy} value={value} onChange={e => setValue(e.target.value)}
        placeholder={action.kind === "custom" ? "输入 API Key，免密钥服务可留空" : "输入 API Key"} />
    </Field>
    {error && <div role="alert" className="error-box">{error}</div>}
    <div className="dialog-actions"><button className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn btn-primary" disabled={!canSubmit} onClick={submit}>
        {busy ? "保存中…" : action.kind === "secret" ? "保存密钥" : "添加供应商"}
      </button></div>
  </Dialog>
}

export default function Providers({ config, onChange, catalog, info, providerSecrets, refreshSecrets, notify }: Props) {
  const [action, setAction] = useState<Action>()
  const providers = config.providers ?? {}
  const builtinById = new Map(catalog.builtinProviders.map(item => [item.id, item]))
  const usage = providerUsage(config, catalog, info)
  const storedBuiltinIds = Object.entries(providerSecrets)
    .filter(([id, state]) => state.inFile && builtinById.has(id))
    .map(([id]) => id)
  const names = [...new Set([
    ...Object.keys(providers),
    ...storedBuiltinIds,
    ...[...usage.keys()].filter(name => builtinById.has(name)),
  ])]
  const shownSet = new Set(names)
  const available = catalog.builtinProviders.filter(item => !shownSet.has(item.id))
  const unavailable = (name: string) => Object.hasOwn(providers, name) || builtinById.has(name)
  const set = (name: string, def: Provider) => onChange({ ...config, providers: { ...providers, [name]: def } })
  const dropFromConfig = (name: string) => {
    if (!Object.hasOwn(providers, name)) return
    const next = without(providers, name)
    onChange(Object.keys(next).length ? { ...config, providers: next } : without(config, "providers"))
  }

  return <div className="cfg-stack">
    <Section title="供应商设置" note="每个供应商独立对应一把 API Key（加密权限存放于 secrets.json）；配置后即可在「模型设置」中选用其模型。" action={<div className="cfg-actions">
      <button className="btn btn-primary" disabled={!available.length} onClick={() => setAction({ kind: "builtin" })}><Plus size={14} />添加内置供应商</button>
      <button className="btn" onClick={() => setAction({ kind: "custom" })}><Plus size={14} />添加自定义供应商</button>
    </div>}>
      {!names.length && <p className="empty-state">尚未配置供应商</p>}
      {names.map(name => {
        const configured = Object.hasOwn(providers, name)
        const def = configured ? providers[name]! : {}
        const builtinInfo = builtinById.get(name)
        const builtin = Boolean(builtinInfo)
        const auth = providerSecrets[name]
        const hasKey = Boolean(auth?.inFile || auth?.env)
        const users = usage.get(name)
        return <article className="cfg-card-row" key={name}>
          <div className="cfg-subheading">
            <div className="cfg-title">
              <h3>{builtinInfo ? builtinInfo.name : name}</h3>
              {builtinInfo && builtinInfo.name.toLowerCase() !== name && <code className="cfg-id">{name}</code>}
              <span className="badge">{builtin ? "内置" : `自定义 (${def.api})`}</span>
              <small className="muted">{providerModels(config, catalog, name).length} 个可用模型</small>
            </div>
            <div className="cfg-actions">
              <span className={"badge " + (hasKey ? "cfg-good" : "")}>
                {auth?.inFile ? "API Key 已配置" : auth?.env ? `环境变量 · ${auth.env}` : builtin ? "未设置 API Key" : "免密钥"}
              </span>
              <button className="btn" onClick={() => setAction({ kind: "secret", name })}>
                <KeyRound size={14} />{auth?.inFile ? "更换 API Key" : "设置 API Key"}
              </button>
              {(configured || auth?.inFile) && <Remove
                label={users?.size ? `正在被 ${[...users].join("、")} 使用，无法移除` : "移除供应商 " + name}
                disabled={!!users?.size}
                onClick={() => auth?.inFile ? setAction({ kind: "remove", name }) : dropFromConfig(name)}
              />}
            </div>
          </div>
          {users && <div className="cfg-actions"><small className="muted">使用中</small>{[...users].map(label => <span className="badge cfg-good" key={label}>{label}</span>)}</div>}
          {!builtin && <CustomProvider name={name} def={def} catalog={catalog} unavailable={unavailable}
            onRename={async to => {
              const next = renameProvider(config, name, to)
              if (auth?.inFile) {
                await write("/api/secrets", { renameProvider: { from: name, to } })
                try { await refreshSecrets() } catch { /* ignore status refresh error */ }
              }
              onChange(next)
            }}
            onChange={next => set(name, next)} />}
        </article>
      })}
    </Section>
    {action && <ProviderDialog action={action} available={available} providerSecrets={providerSecrets} unavailable={unavailable}
      close={() => setAction(undefined)}
      saveKey={async (name, value, isBuiltinAdd) => {
        if (value) {
          await write("/api/secrets", { providers: { [name]: value } })
          try { await refreshSecrets(); notify("API Key 已保存，重启 Daemon 后生效") }
          catch { notify("API Key 已写入，暂时无法刷新状态", true) }
        } else if (isBuiltinAdd && !Object.hasOwn(providers, name)) {
          set(name, {})
        }
      }}
      addCustom={async (name, value) => {
        if (value) {
          await write("/api/secrets", { providers: { [name]: value } })
          try { await refreshSecrets() } catch { /* status will refresh on save */ }
        }
        set(name, { api: catalog.supportedApis[0], baseUrl: "", models: [] })
        if (value) notify("自定义供应商密钥已写入，请补充 baseUrl 与模型后保存配置")
      }}
      removeProvider={async name => {
        await write("/api/secrets", { providers: { [name]: "" } })
        dropFromConfig(name)
        try { await refreshSecrets(); notify(`已移除供应商 ${name}`) }
        catch { notify("密钥已移除，暂时无法刷新状态", true) }
      }} />}
  </div>
}

function CustomProvider({ name, def, catalog, unavailable, onRename, onChange }: {
  name: string; def: Provider; catalog: Catalog; unavailable: (value: string) => boolean
  onRename: (value: string) => Promise<void>; onChange: (next: Provider) => void
}) {
  const [nextName, setNextName] = useState(name)
  const [error, setError] = useState("")
  const models = def.models ?? []
  function setModel(index: number, next: Model) { onChange({ ...def, models: models.map((model, i) => i === index ? next : model) }) }
  return <>
    <div className="cfg-inline-form">
      <Field label="供应商名称"><Input value={nextName} onChange={(e) => { setNextName(e.target.value); setError("") }} /></Field>
      <button className="btn" disabled={!nextName.trim() || unavailable(nextName.trim())} onClick={() => {
        void onRename(nextName.trim()).catch(cause => setError(cause instanceof Error ? cause.message : String(cause)))
      }}>重命名</button>
    </div>
    {error && <p role="alert" className="cfg-error">{error}</p>}
    <div className="cfg-grid">
      <Field label="API 协议"><Select label="API 协议" value={def.api ?? ""} options={optionsFrom(catalog.supportedApis)} onChange={api => onChange({ ...def, api })} /></Field>
      <Field label="baseUrl"><Input value={def.baseUrl ?? ""} onChange={(e) => onChange({ ...def, baseUrl: e.target.value })} placeholder="https://example.com/v1" /></Field>
    </div>
    <div className="cfg-subheading"><h3>模型列表</h3><button className="btn" onClick={() => onChange({ ...def, models: [...models, { id: "" }] })}><Plus size={14} />添加模型</button></div>
    {models.map((model, index) => <div className="cfg-model-row" key={index}>
      <Field label="Model ID"><Input value={model.id} onChange={(e) => setModel(index, { ...model, id: e.target.value })} /></Field>
      <NumberField label="上下文窗口" unit="tokens" value={model.contextWindow} min={1} onChange={(n) => setModel(index, updateField(model, "contextWindow", n))} />
      <NumberField label="最大输出" unit="tokens" value={model.maxTokens} min={1} onChange={(n) => setModel(index, updateField(model, "maxTokens", n))} />
      <Remove label={"移除模型 " + (model.id || index + 1)} onClick={() => onChange({ ...def, models: models.filter((_, i) => i !== index) })} />
    </div>)}
  </>
}
