import { Plus } from "lucide-react"
import { Select, SegmentedControl, optionsFrom, ModelPicker } from "@sofia/panel/react"
import { Field, Section } from "./Fields"
import { discoverModelFields, extensionDetails, isModelRef, providerChoices, providerModels, setAtPath, thinkingLevels,
  type Catalog, type Config, type EditorProps, type ExtensionInfo, type ModelRef, type ProviderSecret } from "./model"

const thinkingLabels = { minimal: "极简", low: "低", medium: "中", high: "高" }

interface ModelControls { config: Config; catalog: Catalog; providerSecrets?: Record<string, ProviderSecret>; goProviders: () => void }
export function ModelEditor({ config, catalog, providerSecrets, goProviders, value, onChange }: ModelControls & {
  value: ModelRef; onChange: (ref: ModelRef) => void
}) {
  const providers = providerChoices(config, value.provider, providerSecrets, catalog)
  return <div className="cfg-stack">
    <div className="cfg-grid">
      <div className="cfg-stack-tight"><Field label="供应商"><Select label="供应商" value={value.provider} options={optionsFrom(providers)}
        placeholder="选择供应商" onChange={provider => onChange({ ...value, provider, id: providerModels(config, catalog, provider)[0]?.id ?? "" })} /></Field>
        <button type="button" className="cfg-link" onClick={goProviders}><Plus size={12} />去添加供应商</button></div>
      <Field label="模型"><ModelPicker value={value.id} models={providerModels(config, catalog, value.provider)} onChange={id => onChange({ ...value, id })} /></Field>
    </div>
    <div className="cfg-stack-tight"><span>思考强度</span><SegmentedControl<NonNullable<ModelRef["thinking"]> | ""> label="思考强度" value={value.thinking ?? ""}
      options={[{ value: "", label: "默认关闭" }, ...thinkingLevels.map(level => ({ value: level, label: thinkingLabels[level] }))]}
      onChange={thinking => onChange(thinking ? { ...value, thinking } : { provider: value.provider, id: value.id })} />
      <small className="muted">仅对支持推理的模型生效，普通模型保持默认关闭即可。</small></div>
  </div>
}

export function ExtensionModel({ value, onChange, ...controls }: ModelControls & {
  value: unknown; onChange: (value?: ModelRef) => void
}) {
  const fallback = controls.config.model
  const explicit = value !== undefined
  return <div className="cfg-stack">
    <SegmentedControl label="模型分配" value={explicit ? "override" : "inherit"} options={[
      { value: "inherit", label: "跟随主对话模型" }, { value: "override", label: "单独指定模型" },
    ]} onChange={mode => { if (mode === "inherit") onChange(undefined); else if (!explicit) onChange({ ...fallback, provider: fallback?.provider ?? "", id: fallback?.id ?? "" }) }} />
    {explicit ? <ModelEditor {...controls} value={isModelRef(value) ? value : { provider: "", id: "" }} onChange={onChange} />
      : <span className="badge mono">{fallback ? fallback.provider + " / " + fallback.id : "尚未配置主对话模型"}</span>}
  </div>
}

const friendly: Record<string, string> = { compaction: "上下文压缩摘要", "memory-md": "长期记忆整理" }
export default function Models({ config, catalog, info, providerSecrets, onChange, goProviders }: EditorProps & ModelControls & { info: ExtensionInfo[] }) {
  const controls = { config, catalog, providerSecrets, goProviders }
  const entries = config.extensions ?? []
  const cards = entries.flatMap((entry, index) => {
    const { name, schema } = extensionDetails(entry, catalog, info)
    const fields = discoverModelFields(schema, entry.config)
    return fields.map(field => {
      const title = Object.hasOwn(friendly, name) ? `${friendly[name]} (${name})` : name
      return <article key={JSON.stringify([index, field.path])} className="cfg-card-row">
        <div className="cfg-title"><h3>{title}{(fields.length > 1 || field.path.join(".") !== "model") && " · " + field.path.join(".")}</h3>
          {entry.enabled === false && <span className="badge">已停用</span>}</div>
        {field.schema.description && <p className="muted">{field.schema.description}</p>}
        <ExtensionModel {...controls} value={field.value} onChange={value => onChange({ ...config, extensions: entries.map((old, i) =>
          i === index ? { ...entry, config: setAtPath(entry.config, field.path, value) } : old) })} />
      </article>
    })
  })
  return <div className="cfg-stack">
    <Section title="主对话模型（默认）" note="负责日常所有聊天窗口的对话与工具调用；未单独指定模型的扩展也会默认使用它。">
      <div className="cfg-inset cfg-stack">
        {config.model === undefined && <p className="muted">尚未配置主对话模型。启动后台服务前，请选择供应商和模型。</p>}
        <ModelEditor {...controls} value={config.model ?? { provider: "", id: "" }} onChange={model => onChange({ ...config, model })} /></div>
    </Section>
    <Section title="扩展模型分配">{cards.length ? cards : <p className="empty-state">当前扩展没有声明可指定的模型。</p>}</Section>
  </div>
}
