import { modelRefSchema } from "@sofia/core"
import { describe, expect, it } from "vitest"
import { discoverModelFields, extensionDetails, isModelRef, providerChoices, providerUsage, setAtPath, validateModels, changedSections, moveExtension, parseConfig, pretty, providerModels, renameProvider, updateField, without, type Catalog, type Config } from "../src/config/model"

describe("Configuration Center transformations", () => {
  const config: Config = {
    model: { provider: "local", id: "large", thinking: "low" },
    providers: { local: { models: [{ id: "large", contextWindow: 8000, maxTokens: 1024 }], extra: true } },
    kernel: { compaction: { keepRecentTokens: 1000, modelOverrides: { "local/large": { reserveTokens: 400 }, "other/fast": {} } } },
    extensions: [{ use: "./one", enabled: false, config: { nested: { keep: 1 }, model: { provider: "local", id: "large" }, series: [{ provider: "other", id: "fast" }] } }, { use: "two" }],
    extraSection: { keep: ["future", "values"] },
  }
  it("moves Extension settings together without mutating their source", () => {
    const moved = moveExtension(config, 0, 1)
    expect(moved.extensions).toEqual([config.extensions![1], config.extensions![0]])
    expect(changedSections(config, moved)).toEqual(["extensions"])
    expect(moveExtension(moved, 0, -1)).toBe(moved)
    expect(moveExtension(moved, 3, -1)).toBe(moved)
    expect(moveExtension(moved, 1, -1)).toEqual(config)
  })
  it("renames a Provider and preserves references, budgets and unknown fields", () => {
    const renamed = renameProvider(config, "local", "studio")
    expect(renamed.model).toEqual({ provider: "studio", id: "large", thinking: "low" })
    expect(renamed.extensions?.[0]?.config).toEqual({ nested: { keep: 1 }, model: { provider: "studio", id: "large" }, series: [{ provider: "other", id: "fast" }] })
    expect(renamed.kernel?.compaction?.modelOverrides).toEqual({ "studio/large": { reserveTokens: 400 }, "other/fast": {} })
    expect(renamed.providers).toEqual({ studio: config.providers!.local })
    expect(config.model?.provider).toBe("local")
    expect(renameProvider(renamed, "studio", "studio")).toBe(renamed)
    expect(renameProvider(config, "missing", "elsewhere")).toBe(config)
  })
  it("protects previously configured budgets at a proposed new name", () => {
    const overlapping = { ...config, kernel: { compaction: { modelOverrides: { "local/large": {}, "studio/large": {} } } } }
    expect(() => renameProvider(overlapping, "local", "studio")).toThrow()
  })
  it("matches both configured and catalog model IDs with context sizes", () => {
    const catalog: Catalog = { builtinProviders: [{ id: "builtin", name: "Builtin", models: [{ id: "one", contextWindow: 4096 }] }], supportedApis: [], officialExtensions: [] }
    expect(providerModels(config, catalog, "local")).toEqual(config.providers!.local!.models)
    expect(providerModels(config, catalog, "builtin")[0]?.contextWindow).toBe(4096)
    expect(providerModels(config, catalog, "missing")).toEqual([])
  })
  it("removes only an unset optional field and preserves falsy values", () => {
    const budget = { reserveTokens: 400, keepRecentTokens: 1000, future: true }
    expect(updateField(budget, "reserveTokens", undefined)).toEqual({ keepRecentTokens: 1000, future: true })
    expect(updateField(budget, "reserveTokens", 0)).toEqual({ ...budget, reserveTokens: 0 })
    expect(updateField(budget, "future", false).future).toBe(false)
    expect(without(budget, "future")).toEqual({ reserveTokens: 400, keepRecentTokens: 1000 })
  })
  it("round trips full JSON and limits the changed-section list to real edits", () => {
    const parsed = parseConfig(pretty(config))
    expect(parsed).toEqual(config)
    expect(changedSections(config, parsed)).toEqual([])
    expect(changedSections(config, { ...config, extensions: [] })).toEqual(["extensions"])
  })
  it("keeps malformed JSON and incompatible shapes out of visual editors", () => {
    for (const raw of ['{', '[]', '{"model":{"provider":123}}', '{"providers":{"p":{"secret":"OLD"}}}', '{"providers":{"p":{"models":[{}]}}}', '{"extensions":[{"use":123}]}', '{"kernel":{"compaction":{"modelOverrides":[]}}}']) {
      expect(() => parseConfig(raw)).toThrow()
    }
    const unusual = parseConfig('{"providers":{"__proto__":{"baseUrl":"https://example.com"}}}')
    expect(Object.hasOwn(unusual.providers!, "__proto__")).toBe(true)
  })
})

