import { useEffect, useRef, useState } from "react"
import { ArrowUp, CornerDownLeft, ImagePlus, LoaderCircle, Square, X } from "lucide-react"
import { imageUrl, MAX_IMAGES, prepareImage } from "./images"
import type { ChatImage } from "./protocol"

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
  preview: (image: ChatImage) => void
}

export function Composer({ uploads, connected, active, say, stop, preview }: ComposerProps) {
  const [draft, setDraft] = useState("")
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
  useEffect(() => {
    if (textarea.current) {
      textarea.current.style.height = "auto"
      textarea.current.style.height = Math.min(122, textarea.current.scrollHeight) + "px"
    }
  }, [draft])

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
      <textarea ref={textarea} rows={1} aria-label="消息正文" placeholder="和 Sofia 说点什么…" value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={event => {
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
        <button type="button" className="icon-button attach-button" title="添加图片" aria-label="添加图片" onClick={() => picker.current?.click()}><ImagePlus size={19} /></button>
        <span className="composer-hint"><CornerDownLeft size={12} /> 发送 <span>·</span> Shift + Enter 换行</span>
        {active && <button type="button" title="停止回复" aria-label="停止回复" className="icon-button stop-button" onClick={stop} disabled={!connected}><Square size={15} fill="currentColor" /></button>}
        <button className="send-button" type="submit" title={connected ? "发送消息" : "连接后可发送"} aria-label="发送消息" disabled={!canSend}><ArrowUp size={19} strokeWidth={2.1} /></button>
      </div>
    </form>
  </footer>
}
