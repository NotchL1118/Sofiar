import { useEffect, useId, useState } from "react"
import { ArrowDown, ArrowUp, Plus } from "lucide-react"
import { AddName, Field, Remove, Section } from "./Fields"
import { isObject, moveExtension, pretty, updateField, isModelSchema, extensionDetails, type Catalog, type Config, type EditorProps, type Extension, type ExtensionInfo, type ProviderSecret, type Schema, type SecretKey } from "./model"

import { Dialog, Input, NumberInput, Select, Switch } from "@sofia/panel/react"
import { ExtensionModel } from "./Models"
import { SecretBadges, SecretEditor, type SecretActions } from "./Secrets"

type ReportInvalid = (id: string, invalid: boolean) => void

interface SecretControls {
  secretKeys: SecretKey[]
  secretActions: SecretActions
}

function JsonField({ label, value, onChange, reportInvalid }: {
  label: string; value: unknown; onChange: (value: unknown) => void; reportInvalid: ReportInvalid
}) {
  const id = useId()
  const [text, setText] = useState(() => value === undefined ? "" : pretty(value))
  const [error, setError] = useState(false)
  const serialized = value === undefined ? "" : pretty(value)
  useEffect(() => {
    setText(current => {
      try { if ((current.trim() ? pretty(JSON.parse(current)) : "") === serialized) return current } catch { /* external edit supersedes this buffer */ }
      return serialized
    })
    setError(false)
    reportInvalid(id, false)
  }, [serialized, id, reportInvalid])
  useEffect(() => () => reportInvalid(id, false), [id, reportInvalid])
  return <Field label={label}><textarea className="cfg-json-small" spellCheck={false} value={text} aria-invalid={error}
    onChange={(e) => {
      const raw = e.target.value
      setText(raw)
      try {
        const parsed: unknown = raw.trim() ? JSON.parse(raw) : undefined
        onChange(parsed)
        setError(false)
        reportInvalid(id, false)
      } catch {
        setError(true)
        reportInvalid(id, true)
      }
    }} />{error && <span role="alert" className="cfg-error">JSON 格式有误</span>}</Field>
}

