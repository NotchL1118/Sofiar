import type { ModelRef } from "@sofia/core"
export type { ModelRef } from "@sofia/core"

export type Fields = Record<string, unknown>
export interface Model extends Fields { id: string; name?: string; contextWindow?: number; maxTokens?: number; reasoning?: boolean }
export interface Provider extends Fields { api?: string; baseUrl?: string; models?: Model[] }
export interface Extension extends Fields { use: string; enabled?: boolean; config?: unknown }
export type Budget = { reserveTokens?: number; keepRecentTokens?: number }
export interface Kernel extends Fields {
  maxTurnsPerRun?: number | null
  hookTimeoutMs?: number
  compactHookTimeoutMs?: number
  retry?: { maxRetries?: number; baseDelayMs?: number }
  compaction?: Budget & { modelOverrides?: Record<string, Budget> }
}
export interface Config extends Fields {
  model?: ModelRef
  providers?: Record<string, Provider>
  extensions?: Extension[]
  kernel?: Kernel
}
export interface Schema {
  default?: unknown
  xSofia?: string
  type?: string
  title?: string
  description?: string
  properties?: Record<string, Schema>
  items?: Schema
  required?: readonly string[]
  enum?: readonly unknown[]
  oneOf?: readonly { const?: unknown; title?: string }[]
  examples?: readonly unknown[]
}
export interface ExtensionInfo {
  name: string
  use?: string
  status: "loaded" | "disabled" | "error"
  configSchema?: Schema
  error?: string
}
export interface Catalog {
  builtinProviders: { id: string; name: string; models: Model[] }[]
  supportedApis: string[]
  officialExtensions: { use: string; name: string; configSchema?: Schema }[]
}
export interface SecretKey { name: string; inFile: boolean; inEnv: boolean }
export interface ProviderSecret { inFile: boolean; env?: string }
export interface SecretsStatus { providers: Record<string, ProviderSecret>; keys: SecretKey[] }
export interface EditorProps { config: Config; onChange: (next: Config) => void }

export const pretty = (value: unknown) => JSON.stringify(value, null, 2)
export const isObject = (value: unknown): value is Fields =>
  value !== null && typeof value === "object" && !Array.isArray(value)

export function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
}

export function updateField<T extends Fields>(fields: T, key: string, value: unknown): T {
  const next = { ...fields, [key]: value }
  if (value === undefined) delete next[key]
  return next
}

export function moveExtension(config: Config, index: number, delta: -1 | 1): Config {
  const extensions = [...(config.extensions ?? [])]
  const next = index + delta
  if (!extensions[index] || !extensions[next]) return config
  const entry = extensions[index]!
  extensions[index] = extensions[next]!
  extensions[next] = entry
  return { ...config, extensions }
}

export function providerModels(config: Config, catalog: Catalog, name: string): Model[] {
  return config.providers?.[name]?.models ?? catalog.builtinProviders.find((provider) => provider.id === name)?.models ?? []
}

export function renameProvider(config: Config, from: string, to: string): Config {
  const providers = config.providers ?? {}
  if (!Object.hasOwn(providers, from) || !to || Object.hasOwn(providers, to)) return config
  const next: Config = { ...config, providers: { ...without(providers, from), [to]: providers[from]! } }
  if (config.model?.provider === from) next.model = { ...config.model, provider: to }
  if (config.extensions) next.extensions = config.extensions.map(entry => {
    let settings = entry.config
    for (const { path, ref } of configuredRefs(entry.config)) {
      if (ref.provider === from) settings = setAtPath(settings, path, { ...ref, provider: to })
    }
    return settings === entry.config ? entry : { ...entry, config: settings }
  })
  const overrides = config.kernel?.compaction?.modelOverrides
  if (overrides) {
    const entries = Object.entries(overrides)
    if (entries.some(([key]) => key.startsWith(from + "/") && Object.hasOwn(overrides, to + key.slice(from.length)))) {
      throw new Error("目标供应商已有同名模型的压缩预算")
    }
    next.kernel = { ...config.kernel, compaction: { ...config.kernel?.compaction, modelOverrides:
      Object.fromEntries(entries.map(([key, value]) => [key.startsWith(from + "/") ? to + key.slice(from.length) : key, value])) } }
  }
  return next
}

