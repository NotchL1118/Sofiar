import { createRequire } from "node:module"
import type { ExtensionDef } from "@sofia/core"

const officialPackages = [
  "@sofia/ext-persona", "@sofia/ext-memory-md", "@sofia/ext-compaction", "@sofia/ext-telegram",
  "@sofia/ext-desktop", "@sofia/ext-heartbeat", "@sofia/ext-trace", "@sofia/ext-usage", "@sofia/ext-admin",
]

async function loadCatalog() {
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all")
  // 官方扩展由 daemon 声明依赖，沿用它的包解析路径。
  const require = createRequire(new URL("../../daemon/package.json", import.meta.url))
  const officialExtensions = officialPackages.map((use) => {
    const { default: def }: { default: ExtensionDef } = require(use)
    return { use, name: def.name, ...(def.configSchema ? { configSchema: def.configSchema } : {}) }
  })
  return {
    builtinProviders: builtinProviders().map((p) => ({
      id: p.id,
      name: p.name,
      models: p.getModels().map(({ id, name, contextWindow, maxTokens, reasoning }) => ({ id, name, contextWindow, maxTokens, reasoning })),
    })),
    supportedApis: ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai", "mistral-conversations"],
    officialExtensions,
  }
}

let catalog: ReturnType<typeof loadCatalog> | undefined
export function getCatalog() {
  return catalog ??= loadCatalog().catch((error) => {
    catalog = undefined
    throw error
  })
}
