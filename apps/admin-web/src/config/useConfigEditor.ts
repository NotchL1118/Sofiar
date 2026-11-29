import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { api, write } from "../api"
import { validateModels, changedSections, parseConfig, pretty, type Catalog, type Config, type ExtensionInfo, type SecretsStatus } from "./model"

interface Props { onSaved: () => void; restart: () => Promise<void>; notify: (message: string, error?: boolean) => void; connected?: boolean }
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const emptySecrets: SecretsStatus = { providers: {}, keys: [] }

export function useConfigEditor({ onSaved, restart, notify, connected }: Props) {
  const [base, setBase] = useState<Config>()
  const [raw, setRaw] = useState("")
  const [catalog, setCatalog] = useState<Catalog>()
  const [info, setInfo] = useState<ExtensionInfo[]>([])
  const [secrets, setSecrets] = useState<SecretsStatus>(emptySecrets)
  const [loadError, setLoadError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [revision, setRevision] = useState(0)
  const [invalidFields, setInvalidFields] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<"save" | "restart" | null>(null)
  const [saveError, setSaveError] = useState("")
  const previousConnection = useRef(connected)
  const loaded = base !== undefined
  const refreshSecrets = useCallback(async () => {
    const next = await api<SecretsStatus>("/api/secrets")
    setSecrets(next)
    return next
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    const options = { signal: abort.signal }
    setLoadError("")
    Promise.all([
      api<Config>("/api/config", options), api<Catalog>("/api/catalog", options),
      api<ExtensionInfo[]>("/api/extensions", options), api<SecretsStatus>("/api/secrets", options),
    ]).then(([config, directory, extensions, secretState]) => {
      if (abort.signal.aborted) return
      setBase(config)
      setRaw(pretty(config))
      setCatalog(directory)
      setInfo(extensions)
      setSecrets(secretState)
    }).catch((cause) => { if (!abort.signal.aborted) setLoadError(errorMessage(cause)) })
    return () => abort.abort()
  }, [attempt])
  useEffect(() => {
    const reopened = previousConnection.current === false && connected
    previousConnection.current = connected
    if (!reopened) return
    if (!loaded) {
      setAttempt((value) => value + 1)
      return
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    Promise.all([api<ExtensionInfo[]>("/api/extensions", options), api<SecretsStatus>("/api/secrets", options)])
      .then(([extensions, presence]) => {
        if (controller.signal.aborted) return
        setInfo(extensions)
        setSecrets(presence)
      }).catch(() => { if (!controller.signal.aborted) notify("已重新连接，扩展与密钥状态读取失败", true) })
    return () => controller.abort()
  }, [connected, loaded, notify])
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
      await write("/api/config", draft)
      saved = true
      setBase(draft)
      onSaved()
      if (withRestart) {
        await restart()
        const [updated, secretState] = await Promise.all([api<ExtensionInfo[]>("/api/extensions"), api<SecretsStatus>("/api/secrets")])
        setInfo(updated)
        setSecrets(secretState)
        onSaved()
      } else {
        try { await refreshSecrets() } catch { /* existing presence stays visible */ }
      }
      notify(withRestart ? "配置已保存，Daemon 已重新连接" : "配置已保存，重启 Daemon 后生效")
    } catch (cause) {
      const message = (saved ? "配置已保存，重新连接或读取状态失败 · " : "配置保存失败 · ") + errorMessage(cause)
      setSaveError(message)
      notify(message, true)
    } finally {
      setBusy(null)
    }
  }
  return { base, catalog, info, draft, raw, secrets, setSecrets, refreshSecrets, change, dirty, invalid, busy, save, saveError, discard,
    error: parsed.error || problem, loadError, retry: () => setAttempt(v => v + 1), changes, revision, invalidFields, reportInvalid,
    editRaw: (value: string) => { setRaw(value); setSaveError(""); setRevision(v => v + 1) } }
}
export type ConfigEditor = ReturnType<typeof useConfigEditor>