function choiceKey(value: unknown) {
  // Object keys may appear in a different order in the saved configuration and the schema.
  return JSON.stringify(value, (_key, item: unknown) => isObject(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)
}

function SecretRefField({ label, hint, defaultName, value, onChange, secretKeys, secretActions }: SecretControls & {
  label: string; hint?: string; defaultName: string; value: unknown; onChange: (value: unknown) => void
}) {
  const current = typeof value === "string" ? value : ""
  const keyName = current || defaultName
  const [editingName, setEditingName] = useState(Boolean(current && current !== defaultName))
  const secret = secretKeys.find(key => key.name === keyName) ?? { name: keyName, inFile: false, inEnv: false }
  return <div className="cfg-stack-tight">
    <div className="cfg-title"><strong>{label}</strong><SecretBadges {...secret} /></div>
    {hint && <small className="muted">{hint}</small>}
    {keyName.trim() && <SecretEditor key={keyName} secret={secret} {...secretActions} />}
    <div className="cfg-actions">
      <small className="muted">密钥名：{keyName || "未指定"}</small>
      <button type="button" className="cfg-link" onClick={() => setEditingName(open => !open)}>{editingName ? "收起" : "修改密钥名"}</button>
      {current && <button type="button" className="cfg-link" onClick={() => { onChange(undefined); setEditingName(false) }}>恢复默认</button>}
    </div>
    {editingName && <Input aria-label={label + " 密钥名"} value={current} placeholder={defaultName} onChange={e => onChange(e.target.value || undefined)} />}
  </div>
}

function SchemaField({ name, required, schema, value, onChange, reportInvalid, controls, secretKeys, secretActions }: SecretControls & {
  controls: { config: Config; catalog: Catalog; providerSecrets?: Record<string, ProviderSecret>; goProviders: () => void }; name: string; required?: boolean; schema: Schema; value: unknown; onChange: (value: unknown) => void; reportInvalid: ReportInvalid
}) {
  const id = useId()
  const [integerError, setIntegerError] = useState(false)
  useEffect(() => () => reportInvalid(id, false), [id, reportInvalid])
  const title = typeof schema.title === "string" ? schema.title.trim() : ""
  const label = (title || name) + (required ? " *" : "")
  const hint = typeof schema.description === "string" ? schema.description : undefined
  if (isModelSchema(schema)) return <div className="cfg-stack-tight"><strong>{label}</strong>{hint && <small className="muted">{hint}</small>}
    <ExtensionModel {...controls} value={value} onChange={onChange} /></div>
  if (schema.xSofia === "secret-ref") return <SecretRefField label={label} hint={hint}
    defaultName={typeof schema.default === "string" ? schema.default : ""}
    value={value} onChange={onChange} secretKeys={secretKeys} secretActions={secretActions} />
  let choices: Schema["oneOf"]
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0
    && schema.oneOf.every(option => isObject(option) && Object.hasOwn(option, "const"))) {
    choices = schema.oneOf
  } else if (Array.isArray(schema.enum)) {
    choices = schema.enum.map(option => ({ const: option }))
  }
  if (choices) {
    const current = choiceKey(value)
    const index = choices.findIndex(option => choiceKey(option.const) === current)
    const options = choices.map(({ const: option, title }, i) => {
      const fallback = typeof option === "string" ? option : pretty(option)
      return { value: String(i), label: typeof title === "string" && title.trim() ? title : fallback }
    })
    const defaultKey = choiceKey(schema.default)
    const defaultLabel = options[choices.findIndex(option => choiceKey(option.const) === defaultKey)]?.label
    return <Field label={label} hint={hint}><Select label={label} value={index < 0 ? "" : String(index)}
      options={[{ value: "", label: defaultLabel ? `跟随默认（${defaultLabel}）` : "跟随默认" }, ...options]}
      onChange={key => onChange(key === "" ? undefined : choices[Number(key)]?.const)} /></Field>
  }
  if (schema.type === "string") {
    const text = typeof value === "string" ? value : ""
    const placeholder = typeof schema.default === "string" ? `默认：${schema.default}`
      : typeof schema.examples?.[0] === "string" ? schema.examples[0] : undefined
    return <Field label={label} hint={hint}>{schema.xSofia === "textarea"
      ? <textarea className="cfg-textarea" value={text} placeholder={typeof schema.examples?.[0] === "string" ? schema.examples[0] : undefined}
        onChange={e => onChange(e.target.value || undefined)} />
      : <Input value={text} placeholder={placeholder} onChange={e => onChange(e.target.value || undefined)} />}</Field>
  }
  if (schema.type === "number" || schema.type === "integer") return <Field label={label} hint={hint}><NumberInput step={schema.type === "integer" ? 1 : "any"}
    placeholder={typeof schema.default === "number" ? `默认：${schema.default}` : undefined}
    value={typeof value === "number" ? value : ""} aria-invalid={integerError} onChange={(e) => {
      const number = e.target.valueAsNumber
      const invalid = schema.type === "integer" && Number.isFinite(number) && !Number.isInteger(number)
      setIntegerError(invalid)
      reportInvalid(id, invalid)
      onChange(Number.isFinite(number) ? number : undefined)
    }} />{integerError && <span className="cfg-error">请输入整数</span>}</Field>
  if (schema.type === "boolean") return <div className="cfg-stack-tight"><strong>{label}</strong><div className="cfg-actions">
    <Switch label={label} checked={value === true || (value === undefined && schema.default === true)} onChange={onChange} />
    <span>{value === undefined ? (schema.default === true ? "默认（开启）" : "默认（关闭）") : value ? "开启" : "关闭"}</span>
    {value !== undefined && <button className="cfg-link" onClick={() => onChange(undefined)}>恢复默认</button>}</div>{hint && <small className="muted">{hint}</small>}</div>
  if (schema.type === "array" && schema.items?.type === "string") {
    const items: string[] = Array.isArray(value) && value.every((item) => typeof item === "string") ? value : []
    return <div className="cfg-array"><div className="cfg-subheading"><strong>{label}</strong>
      <button className="btn" onClick={() => onChange([...items, ""])}><Plus size={14} />添加值</button></div>
      {hint && <small>{hint}</small>}
      {items.map((item, i) => <div className="cfg-inline-form" key={i}><Input aria-label={label + " " + (i + 1)} value={item}
        onChange={(e) => onChange(items.map((entry, n) => n === i ? e.target.value : entry))} />
        <Remove label={"移除 " + label + " " + (i + 1)} onClick={() => onChange(items.filter((_, n) => n !== i))} /></div>)}
    </div>
  }
  return <JsonField label={label + " · JSON"} value={value} onChange={onChange} reportInvalid={reportInvalid} />
}