function records(value: unknown, key: string): Fields[] {
  if (value === undefined) return []
  if (!isObject(value) || !Object.values(value).every(isObject)) {
    throw new Error(key + " 必须是按名称索引的对象")
  }
  return Object.values(value) as Fields[]
}

function hasFieldTypes(fields: Fields, keys: string[], type: "string" | "number") {
  return keys.every((key) => fields[key] === undefined || typeof fields[key] === type)
}

export function parseConfig(raw: string): Config {
  let data: unknown
  try { data = JSON.parse(raw) }
  catch (cause) {
    const position = cause instanceof Error ? cause.message.match(/position (\d+)/i)?.[1] : undefined
    throw new Error("JSON 格式有误" + (position ? " · 字符位置 " + position : ""))
  }
  if (!isObject(data)) throw new Error("配置必须是 JSON 对象")
  if ("models" in data) throw new Error("请将模型配置移至 model 和各扩展配置中的模型字段")
  if (data.model !== undefined && !isModelRef(data.model)) throw new Error("主对话模型的 provider、id 或思考强度格式有误")
  for (const provider of records(data.providers, "providers")) {
    if ("secret" in provider && provider.secret !== undefined) {
      throw new Error("供应商不再使用 secret 字段，请在「供应商」中直接设置对应供应商的 API Key")
    }
    if (!hasFieldTypes(provider, ["api", "baseUrl"], "string")) {
      throw new Error("供应商的 api、baseUrl 必须是字符串")
    }
    if (provider.models === undefined) continue
    if (!Array.isArray(provider.models) || !provider.models.every((model) =>
      isObject(model) && typeof model.id === "string" && hasFieldTypes(model, ["name"], "string")
      && hasFieldTypes(model, ["contextWindow", "maxTokens"], "number"))) {
      throw new Error("供应商的 models 必须是包含模型 ID 和数值预算的列表")
    }
  }
  if (data.extensions !== undefined && (!Array.isArray(data.extensions) || data.extensions.some((entry) => !isObject(entry) || typeof entry.use !== "string"))) {
    throw new Error("extensions 必须是包含 use 路径的列表")
  }
  const kernel = data.kernel
  if (kernel !== undefined) {
    if (!isObject(kernel)) throw new Error("kernel 必须是对象")
    if (kernel.maxTurnsPerRun !== null && !hasFieldTypes(kernel, ["maxTurnsPerRun"], "number")) throw new Error("maxTurnsPerRun 必须是数字或 null")
    if (!hasFieldTypes(kernel, ["hookTimeoutMs", "compactHookTimeoutMs"], "number")) throw new Error("Hook 超时必须是数字")
    if (kernel.retry !== undefined && (!isObject(kernel.retry) || !hasFieldTypes(kernel.retry, ["maxRetries", "baseDelayMs"], "number"))) {
      throw new Error("kernel.retry 必须是包含数值参数的对象")
    }
    if (kernel.compaction !== undefined) {
      if (!isObject(kernel.compaction)) throw new Error("kernel.compaction 必须是对象")
      const budgets = [kernel.compaction, ...records(kernel.compaction.modelOverrides, "modelOverrides")]
      if (!budgets.every((budget) => hasFieldTypes(budget, ["reserveTokens", "keepRecentTokens"], "number"))) {
        throw new Error("Compaction 的 token 预算必须是数字")
      }
    }
  }
  return data as Config
}

export function changedSections(original: Config, draft: Config): string[] {
  return [...new Set([...Object.keys(original), ...Object.keys(draft)])]
    .filter((key) => JSON.stringify(original[key]) !== JSON.stringify(draft[key]))
}

export const thinkingLevels = ["minimal", "low", "medium", "high"] as const

export function isModelRef(value: unknown): value is ModelRef {
  return isObject(value) && typeof value.provider === "string" && typeof value.id === "string"
    && (value.thinking === undefined || thinkingLevels.some(level => level === value.thinking))
    && Object.keys(value).every(key => ["provider", "id", "thinking"].includes(key))
}

