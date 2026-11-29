import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import type { SofiaConfig } from "@sofia/core"
import { HttpError } from "./http.ts"

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

function extensionConfig(config: SofiaConfig, name: string) {
  const entry = config.extensions?.find(({ use }) => use === `@sofia/${name}` || use.endsWith(`/${name}`) || use.endsWith(`/${name}/src/index.ts`))
  return isObject(entry?.config) ? entry.config : {}
}

function writeAtomic(path: string, contents: string, mode?: number) {
  const tmp = `${path}.tmp`
  // 清理上次中断留下的临时文件，独占创建可避免沿符号链接写入。
  rmSync(tmp, { force: true })
  const fd = openSync(tmp, "wx", mode)
  try {
    try {
      writeFileSync(fd, contents)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, path)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

function readStringMap(source: unknown): Record<string, string> {
  const map: Record<string, string> = Object.create(null)
  if (source === undefined) return map
  if (!isObject(source) || !Object.values(source).every((value) => typeof value === "string")) {
    throw new HttpError(500, "secrets.json: expected { providers?, secrets? } string maps")
  }
  return Object.assign(map, source)
}

function readSecrets(path: string): { providers: Record<string, string>; secrets: Record<string, string> } {
  if (!existsSync(path)) return { providers: Object.create(null), secrets: Object.create(null) }
  const contents = readFileSync(path, "utf8")
  let parsed: unknown
  try {
    parsed = JSON.parse(contents)
  } catch {
    // JSON.parse 的报错可能带有密钥原文。
    throw new HttpError(500, "secrets.json: invalid JSON")
  }
  if (!isObject(parsed) || !Object.keys(parsed).every((key) => key === "providers" || key === "secrets")) {
    throw new HttpError(500, "secrets.json: expected { providers?, secrets? } string maps")
  }
  return { providers: readStringMap(parsed.providers), secrets: readStringMap(parsed.secrets) }
}

export async function listSecrets(home: string, config: SofiaConfig) {
  const { providers: storedProviders, secrets } = readSecrets(join(home, "secrets.json"))
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all")
  const ctx = {
    env: async (name: string) => process.env[name],
    fileExists: async (p: string) => existsSync(p.startsWith("~/") ? join(homedir(), p.slice(2)) : p),
  }
  const signal = AbortSignal.timeout(1000)
  const ambient = new Map<string, string>()
  await Promise.all(builtinProviders().map(async (provider) => {
    try {
      const check = await (provider.auth.apiKey?.check ?? provider.auth.apiKey?.resolve)?.({ ctx, signal })
      if (check) ambient.set(provider.id, check.source || provider.auth.apiKey?.name || "env")
    } catch { /* ignore individual ambient probe errors */ }
  }))

  const configuredProviders = isObject(config.providers) ? config.providers : {}
  const providerIds = new Set([...Object.keys(storedProviders), ...Object.keys(configuredProviders), ...ambient.keys()])
  const providers: Record<string, { inFile: boolean; env?: string }> = {}
  for (const id of [...providerIds].sort()) {
    const inFile = Boolean(storedProviders[id])
    const env = ambient.get(id)
    if (inFile || env || Object.hasOwn(configuredProviders, id)) {
      providers[id] = { inFile, ...(env ? { env } : {}) }
    }
  }

  const token = extensionConfig(config, "ext-telegram").tokenSecret
  const names = new Set([...Object.keys(secrets), typeof token === "string" && token ? token : "TELEGRAM_BOT_TOKEN"])
  return {
    providers,
    keys: [...names].sort().map((name) => ({ name, inFile: Boolean(secrets[name]), inEnv: Object.hasOwn(process.env, name) && Boolean(process.env[name]) })),
  }
}

function parseUpdateMap(value: unknown): Record<string, string> {
  if (value === undefined) return {}
  if (!isObject(value)) throw new HttpError(400, "expected providers/set objects and remove array")
  const out: Record<string, string> = Object.create(null)
  for (const [key, item] of Object.entries(value)) {
    if (!key.trim() || typeof item !== "string") throw new HttpError(400, "expected non-empty names and string values")
    out[key] = item
  }
  return out
}

export function updateSecrets(home: string, body: unknown) {
  if (!isObject(body)) throw new HttpError(400, "expected a JSON object")
  const providerUpdates = parseUpdateMap(body.providers)
  const set = parseUpdateMap(body.set)
  const remove = body.remove ?? []
  if (!Array.isArray(remove)) throw new HttpError(400, "expected providers/set objects and remove array")
  let rename: { from: string; to: string } | undefined
  if (body.renameProvider !== undefined) {
    const raw = body.renameProvider
    if (!isObject(raw) || typeof raw.from !== "string" || !raw.from.trim() || typeof raw.to !== "string" || !raw.to.trim()) {
      throw new HttpError(400, "expected renameProvider { from, to }")
    }
    rename = { from: raw.from, to: raw.to }
  }
  const path = join(home, "secrets.json")
  const { providers, secrets } = readSecrets(path)
  if (rename && rename.from !== rename.to && Object.hasOwn(providers, rename.from)) {
    providers[rename.to] = providers[rename.from]!
    delete providers[rename.from]
  }
  for (const [id, value] of Object.entries(providerUpdates)) {
    if (value === "") delete providers[id]
    else providers[id] = value
  }
  for (const [key, value] of Object.entries(set)) {
    if (value === "") delete secrets[key]
    else secrets[key] = value
  }
  for (const key of remove) if (typeof key === "string") delete secrets[key]
  const out = {
    ...(Object.keys(providers).length ? { providers } : {}),
    ...(Object.keys(secrets).length ? { secrets } : {}),
  }
  writeAtomic(path, JSON.stringify(out, null, 2) + "\n", 0o600)
  return { ok: true }
}

function personaPath(home: string, config: SofiaConfig) {
  const configured = extensionConfig(config, "ext-persona").file
  const file = typeof configured === "string" && configured.trim() ? configured : "persona.md"
  const target = resolve(home, file)
  const outside = "persona file must be inside SOFIA_HOME"
  if (!target.startsWith(resolve(home) + sep)) throw new HttpError(400, outside)
  // 新文件也要检查已有父目录的真实位置，符号链接不能越过数据目录。
  let existing = target
  while (!existsSync(existing)) existing = dirname(existing)
  const realHome = realpathSync(home)
  const realTarget = resolve(realpathSync(existing), relative(existing, target))
  if (!realTarget.startsWith(realHome + sep)) throw new HttpError(400, outside)
  const targetStat = statSync(target, { throwIfNoEntry: false })
  for (const path of [join(realHome, "secrets.json"), join(realHome, "secrets.json.tmp")]) {
    const secretStat = statSync(path, { throwIfNoEntry: false })
    if (realTarget === path || (targetStat && secretStat?.dev === targetStat.dev && secretStat.ino === targetStat.ino)) {
      throw new HttpError(400, "persona file cannot be a secrets file")
    }
  }
  return { file, target }
}

export function readPersona(home: string, config: SofiaConfig) {
  const { file, target } = personaPath(home, config)
  const exists = existsSync(target) && statSync(target).isFile()
  return { file, exists, content: exists ? readFileSync(target, "utf8") : "" }
}

export function writePersona(home: string, config: SofiaConfig, body: unknown) {
  if (!isObject(body) || typeof body.content !== "string") throw new HttpError(400, "expected string content")
  const { file, target } = personaPath(home, config)
  mkdirSync(dirname(target), { recursive: true })
  writeAtomic(target, body.content)
  return { ok: true, file }
}