export default function ExtensionsPage({ config, onChange, catalog, info, running, providerSecrets, reportInvalid, goProviders, secretKeys, secretActions }: EditorProps & SecretControls & {
  catalog: Catalog; info: ExtensionInfo[]; running: boolean; providerSecrets?: Record<string, ProviderSecret>; reportInvalid: ReportInvalid; goProviders: () => void
}) {
  const entries = config.extensions ?? []
  const [adding, setAdding] = useState(false)
  const [ids, setIds] = useState(() => entries.map(() => crypto.randomUUID()))
  const [selected, setSelected] = useState(ids[0])
  function replace(index: number, entry: Extension) {
    onChange({ ...config, extensions: entries.map((old, i) => i === index ? entry : old) })
  }
  function add(use: string) {
    const id = crypto.randomUUID()
    setIds([...ids, id])
    setSelected(id)
    onChange({ ...config, extensions: [...entries, { use }] })
    setAdding(false)
  }
  function move(index: number, delta: -1 | 1) {
    const next = [...ids]
    next[index] = ids[index + delta]!
    next[index + delta] = ids[index]!
    setIds(next)
    onChange(moveExtension(config, index, delta))
  }
  const statuses = { loaded: running ? "已加载" : "可加载", disabled: "已停用", error: "加载错误", pending: running ? "待重启生效" : "待启动加载" }
  const rows = entries.map(entry => {
    const details = extensionDetails(entry, catalog, info)
    const status = details.runtime?.status ?? "pending"
    return { ...details, status: <span className={"badge cfg-status-" + status}>{statuses[status]}</span> }
  })
  return <>
    {adding && <Dialog title="添加扩展" close={() => setAdding(false)}>
      <h3>官方扩展</h3><div className="cfg-directory">{catalog.officialExtensions.map(item => {
        const exists = entries.some(entry => entry.use === item.use)
        return <div key={item.use}><span><strong>{item.name}</strong><small>{item.use}</small></span>
          <button className="btn" disabled={exists} onClick={() => add(item.use)}>{exists ? "已添加" : "添加"}</button></div>
      })}</div>
      <h3>自定义扩展</h3><AddName label="添加扩展" placeholder="包名或本地路径，如 ./my-ext.ts" unavailable={use => entries.some(entry => entry.use === use)} onAdd={add} />
    </Dialog>}
    <div className="cfg-workbench">
      <Section title="执行顺序" note="排在前面的扩展会优先处理消息，其设定也会靠前生效。" action={
        <button className="btn" onClick={() => setAdding(true)}><Plus size={15} />添加扩展</button>}>
        {entries.map((entry, index) => {
          const { name, status } = rows[index]!
          return <div className="cfg-pipeline-row" data-selected={selected === ids[index]} key={ids[index]} onClick={() => setSelected(ids[index])}>
            <button className="cfg-pipeline-select" aria-pressed={selected === ids[index]} onClick={() => setSelected(ids[index])}>
              <span className="cfg-order">#{index + 1}</span><span><strong>{name}</strong><small>{entry.use}</small></span></button>
            <div className="cfg-pipeline-tools">{status}<div className="cfg-actions">
              <button className="icon-btn" aria-label={"上移 " + name} disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
              <button className="icon-btn" aria-label={"下移 " + name} disabled={index === entries.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
              <Switch label={"启用 " + name} checked={entry.enabled !== false} onChange={enabled => replace(index, { ...entry, enabled })} />
            </div></div>
          </div>
        })}
        {!entries.length && <p className="empty-state">尚未添加扩展</p>}
      </Section>
      <div>{entries.map((entry, index) => {
        const { name, status, runtime, schema } = rows[index]!
        const properties = schema?.properties
        const settings = isObject(entry.config) ? entry.config : {}
        return <div key={ids[index]} hidden={selected !== ids[index]}>
          <Section title={name} note={entry.use} action={<div className="cfg-actions">{status}<Remove label={"删除 " + name} onClick={() => {
            const next = ids.filter((_, i) => i !== index)
            setIds(next)
            setSelected(next[index] ?? next.at(-1))
            onChange({ ...config, extensions: entries.filter((_, i) => i !== index) })
          }} /></div>}>
            <div className="cfg-inset cfg-stack">
              {runtime?.error && <div role="alert" className="error-box whitespace-pre-wrap break-words">{runtime.error}</div>}
              {properties && Object.keys(properties).length && (entry.config === undefined || isObject(entry.config)) ? Object.entries(properties).map(([key, field]) =>
                <SchemaField key={key} name={key} required={schema?.required?.includes(key)} schema={field}
                  controls={{ config, catalog, providerSecrets, goProviders }} value={settings[key]} reportInvalid={reportInvalid}
                  secretKeys={secretKeys} secretActions={secretActions}
                  onChange={value => replace(index, { ...entry, config: updateField(settings, key, value) })} />)
                : <JsonField label="扩展配置 · JSON" value={entry.config} reportInvalid={reportInvalid}
                  onChange={value => replace(index, updateField(entry, "config", value))} />}
            </div>
          </Section>
        </div>
      })}{!entries.length && <div className="panel empty-state">添加扩展后可在这里编辑配置。</div>}</div>
    </div>
  </>
}
