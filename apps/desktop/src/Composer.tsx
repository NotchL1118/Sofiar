import { useRef, useState } from "react"
import { ArrowUp, Eye, ImagePlus, LoaderCircle, MessageSquarePlus, Square, X } from "lucide-react"
import { useCommandHints } from "./commands"
import { imageUrl, MAX_IMAGES, prepareImage } from "./images"
import type { ChatImage } from "./protocol"
import { ToolButton } from "./ToolButton"

interface Attachment {
  id: string
  image?: ChatImage
}
export function useAttachments(reportError: (message: string) => void) {
  const current = useRef<Attachment[]>([])
  const [attachments, setAttachments] = useState(current.current)
  function update(next: Attachment[]) {
    current.current = next
    setAttachments(next)
  }
  function remove(id: string) { update(current.current.filter(item => item.id !== id)) }
  function addFiles(files: File[]) {
    const images = files.filter(file => file.type.startsWith("image/"))
    const accepted = images.slice(0, MAX_IMAGES - current.current.length)
    if (images.length > accepted.length) reportError(`一条消息最多可附 ${MAX_IMAGES} 张图片。`)
    const slots = accepted.map(() => ({ id: crypto.randomUUID() }))
    update([...current.current, ...slots])
    accepted.forEach(async (file, i) => {
      const id = slots[i]!.id
      try {
        const image = await prepareImage(file)
        update(current.current.map(item => item.id === id ? { id, image } : item))
      } catch {
        remove(id)
        reportError("这张图片读取失败，请重新选择。")
      }
    })
  }
  return { attachments, addFiles, remove, clear: () => update([]) }
}

interface ComposerProps {
  uploads: ReturnType<typeof useAttachments>
  connected: boolean
  active: boolean
  say: (text: string, images: ChatImage[]) => boolean
  stop: () => void
  newSession: () => void
  preview: (image: ChatImage) => void
  /** Present while screen Glances are switched on; `look` is undefined until one can be taken. */
  glance?: { look?: () => void }
}

export function Composer({ uploads, connected, active, say, stop, newSession, preview, glance }: ComposerProps) {
  const [draft, setDraft] = useState("")
  const hints = useCommandHints(draft, setDraft)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const busy = uploads.attachments.some(item => !item.image)
  const canSend = connected && !busy && Boolean(draft.trim() || uploads.attachments.length)
  function submit() {
    if (!canSend) return
    const images = uploads.attachments.flatMap(item => item.image ? [item.image] : [])
    if (say(draft.trim(), images)) {
      setDraft("")
      uploads.clear()
      textarea.current?.focus()
    }
  }
  return <footer className="composer-area">
    <form className="composer" onSubmit={event => { event.preventDefault(); submit() }}>
      {uploads.attachments.length > 0 && <div className="attachment-strip">
        {uploads.attachments.map(({ id, image }, i) => <div className="attachment" key={id}>
          {image ? <button type="button" onClick={() => preview(image)} aria-label={`预览附件 ${i + 1}`}>
            <img src={imageUrl(image)} alt={`待发送图片 ${i + 1}`} />
          </button> : <LoaderCircle aria-label="图片处理中" size={18} />}
          <button className="remove-attachment" type="button" aria-label={`移除附件 ${i + 1}`} onClick={() => uploads.remove(id)}><X size={12} /></button>
        </div>)}
      </div>}
      {hints.list}
      <textarea ref={textarea} rows={1} aria-label="消息正文" {...hints.inputProps}
        placeholder={connected ? "和 Sofia 说点什么…" : "未连接，消息暂时发不出去"}
        onKeyDown={event => {
          if (hints.onKeyDown(event)) return
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault()
            submit()
          }
        }}
        onPaste={event => {
          const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"))
          if (files.length) { event.preventDefault(); uploads.addFiles(files) }
        }} />
      <div className="composer-actions">
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={e => {
          uploads.addFiles(Array.from(e.target.files ?? []))
          e.target.value = ""
        }} />
        <div className="composer-tools">
          <ToolButton className="icon-button" tip="添加图片" aria-label="添加图片" onClick={() => picker.current?.click()}><ImagePlus size={17} /></ToolButton>
          <ToolButton className="icon-button" tip={connected ? "开启新会话" : "连接后可开启新会话"} aria-label="开启新会话" disabled={!connected} onClick={newSession}><MessageSquarePlus size={17} /></ToolButton>
          {glance && <ToolButton className="icon-button" tip={glance.look ? "让 Sofia 看一眼屏幕" : "屏幕监控未就绪"} aria-label="让 Sofia 看一眼屏幕"
            disabled={!glance.look} onClick={glance.look}><Eye size={17} /></ToolButton>}
        </div>
        <span className="composer-hint">Enter 发送 · Shift + Enter 换行</span>
        {active
          ? <ToolButton tip="停止回复" aria-label="停止回复" className="send-button stop-button" onClick={stop} disabled={!connected}><Square size={13} fill="currentColor" /></ToolButton>
          : <ToolButton className="send-button" type="submit" tip={connected ? "发送消息" : "连接后可发送"} aria-label="发送消息" disabled={!canSend}><ArrowUp size={16} strokeWidth={2.2} /></ToolButton>}
      </div>
    </form>
  </footer>
}
