import { useCallback, useEffect, useMemo, useState } from "react"
import { api, write } from "../api"
import type { SofiaLauncherAPI } from "../useLauncher"
import { validateModels, changedSections, parseConfig, pretty, type Catalog, type Config, type ExtensionInfo, type SecretsStatus } from "./model"

interface Props {
  httpUrl: string
  running: boolean
  connected?: boolean
  onSaved?: () => void
  restart: () => Promise<void>
  notify: (message: string, error?: boolean) => void
}
type ConfigFiles = Pick<SofiaLauncherAPI, "readConfig" | "writeConfig" | "getCatalog" | "getExtensions" | "readSecrets" | "writeSecrets">

function configFiles(httpUrl: string): ConfigFiles {
  return window.sofiaLauncher ?? {
    readConfig: () => api(httpUrl, "/api/config"),
    writeConfig: body => write(httpUrl, "/api/config", body),
    getCatalog: () => api(httpUrl, "/api/catalog"),
    getExtensions: () => api(httpUrl, "/api/extensions"),
    readSecrets: () => api(httpUrl, "/api/secrets"),
    writeSecrets: body => write(httpUrl, "/api/secrets", body),
  }
}

const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const emptySecrets: SecretsStatus = { providers: {}, keys: [] }

export function useConfigEditor({ httpUrl, running, onSaved, restart, notify, connected }: Props, open: boolean) {
  const files = useMemo(() => configFiles(httpUrl), [httpUrl])
  const [base, setBase] = useState<Config>()
  const [raw, setRaw] = useState("")
  const [catalog, setCatalog] = useState<Catalog>()
  const [info, setInfo] = useState<ExtensionInfo[]>([])
  const [secrets, setSecrets] = useState<SecretsStatus>(emptySecrets)
  const [loadError, setLoadError] = useState("")
  const [extensionError, setExtensionError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [revision, setRevision] = useState(0)
  const [invalidFields, setInvalidFields] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<"save" | "restart" | null>(null)
  const [saveError, setSaveError] = useState("")
  const refreshSecrets = useCallback(async () => {
    const next = await files.readSecrets()
    setSecrets(next)
    return next
  }, [files])
  useEffect(() => {
    if (!open || base !== undefined) return
    let active = true
    setLoadError("")
    Promise.all([files.readConfig(), files.getCatalog(), files.readSecrets()]).then(([config, directory, secretState]) => {
      if (!active) return
      setBase(config as Config)
      setRaw(pretty(config))
      setCatalog(directory)
      setSecrets(secretState)
    }).catch(cause => { if (active) setLoadError(errorMessage(cause)) })
    return () => { active = false }
  }, [files, base, attempt, connected, open])

  // Changing the service connection refreshes schemas/status, never the draft.
  useEffect(() => {
    if (!base) return
    let active = true
    const host = window.sofiaLauncher
    const request = host && running
      ? api<ExtensionInfo[]>(httpUrl, "/api/extensions").catch(() => host.getExtensions())
      : files.getExtensions()
    request.then(extensions => {
      if (!active) return
      setInfo(extensions)
      setExtensionError("")
    }).catch(cause => { if (active) setExtensionError(errorMessage(cause)) })
    return () => { active = false }
  }, [httpUrl, files, base, running, connected, attempt])

  const parsed = useMemo(() => {
    try { return { config: parseConfig(raw), error: "" } }
    catch (cause) { return { config: undefined, error: errorMessage(cause) } }
  }, [raw])
  const reportInvalid = useCallback((id: string, invalid: boolean) => {
    setInvalidFields((previous) => {
      if (previous.has(id) === invalid) return previous
      const next = new Set(previous)
      if (invalid) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const draft = parsed.config
  const changes = draft && base ? changedSections(base, draft) : []
  const problem = draft && catalog ? validateModels(draft, catalog, info) : ""
  const invalid = !!parsed.error || !!problem || invalidFields.size > 0
  const dirty = !!base && (draft ? changes.length > 0 || invalidFields.size > 0 : raw !== pretty(base))
  function change(next: Config) {
    setRaw(pretty(next))
    setSaveError("")
  }
  function discard() {
    if (!base) return
    change(base)
    setRevision((value) => value + 1)
    setInvalidFields(new Set())
  }
  async function save(withRestart: boolean) {
    if (!draft || busy || invalid) return
    setBusy(withRestart ? "restart" : "save")
    setSaveError("")
    let saved = false
    try {
      await files.writeConfig(draft)
      saved = true
      setBase(draft)
      onSaved?.()
      if (withRestart) await restart()
      try { await refreshSecrets() } catch { /* keep the last known presence */ }
      notify(withRestart ? "配置已保存，已请求重启服务" : running ? "配置已保存，重启服务后生效" : "配置已保存")
    } catch (cause) {
      const message = (saved ? "配置已保存，重启服务失败 · " : "配置保存失败 · ") + errorMessage(cause)
      setSaveError(message)
      notify(message, true)
    } finally {
      setBusy(null)
    }
  }
  return { base, catalog, info, draft, raw, secrets, setSecrets, refreshSecrets, writeSecrets: files.writeSecrets, change, dirty, invalid, busy, save, saveError, discard,
    error: parsed.error || problem, loadError, extensionError, retry: () => setAttempt(v => v + 1), changes, revision, invalidFields, reportInvalid,
    editRaw: (value: string) => { setRaw(value); setSaveError(""); setRevision(v => v + 1) } }
}
export type ConfigEditor = ReturnType<typeof useConfigEditor>
