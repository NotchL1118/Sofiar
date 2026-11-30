import type { PanelContext } from "@sofia/panel"
import { SegmentedControl } from "@sofia/panel/react"
import { useEffect, useMemo, useState } from "react"
import { Check, Columns2, Eye, FileText, Pencil, RotateCcw, Save } from "lucide-react"
import { MarkdownPreview } from "./MarkdownPreview"

interface PanelComponentProps {
  ctx: PanelContext
}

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

function draftKey(file: PersonaFile) {
  return `sofia.persona.draft.${file.file}`
}

export function updateDraft(file: PersonaFile, draft: string, latest = file): DocumentState {
  const clean = file.file === latest.file && draft === latest.content
  try {
    if (clean) sessionStorage.removeItem(draftKey(file))
    else sessionStorage.setItem(draftKey(file), JSON.stringify({ file, draft }))
  } catch { /* 禁用存储时仍可在当前页面编辑。 */ }
  if (clean) return { file: latest, draft }
  return { file, draft, conflict: sameFile(file, latest) ? undefined : latest }
}

export function restoreDraft(latest: PersonaFile): DocumentState {
  try {
    const raw = sessionStorage.getItem(draftKey(latest))
    if (raw !== null) {
      const saved = JSON.parse(raw)
      if (saved?.file?.file === latest.file && typeof saved.file.content === "string" &&
          typeof saved.file.exists === "boolean" && typeof saved.draft === "string") {
        return updateDraft(saved.file, saved.draft, latest)
      }
    }
  } catch { /* 存储不可用或草稿损坏时读取磁盘版本。 */ }
  return { file: latest, draft: latest.content }
}

// 切页时保存请求可以继续；重新挂载须等它结束，再读取文件和草稿。
let pendingSave: Promise<void> | undefined

export default function Persona({ ctx }: PanelComponentProps) {
  const [document, setDocument] = useState<DocumentState | null>(null)
  const file = document?.file
  const draft = document?.draft ?? ""
  const [mode, setMode] = useState<(typeof modes)[number]["id"]>("split")
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const dirty = Boolean(file && (document?.conflict || draft !== file.content))
  useEffect(() => {
    const controller = new AbortController()
    setError("")
    async function load() {
      await pendingSave
      if (controller.signal.aborted) return
      const latest = await ctx.api<PersonaFile>("/file", { signal: controller.signal })
      if (!controller.signal.aborted) setDocument(restoreDraft(latest))
    }
    load().catch((err: Error) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [attempt, ctx])

  const { chars, tokens } = useMemo(() => {
    let chars = 0
    let ascii = 0
    for (const char of draft) {
      chars++
      if (char.charCodeAt(0) <= 127) ascii++
    }
    return { chars, tokens: chars - ascii + Math.ceil(ascii / 4) }
  }, [draft])

  async function saveFile(base: PersonaFile, content: string) {
    const latest = await ctx.api<PersonaFile>("/file")
    if (!sameFile(base, latest)) {
      setDocument(updateDraft(base, content, latest))
      return
    }
    const saved = await ctx.api<{ file: string }>("/file", { method: "PUT", body: { content } })
    setDocument(updateDraft({ file: saved.file, exists: true, content }, content))
    ctx.notify("人设已保存，下个 Run 生效。")
  }

  function save() {
    if (pendingSave || !file) return
    setSaving(true)
    pendingSave = saveFile(file, draft).catch(err => {
      ctx.notify(`人设保存失败：${err instanceof Error ? err.message : String(err)}`, true)
    }).finally(() => {
      pendingSave = undefined
      setSaving(false)
    })
  }

  return <section className="persona-page">
    <div className="page-head"><div><h1>人设设定</h1><p className="page-caption muted">编辑 Sofia 在下个 Run 读取的人设 Section。</p></div></div>
    {!file ? <div className="panel empty-state" role="status">
      {error ? <><p>无法读取人设：{error}</p><button className="btn" onClick={() => setAttempt(attempt + 1)}>重新读取</button></> : "正在读取人设…"}
    </div> : <section className="panel persona-workspace">
      {document?.conflict && <div className="persona-conflict" role="alert">
        <span>{document.conflict.file !== file.file ? `当前人设文件已切换为 ${document.conflict.file}。` : "磁盘上的人设已有更新。"}编辑区保留了你的草稿。</span>
        <button className="btn" onClick={() => {
          const latest = document.conflict!
          updateDraft(file, file.content)
          setDocument(latest.file === file.file ? { file: latest, draft: latest.content } : restoreDraft(latest))
        }}>放弃草稿并载入</button>
        {document.conflict.file === file.file && <button className="btn" onClick={() => setDocument(updateDraft(document.conflict!, draft))}>保留我的草稿</button>}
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
          <button className="btn" disabled={!dirty || saving || Boolean(document?.conflict)} onClick={() => setDocument(updateDraft(file, file.content))}><RotateCcw size={14} />重置</button>
          <button className="btn btn-primary" disabled={saving || Boolean(document?.conflict) || (file.exists && !dirty)} onClick={save}><Save size={15} />{saving ? "保存中…" : "保存人设（下个 Run 即时生效）"}</button>
        </div>
      </div>
      <div className={`persona-panes persona-panes-${mode}`}>
        {mode !== "preview" && <div className="persona-pane">
          <div className="persona-pane-title"><Pencil size={15} /><label htmlFor="persona-source">Markdown 源文</label>{dirty && <span className="persona-modified">有未保存修改</span>}</div>
          <textarea className="persona-editor" id="persona-source" value={draft} disabled={saving} onChange={e => setDocument(updateDraft(file, e.target.value, document?.conflict))} spellCheck={false} placeholder="在这里写下 Sofia 的人设…" />
        </div>}
        {mode !== "edit" && <div className="persona-pane">
          <div className="persona-pane-title"><Eye size={16} />实时预览{!dirty && file.exists && <span className="persona-saved"><Check size={13} />已保存</span>}</div>
          <MarkdownPreview content={draft} />
        </div>}
      </div>
    </section>}
  </section>
}
