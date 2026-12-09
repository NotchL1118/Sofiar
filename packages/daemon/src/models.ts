/**
 * 依据 config.json 的 providers 和模型引用构建内核使用的 ModelRuntime（docs/architecture.md §9.1）。
 * 内置 provider 沿用 pi-ai 的定义；自定义 provider 用 createProvider 注册。
 */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { type Api, type AuthContext, type CredentialStore, createModels, createProvider, type Model, type ProviderStreams } from "@earendil-works/pi-ai"
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy"
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy"
import { mistralConversationsApi } from "@earendil-works/pi-ai/api/mistral-conversations.lazy"
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy"
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy"
import { builtinProviders } from "@earendil-works/pi-ai/providers/all"
import { createModelRuntime, type ModelRef, modelRefSchema, type ModelRuntime, type SofiaConfig, validateExtensionConfig } from "@sofia/core"
import type { ProviderConfig, Secrets, SUPPORTED_APIS } from "./config.ts"

const APIS: Record<(typeof SUPPORTED_APIS)[number], () => ProviderStreams> = {
  "openai-completions": openAICompletionsApi,
  "openai-responses": openAIResponsesApi,
  "anthropic-messages": anthropicMessagesApi,
  "google-generative-ai": googleGenerativeAIApi,
  "mistral-conversations": mistralConversationsApi,
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

const refSchema = modelRefSchema()

interface ConfiguredModel {
  path: string
  ref: ModelRef
}

/** 收集启用扩展的模型引用，包括嵌套对象、数组及自定义字段名。 */
export function extensionModelRefs(extensions: unknown, problems: string[]): ConfiguredModel[] {
  const refs: ConfiguredModel[] = []
  function visit(value: unknown, path: string, modelField = false): void {
    const refShaped = isObject(value) && "provider" in value && "id" in value
      && Object.keys(value).every((key) => Object.hasOwn(refSchema.properties, key))
    if (modelField || refShaped) {
      const ref = readModelRef(value, path, problems)
      if (ref) refs.push({ path, ref })
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, `${path}[${i}]`))
    } else if (isObject(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, `${path}.${key}`, key === "model")
    }
  }
  if (Array.isArray(extensions)) {
    extensions.forEach((ext, i) => {
      if (isObject(ext) && ext.enabled !== false) visit(ext.config, `extensions[${i}].config`)
    })
  }
  return refs
}

export function readModelRef(value: unknown, path: string, problems: string[]): ModelRef | undefined {
  if (!isObject(value) || typeof value.provider !== "string" || !value.provider || typeof value.id !== "string" || !value.id) {
    problems.push(`${path} must have provider and id`)
    return
  }
  const errors = validateExtensionConfig(refSchema, value)
  if (errors.length) {
    problems.push(...errors.map((error) => `${path}: ${error}`))
    return
  }
  return { provider: value.provider, id: value.id, thinking: value.thinking as ModelRef["thinking"] }
}

/** 构建模型目录并解析所有已配置的引用，启动和保存配置时即可发现无效模型。 */
export function buildModelCatalog(
  config: SofiaConfig,
  secrets: Secrets,
  env: Record<string, string | undefined> = process.env,
  extraModelRefs: readonly ModelRef[] = [],
) {
  const problems: string[] = []
  const refs = extensionModelRefs(config.extensions, problems)
  for (const [i, ref] of extraModelRefs.entries()) refs.push({ path: `extraModelRefs[${i}]`, ref })
  if (problems.length) throw new Error(problems.join("; "))
  const providers = (config.providers ?? {}) as Record<string, ProviderConfig>
  const providerKeys = secrets.providers ?? {}
  const credentials: CredentialStore = {
    read: async (id) => (providerKeys[id] ? { type: "api_key", key: providerKeys[id] } : undefined),
    list: async () => Object.keys(providerKeys).filter((id) => Boolean(providerKeys[id])).map((providerId) => ({ providerId, type: "api_key" as const })),
    modify: async (_id, fn) => fn(undefined),
    delete: async () => {},
  }
  const authContext: AuthContext = {
    env: async (name) => env[name],
    fileExists: async (p) => existsSync(p.startsWith("~/") ? join(homedir(), p.slice(2)) : p),
  }
  const models = createModels({ credentials, authContext })
  const builtin = new Map(builtinProviders().map((p) => [p.id, p]))
  const used = new Set([...Object.keys(providers), ...refs.map(({ ref }) => ref.provider)])
  if (config.model) used.add(config.model.provider)

  for (const name of used) {
    const def = providers[name]
    const provider = builtin.get(name)
    if (provider) {
      models.setProvider(provider)
      continue
    }
    if (!def?.api || !def.baseUrl || !def.models) throw new Error(`provider "${name}" is not defined`)
    const api = def.api as (typeof SUPPORTED_APIS)[number]
    models.setProvider(
      createProvider({
        id: name,
        name,
        baseUrl: def.baseUrl,
        auth: {
          apiKey: {
            name: `${name} API key`,
            resolve: async ({ credential }) => ({
              auth: { apiKey: credential?.key || "keyless" },
              source: credential?.key ? "stored credential" : "keyless",
            }),
          },
        },
        models: def.models.map(
          (m): Model<Api> => ({
            name: m.id,
            reasoning: false,
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            ...m,
            api,
            provider: name,
            baseUrl: def.baseUrl!,
          }),
        ),
        api: APIS[api](),
      }),
    )
  }

  function resolve(path: string, { provider, id, thinking }: ModelRef) {
    const model = models.getModel(provider, id)
    if (!model) throw new Error(`${path}: provider "${provider}" has no model "${id}"`)
    return { model, thinking }
  }
  const defaultModel = config.model && resolve("model", config.model)
  for (const { path, ref } of refs) resolve(path, ref)
  return { models, defaultModel }
}

export function buildModelRuntime(
  config: SofiaConfig,
  secrets: Secrets,
  env?: Record<string, string | undefined>,
  extraModelRefs?: readonly ModelRef[],
): ModelRuntime {
  const { models, defaultModel } = buildModelCatalog(config, secrets, env, extraModelRefs)
  if (!defaultModel) throw new Error("model is required")
  return createModelRuntime(models, defaultModel)
}