function configuredRefs(value: unknown, path: FieldPath = []): { path: FieldPath; ref: ModelRef }[] {
  if (isModelRef(value)) return [{ path, ref: value }]
  if (Array.isArray(value)) return value.flatMap((item, i) => configuredRefs(item, [...path, i]))
  if (isObject(value)) return Object.entries(value).flatMap(([key, item]) => configuredRefs(item, [...path, key]))
  return []
}

export function providerChoices(config: Config, selected = "", providerSecrets: Record<string, ProviderSecret> = {}, catalog?: Catalog) {
  const builtinIds = catalog ? new Set(catalog.builtinProviders.map(item => item.id)) : undefined
  const secretProviders = Object.entries(providerSecrets)
    .filter(([id, state]) => state.inFile && (!builtinIds || builtinIds.has(id)))
    .map(([id]) => id)
  return [...new Set([...Object.keys(config.providers ?? {}), ...secretProviders, ...(selected ? [selected] : [])])]
}

export function extensionDetails(entry: Extension, catalog: Catalog, info: ExtensionInfo[]) {
  const runtime = info.find(item => item.use === entry.use)
  const official = catalog.officialExtensions.find(item => item.use === entry.use)
  return { runtime, name: runtime?.name ?? official?.name ?? entry.use, schema: runtime?.configSchema ?? official?.configSchema }
}

export type FieldPath = (string | number)[]
export function setAtPath(source: unknown, path: FieldPath, value: unknown): unknown {
  if (!path.length) return value
  const [key, ...rest] = path
  if (typeof key === "number") {
    if (!Array.isArray(source)) return source
    if (!rest.length && value === undefined) return source.filter((_, i) => i !== key)
    return source.map((item, i) => i === key ? setAtPath(item, rest, value) : item)
  }
  const fields = isObject(source) ? source : {}
  return updateField(fields, key!, setAtPath(fields[key!], rest, value))
}

export function isModelSchema(schema: Schema) {
  return schema.type === "object" && schema.xSofia === "model-ref"
}

export interface ModelField { path: FieldPath; schema: Schema; value: unknown }
export function discoverModelFields(schema: Schema | undefined, value: unknown, path: FieldPath = []): ModelField[] {
  if (!schema) return []
  if (isModelSchema(schema)) return [{ path, schema, value }]
  if (schema.type === "array" && Array.isArray(value)) {
    return value.flatMap((item, index) => discoverModelFields(schema.items, item, [...path, index]))
  }
  return Object.entries(schema.properties ?? {}).flatMap(([key, child]) =>
    discoverModelFields(child, isObject(value) ? value[key] : undefined, [...path, key]))
}

export function providerUsage(config: Config, catalog: Catalog, info: ExtensionInfo[]) {
  const usage = new Map<string, Set<string>>()
  function add(provider: string, feature: string) {
    const features = usage.get(provider) ?? new Set()
    features.add(feature)
    usage.set(provider, features)
  }
  if (config.model?.provider) add(config.model.provider, "主对话模型")
  for (const entry of config.extensions ?? []) {
    const { name, schema } = extensionDetails(entry, catalog, info)
    if (entry.enabled !== false && config.model && discoverModelFields(schema, entry.config).some(field => field.value === undefined)) {
      add(config.model.provider, name)
    }
    for (const { ref } of configuredRefs(entry.config)) add(ref.provider, name)
  }
  for (const key of Object.keys(config.kernel?.compaction?.modelOverrides ?? {})) add(key.split("/")[0]!, "压缩预算")
  return usage
}

export function validateModels(config: Config, catalog: Catalog, info: ExtensionInfo[]) {
  function problem(value: unknown, name: string) {
    if (!isModelRef(value) || !value.id.trim() || !value.provider.trim()) return name + " 需要有效的供应商和模型 ID"
    return ""
  }
  const primary = config.model === undefined ? "" : problem(config.model, "主对话模型")
  if (primary) return primary
  for (const entry of config.extensions ?? []) {
    if (entry.enabled === false) continue
    const { name, schema } = extensionDetails(entry, catalog, info)
    for (const field of discoverModelFields(schema, entry.config)) {
      if (field.value !== undefined) {
        const error = problem(field.value, name + " · " + field.path.join("."))
        if (error) return error
      }
    }
  }
  return ""
}
