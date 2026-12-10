import { Input } from "@sofia/panel/react"
import { useState } from "react"
import { KeyRound, Plus } from "lucide-react"
import type { SofiaLauncherAPI } from "../useLauncher"
import { AddName, Section } from "./Fields"
import type { SecretKey, SecretsStatus } from "./model"

export interface SecretActions {
  writeSecrets: SofiaLauncherAPI["writeSecrets"]
  refreshSecrets: () => Promise<SecretsStatus>
  onStored: (key: SecretKey) => void
  notify: (message: string, error?: boolean) => void
}

export function SecretBadges({ inFile, inEnv }: SecretKey) {
  return <>
    {inFile && <span className="badge cfg-good">secrets.json 已设置</span>}
    {inEnv && <span className="badge cfg-good">环境变量已设置</span>}
    {!inFile && !inEnv && <span className="badge">未设置</span>}
  </>
}

export function SecretEditor({ secret, writeSecrets, refreshSecrets, onStored, notify }: SecretActions & { secret: SecretKey }) {
  const { name, inFile } = secret
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)

  async function save(remove: boolean) {
    if (busy || (!remove && !value)) return
    setBusy(true)
    try {
      await writeSecrets(remove ? { remove: [name] } : { set: { [name]: value } })
      setValue("")
      setConfirm(false)
      onStored({ ...secret, inFile: !remove })
      notify(remove ? "已移除文件中的密钥" : "密钥已保存，重启服务后生效")
      try { await refreshSecrets() }
      catch { notify("密钥已更新，暂时无法刷新状态", true) }
    } catch {
      notify("密钥写入失败，请检查数据目录的写入权限", true)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <form className="cfg-secret-row" onSubmit={(e) => { e.preventDefault(); void save(false) }}>
      <Input type="password" aria-label={name + " 新值"} autoComplete="new-password" value={value}
        placeholder="输入新值" disabled={busy} onChange={(e) => setValue(e.target.value)} />
      <button className="btn" disabled={busy || !value}>{busy ? "处理中…" : "保存"}</button>
      {inFile && <button className="btn" type="button" disabled={busy} onClick={() => setConfirm(true)}>移除</button>}
    </form>
    {confirm && inFile && <div className="cfg-actions"><span>从 secrets.json 移除此键？</span>
      <button className="btn" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
      <button className="btn cfg-danger" disabled={busy} onClick={() => void save(true)}>确认移除</button></div>}
  </>
}

export default function Secrets({ keys, ...actions }: SecretActions & { keys: SecretKey[] }) {
  const [custom, setCustom] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const rows = [...keys, ...custom.filter((name) => !keys.some((key) => key.name === name)).map((name) => ({ name, inFile: false, inEnv: false }))]

  return <Section title="扩展密钥" note="扩展按名称读取这里的密钥。保存后写入本地密钥文件，重启服务后生效。模型的 API Key 在「供应商」中管理。"
    action={<button className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={15} />新增自定义密钥</button>}>
    {adding && <div className="cfg-inset"><AddName label="新增密钥" placeholder="密钥键名" unavailable={(name) => rows.some((key) => key.name === name)}
      onAdd={(name) => { setCustom([...custom, name]); setAdding(false) }} /></div>}
    {rows.length === 0 && <p className="empty-state">暂无扩展密钥。</p>}
    {rows.map((key) => <div className="cfg-card-row" key={key.name}>
      <div className="cfg-title"><KeyRound size={15} /><strong>{key.name}</strong><SecretBadges {...key} /></div>
      <SecretEditor {...actions} secret={key} onStored={secret => {
        if (!secret.inFile) setCustom(old => old.filter(name => name !== secret.name))
        actions.onStored(secret)
      }} />
    </div>)}
  </Section>
}