describe("Extension model assignment", () => {
  const schema = { type: "object", properties: {
    summary: modelRefSchema("Summary model"), nested: { type: "object", properties: { model: modelRefSchema() } },
    unrelated: { type: "object", properties: { provider: { type: "string" }, id: { type: "string" } } },
  } }
  const catalog: Catalog = { officialExtensions: [{ name: "summary", use: "summary", configSchema: schema }], builtinProviders: [], supportedApis: [] }
  const ref = { provider: "studio", id: "sample", thinking: "minimal" } as const
  const entry = { use: "summary", enabled: false, config: { nested: { model: ref, keep: true } } }
  it("uses the marker from core, including optional fields, runtime schemas and catalog fallbacks", () => {
    const details = extensionDetails(entry, catalog, [])
    expect(discoverModelFields(details.schema, entry.config).map(f => [f.path, f.value])).toEqual([
      [["summary"], undefined], [["nested", "model"], ref],
    ])
    const runtime = [{ use: "summary", name: "updated", status: "loaded" as const, configSchema: { properties: { fast: modelRefSchema() } } }]
    expect(discoverModelFields(extensionDetails(entry, catalog, runtime).schema, {}).map(f => f.path)).toEqual([["fast"]])
    expect(isModelRef(ref)).toBe(true)
    expect(isModelRef({ ...ref, thinking: "off" })).toBe(false)
  })
  it("removes an override on inheritance and preserves other settings", () => {
    expect(setAtPath(entry.config, ["nested", "model"], undefined)).toEqual({ nested: { keep: true } })
    expect(setAtPath({}, ["nested", "model"], ref)).toEqual({ nested: { model: ref } })
  })
  it("limits provider choices to configured names, stored builtin keys and the current field", () => {
    const withBuiltin: Catalog = { ...catalog, builtinProviders: [{ id: "deepseek", name: "DeepSeek", models: [] }] }
    const config = { providers: { other: {} }, model: ref, extensions: [entry] }
    expect(providerChoices(config, "studio")).toEqual(["other", "studio"])
    expect(providerChoices(config, "other", { deepseek: { inFile: true }, ignored: { inFile: true } }, withBuiltin)).toEqual(["other", "deepseek"])
    expect([...providerUsage(config, catalog, []).get("studio")!]).toEqual(["主对话模型", "summary"])
    expect(validateModels(config, catalog, [])).toBe("")
    expect(validateModels({ ...config, model: { ...ref, id: "" } }, catalog, [])).toContain("主对话模型")
  })
  it("allows an unset main model and still validates explicit extension models", () => {
    expect(validateModels({}, catalog, [])).toBe("")
    expect(validateModels({ extensions: [{ ...entry, enabled: true }] }, catalog, [])).toBe("")
    const malformed = { provider: "studio", id: " " }
    expect(validateModels({ model: malformed }, catalog, [])).toContain("主对话模型")
    expect(validateModels({ extensions: [{ use: "summary", config: { nested: { model: malformed } } }] }, catalog, [])).toContain("summary · nested.model")
  })
})
