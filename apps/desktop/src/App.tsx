import { useCallback, useRef, useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { ImagePlus, MessageCircle, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Sun, X } from "lucide-react"
import { Stage } from "./Stage"
import { ChatStream } from "./ChatStream"
import { Composer, useAttachments } from "./Composer"
import { ConnectionMenu } from "./ConnectionMenu"
import { imageUrl } from "./images"
import type { ChatImage } from "./protocol"
import { defaultUrl, localEndpoint, readPreference, themeNames, useStageVisibility, useTheme, writePreference } from "./preferences"
import { useDesktop } from "./useDesktop"

export function App() {
  const [url, setUrl] = useState(() => localEndpoint(readPreference("wsUrl") ?? "") ?? defaultUrl)
  const { theme, cycle } = useTheme()
  const { collapsed, toggle } = useStageVisibility()
  const [ready, setReady] = useState(false)
  const onReady = useCallback(() => setReady(true), [])
  const desktop = useDesktop(url, ready)
  const uploads = useAttachments(desktop.reportError)
  const [lightbox, setLightbox] = useState<ChatImage | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const preview = useCallback((image: ChatImage) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setLightbox(image)
  }, [])
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const ThemeIcon = { system: Monitor, dark: Moon, light: Sun }[theme]
  const StageIcon = collapsed ? PanelLeftOpen : PanelLeftClose
  const connected = desktop.connection === "online"
  const status = desktop.chat.runState
  const isMac = /Mac/.test(navigator.platform)

  return <div className={`desktop-app${collapsed ? " is-collapsed" : ""}${isMac ? " is-mac" : ""}`}>
    <Stage connected={connected} runState={status} expression={desktop.expression} motion={desktop.motion} onReady={onReady} />
    <main className="chat-pane"
      onDragEnter={event => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={event => {
        if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy" }
      }}
      onDragLeave={event => {
        event.preventDefault()
        if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false) }
      }}
      onDrop={event => {
        event.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        uploads.addFiles(Array.from(event.dataTransfer.files))
      }}>
      <header className="chat-header">
        <button type="button" className="icon-button stage-toggle" aria-expanded={!collapsed} aria-controls="avatar"
          title={collapsed ? "展开陪伴舞台" : "收起陪伴舞台"} aria-label={collapsed ? "展开陪伴舞台" : "收起陪伴舞台"} onClick={toggle}><StageIcon size={18} /></button>
        <span className="header-room"><MessageCircle size={14} />桌面私聊</span>
        {status !== "idle" && <span role="status" className="run-indicator"><i />{status === "thinking" ? "正在思考…" : "正在输入…"}</span>}
        <div className="header-actions">
          <ConnectionMenu url={url} connection={desktop.connection} apply={(next, restore) => {
            writePreference("wsUrl", restore ? null : next)
            if (url === next) desktop.retry()
            else setUrl(next)
          }} />
          <button className="icon-button" type="button" title={`主题：${themeNames[theme]}（点击切换）`}
            aria-label={`切换主题，当前${themeNames[theme]}`} onClick={cycle}><ThemeIcon size={18} /></button>
        </div>
      </header>
      <ChatStream desktop={desktop} preview={preview} />
      <Composer uploads={uploads} connected={connected} active={status !== "idle"}
        say={desktop.say} stop={desktop.stop} preview={preview} />
      {dragging && <div className="drop-overlay"><ImagePlus size={30} /><span>松开以添加图片</span></div>}
    </main>
    <Dialog.Root open={lightbox !== null} onOpenChange={open => { if (!open) setLightbox(null) }}>
      <Dialog.Portal>
        {/* The viewport already owns scrolling. A CSS backdrop keeps the modal compatible with style-src 'self'. */}
        <div className="lightbox-overlay" aria-hidden="true" />
        <Dialog.Content className="lightbox-content" aria-describedby={undefined} onCloseAutoFocus={event => {
          event.preventDefault()
          opener.current?.focus()
        }}>
          <Dialog.Title className="sr-only">图片预览</Dialog.Title>
          {lightbox && <img src={imageUrl(lightbox)} alt="完整图片" />}
          <Dialog.Close asChild><button type="button" className="lightbox-close" aria-label="关闭图片预览"><X size={22} /></button></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </div>
}
