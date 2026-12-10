import { randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const { createLocalHost } = createRequire(import.meta.url)("../local-host.cjs")

describe("offline desktop settings", () => {
  let home: string
  let host: ReturnType<typeof createLocalHost>
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "sofia-local-host-"))
    host = createLocalHost({ home })
  })
  afterEach(() => { rmSync(home, { recursive: true, force: true }) })

  it("creates the default config on first read and preserves writes with or without a model", async () => {
    const initial = await host.readConfig()
    expect(initial).not.toHaveProperty("model")
    expect(initial.extensions).toContainEqual({ use: "@sofia/ext-desktop" })
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8"))).toEqual(initial)
    for (const config of [{ model: { provider: "openai", id: "gpt-4o" } }, { extensions: [] }]) {
      expect(await host.writeConfig(config)).toEqual({ ok: true })
      expect(await host.ensureConfig()).toEqual(config)
    }
  })

  it("lists the official catalog and reads enabled and disabled extension schemas", async () => {
    const { officialExtensions } = await host.getCatalog()
    expect(officialExtensions).toHaveLength(9)
    expect(officialExtensions).not.toContainEqual(expect.objectContaining({ use: "@sofia/ext-admin" }))
    const desktop = { use: "@sofia/ext-desktop", config: { port: 48821 } }
    await host.writeConfig({ extensions: [desktop, { use: "@sofia/ext-persona", enabled: false }] })
    expect(await host.getExtensions()).toMatchObject([
      { ...desktop, name: "desktop", status: "loaded", configSchema: { properties: { port: { type: "number" } } } },
      { use: "@sofia/ext-persona", status: "disabled", configSchema: { properties: { file: { type: "string" } } } },
    ])
  })

  it("edits secrets and returns only key metadata, even with malformed config", async () => {
    await host.writeConfig({ extensions: [
      { use: "@sofia/ext-telegram", config: { tokenSecret: "LOCAL_HOST_TEST_KEY" } },
      { use: "@sofia/ext-web", enabled: false },
    ] })
    const key = { name: "LOCAL_HOST_TEST_KEY", inFile: false, inEnv: false }
    const initial = await host.readSecrets()
    expect(initial.keys).toContainEqual(key)
    expect(initial.keys).toContainEqual(expect.objectContaining({ name: "DEEPSEEK_SEARCH_API_KEY" }))
    writeFileSync(join(home, "config.json"), "{")
    await expect(host.readConfig()).rejects.toThrow("invalid JSON")
    expect(await host.getExtensions()).toEqual([])
    const value = randomUUID()
    expect(await host.writeSecrets({ providers: { openai: value }, set: { [key.name]: value } })).toEqual({ ok: true })
    const secrets = await host.readSecrets()
    expect(secrets.keys).toContainEqual({ ...key, inFile: true })
    expect(secrets.providers.openai).toMatchObject({ inFile: true })
    expect(JSON.stringify(secrets)).not.toContain(value)
    await host.writeSecrets({ remove: [key.name] })
    expect((await host.readSecrets()).keys).not.toContainEqual(expect.objectContaining({ name: key.name }))
  })

  it("surfaces config filesystem errors when inspecting extensions or secrets", async () => {
    mkdirSync(join(home, "config.json"))
    await expect(host.getExtensions()).rejects.toMatchObject({ code: "EISDIR" })
    await expect(host.readSecrets()).rejects.toMatchObject({ code: "EISDIR" })
  })
})
