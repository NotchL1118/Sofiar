import { SegmentedControl } from "@sofia/panel/react"
import { useEffect, useMemo, useState } from "react"
import { Check, Columns2, Eye, FileText, Pencil, RotateCcw, Save } from "lucide-react"
import { api, write } from "../api"
import { MarkdownPreview } from "./MarkdownPreview"
import "./persona.css"

interface PersonaFile {
  file: string
  exists: boolean
  content: string
}

const modes = [
  { id: "split", name: "分栏", icon: Columns2 },
  { id: "edit", name: "编辑", icon: Pencil },
  { id: "preview", name: "预览", icon: Eye },
] as const

interface DocumentState {
  file: PersonaFile
  draft: string
  conflict?: PersonaFile
}

function sameFile(a: PersonaFile, b: PersonaFile) {
  return a.file === b.file && a.content === b.content && a.exists === b.exists
}

export default function Persona({ notify, active = true }: { notify: (message: string, error?: boolean) => void; active?: boolean }) {
  const [document, setDocument] = useState<DocumentState | null>(null)
  const file = document?.file
  const draft = document?.draft ?? ""
  const [mode, setMode] = useState<(typeof modes)[number]["id"]>("split")
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const dirty = Boolean(file && draft !== file.content)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setError("")
    api<PersonaFile>("/api/persona", { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
        setDocument(current => {
          if (!current || current.draft === current.file.content) return { file: value, draft: value.content }
          return { ...current, conflict: sameFile(current.file, value) ? undefined : value }
        })
      }
    }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [attempt, active])

  const { chars, tokens } = useMemo(() => {
    let chars = 0
    let ascii = 0
    for (const char of draft) {
      chars++
      if (char.charCodeAt(0) <= 127) ascii++
    }
    return { chars, tokens: chars - ascii + Math.ceil(ascii / 4) }
  }, [draft])

  async function save() {
    if (saving || !file) return
    const content = draft
    setSaving(true)
    try {
      const latest = await api<PersonaFile>("/api/persona")
      if (!sameFile(file, latest)) {
        setDocument(current => current && { ...current, conflict: latest })
        return
      }
      const result = await write<{ file: string }>("/api/persona", { content })
      setDocument({ file: { file: result.file, exists: true, content }, draft: content })
      notify("人设已保存，下个 Run 生效。")
    } catch (err) {
      notify(`人设保存失败：${err instanceof Error ? err.message : String(err)}`, true)
    } finally {
      setSaving(false)
    }
  }

  return <section className="persona-page">
    <div className="page-head"><div><h1>人设设定</h1><p className="page-caption muted">编辑 Sofia 在下个 Run 读取的人设 Section。</p></div></div>
    {!file ? <div className="panel empty-state" role="status">
      {error ? <><p>无法读取人设：{error}</p><button className="btn" onClick={() => setAttempt(attempt + 1)}>重新读取</button></> : "正在读取人设…"}
    </div> : <section className="panel persona-workspace">
      {error && <p className="persona-conflict" role="alert">无法更新人设文件信息：{error} <button className="btn" onClick={() => setAttempt(n => n + 1)}>重试</button></p>}
      {document?.conflict && <div className="persona-conflict" role="alert">
        <span>{document.conflict.file !== file.file ? `当前人设文件已切换为 ${document.conflict.file}。` : "磁盘上的人设已有更新。"}编辑区保留了你的草稿。</span>
        <button className="btn" onClick={() => {
          const latest = document.conflict!
          setDocument({ file: latest, draft: latest.content })
        }}>放弃草稿并载入</button>
        {document.conflict.file === file.file && <button className="btn" onClick={() => setDocument({ file: document.conflict!, draft })}>保留我的草稿</button>}
      </div>}
      <div className="persona-toolbar">
        <div className="persona-file">
          <div className="persona-file-name"><FileText size={18} aria-hidden="true" /><strong className="mono">{file.file}</strong>
            <span className="badge">{file.exists ? "文件已存在" : "待创建"}</span></div>
          <p className="persona-count mono">{chars.toLocaleString()} 字符 <span>·</span> 约 {tokens.toLocaleString()} tokens</p>
        </div>
        <SegmentedControl label="人设视图" value={mode} onChange={setMode} options={modes.map(({ id, name, icon: Icon }) =>
          ({ value: id, label: <><Icon size={14} />{name}</> }))} />
        <div className="persona-actions">
          <button className="btn" disabled={!dirty || saving || Boolean(document?.conflict)} onClick={() => setDocument({ file, draft: file.content })}><RotateCcw size={14} />重置</button>
          <button className="btn btn-primary" disabled={saving || Boolean(document?.conflict) || (file.exists && !dirty)} onClick={save}><Save size={15} />{saving ? "保存中…" : "保存人设（下个 Run 即时生效）"}</button>
        </div>
      </div>
      <div className={`persona-panes persona-panes-${mode}`}>
        {mode !== "preview" && <div className="persona-pane">
          <div className="persona-pane-title"><Pencil size={15} /><label htmlFor="persona-source">Markdown 源文</label>{dirty && <span className="persona-modified">有未保存修改</span>}</div>
          <textarea className="persona-editor" id="persona-source" value={draft} disabled={saving} onChange={e => { const value = e.target.value; setDocument(current => current && { ...current, draft: value }) }} spellCheck={false} placeholder="在这里写下 Sofia 的人设…" />
        </div>}
        {mode !== "edit" && <div className="persona-pane">
          <div className="persona-pane-title"><Eye size={16} />实时预览{!dirty && file.exists && <span className="persona-saved"><Check size={13} />已保存</span>}</div>
          <MarkdownPreview content={draft} />
        </div>}
      </div>
    </section>}
  </section>
}
