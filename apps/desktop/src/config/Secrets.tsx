import { Input } from "@sofia/panel/react"
import { useState } from "react"
import { KeyRound, Plus } from "lucide-react"
import type { SofiaLauncherAPI } from "../useLauncher"
import { AddName, Section } from "./Fields"
import { without, type SecretKey, type SecretsStatus } from "./model"

interface Props {
  keys: SecretKey[]
  onKeys: (keys: SecretKey[]) => void
  writeSecrets: SofiaLauncherAPI["writeSecrets"]
  refreshSecrets: () => Promise<SecretsStatus>
  notify: (message: string, error?: boolean) => void
}

export default function Secrets({ keys, onKeys, refreshSecrets, writeSecrets, notify }: Props) {
  const [custom, setCustom] = useState<string[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState("")
  const [confirm, setConfirm] = useState("")
  const rows = [...keys, ...custom.filter((name) => !keys.some((key) => key.name === name)).map((name) => ({ name, inFile: false, inEnv: false }))]
  async function save(name: string, remove: boolean) {
    const value = values[name] ?? ""
    if (busy || (!remove && !value)) return
    setBusy(name)
    try {
      await writeSecrets(remove ? { remove: [name] } : { set: { [name]: value } })
      setValues((old) => without(old, name))
      setConfirm("")
      if (remove) setCustom((old) => old.filter((key) => key !== name))
      onKeys(rows.map((row) => row.name === name ? { ...row, inFile: !remove } : row))
      notify(remove ? "已移除文件中的密钥" : "密钥已保存，重启服务后生效")
      try { await refreshSecrets() }
      catch { notify("密钥已更新，暂时无法刷新状态", true) }
    } catch {
      notify("密钥写入失败，请检查数据目录的写入权限", true)
    } finally {
      setBusy("")
    }
  }
  return <Section title="扩展密钥" note="扩展按名称读取这里的密钥。保存后写入本地密钥文件，重启服务后生效。模型的 API Key 在「供应商」中管理。"
    action={<button className="btn" disabled={!!busy} aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={15} />新增自定义密钥</button>}>
    {adding && <div className="cfg-inset"><AddName label="新增密钥" placeholder="密钥键名" unavailable={(name) => rows.some((key) => key.name === name)}
      onAdd={(name) => { setCustom([...custom, name]); setAdding(false) }} /></div>}
    {rows.length === 0 && <p className="empty-state">当前已安装的扩展无需额外密钥。</p>}
    {rows.map((key) => <div className="cfg-card-row" key={key.name}>
      <div className="cfg-title"><KeyRound size={15} /><strong>{key.name}</strong>
        {key.inFile && <span className="badge cfg-good">secrets.json 已设置</span>}
        {key.inEnv && <span className="badge cfg-good">环境变量已设置</span>}
        {!key.inFile && !key.inEnv && <span className="badge">未设置</span>}
      </div>
      <form className="cfg-secret-row" onSubmit={(e) => { e.preventDefault(); void save(key.name, false) }}>
        <Input type="password" aria-label={key.name + " 新值"} autoComplete="new-password" value={Object.hasOwn(values, key.name) ? values[key.name] : ""}
          placeholder="输入新值" disabled={!!busy} onChange={(e) => setValues({ ...values, [key.name]: e.target.value })} />
        <button className="btn" disabled={!!busy || !Object.hasOwn(values, key.name) || !values[key.name]}>{busy === key.name ? "处理中…" : "保存"}</button>
        {key.inFile && <button className="btn" type="button" disabled={!!busy} onClick={() => setConfirm(key.name)}>移除</button>}
      </form>
      {confirm === key.name && <div className="cfg-actions"><span>从 secrets.json 移除此键？</span>
        <button className="btn" disabled={!!busy} onClick={() => setConfirm("")}>取消</button>
        <button className="btn cfg-danger" disabled={!!busy} onClick={() => void save(key.name, true)}>确认移除</button></div>}
    </div>)}
  </Section>
}
