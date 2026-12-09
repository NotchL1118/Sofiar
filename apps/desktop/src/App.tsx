import { useCallback, useEffect, useRef, useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { ImagePlus, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Settings as SettingsIcon, X } from "lucide-react"
import { Stage } from "./Stage"
import { ChatStream } from "./ChatStream"
import { Composer, useAttachments } from "./Composer"
import { Settings, type SettingsPage } from "./Settings"
import { imageUrl } from "./images"
import type { ChatImage } from "./protocol"
import { defaultUrl, useStageLayout, useTheme } from "./preferences"
import { useDesktop } from "./useDesktop"
import { useLauncher, type Launcher } from "./useLauncher"

function ServiceBanner({ launcher, openSettings, reportError }: {
  launcher: Launcher
  openSettings: (page: SettingsPage) => void
  reportError: (message: string) => void
}) {
  const start = () => launcher.startDaemon().catch(err => reportError(err.message))
  let message, actions
  if (launcher.configError || launcher.status === "error") {
    message = launcher.configError ? "配置文件有误" : "后台服务启动失败"
    actions = <>
      {launcher.configError ? <button onClick={() => openSettings("advanced")}>去检查配置</button> : <button onClick={start}>重试启动</button>}
      <button onClick={() => openSettings("general")}>查看错误详情</button>
    </>
  } else if (!launcher.hasModel) {
    message = "尚未配置主对话模型"
    actions = <button onClick={() => openSettings("models")}>去配置模型</button>
  } else if (launcher.status === "stopped") {
    message = "后台服务未启动"
    actions = <><button onClick={start}>启动后台服务</button><button onClick={() => openSettings("general")}>服务设置</button></>
  } else {
    message = launcher.status === "starting" ? "正在启动后台服务…" : "正在停止后台服务…"
  }
  return <div className="service-banner" role="status"><span>{message}</span>{actions}</div>
}

export function App() {
  const launcher = useLauncher()
  const url = launcher?.desktopUrl ?? defaultUrl
  const theme = useTheme()
  const layout = useStageLayout()
  const { collapsed, stageSide } = layout
  const [avatarReady, setAvatarReady] = useState(false)
  const onReady = useCallback(() => setAvatarReady(true), [])
  const ready = avatarReady && (!window.sofiaLauncher || !!launcher)
  const enabled = ready && (!launcher || launcher.status === "running" || launcher.status === "starting")
  const desktop = useDesktop(url, enabled)
  const uploads = useAttachments(desktop.reportError)
  const [lightbox, setLightbox] = useState<ChatImage | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const preview = useCallback((image: ChatImage) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setLightbox(image)
  }, [])
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [view, setView] = useState<"chat" | "settings">("chat")
  const [page, setPage] = useState<SettingsPage | null>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const openSettings = useCallback((next?: SettingsPage) => {
    setLightbox(null)
    setPage(current => next ?? current ?? "general")
    setView("settings")
  }, [])
  const closeSettings = useCallback(() => {
    setView("chat")
    requestAnimationFrame(() => settingsButton.current?.focus())
  }, [])
  useEffect(() => window.sofiaLauncher?.onOpenSettings(() => openSettings()), [openSettings])
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault()
        openSettings()
      } else if (event.key === "Escape" && view === "settings") {
        closeSettings()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [openSettings, closeSettings, view])
  const StageIcon = stageSide === "left" ? (collapsed ? PanelLeftOpen : PanelLeftClose) : (collapsed ? PanelRightOpen : PanelRightClose)
  const connected = enabled && desktop.connection === "online"
  const status = desktop.chat.runState

  return <>
    <div className={`desktop-app${collapsed ? " is-collapsed" : ""}`} data-stage-side={stageSide} inert={view === "settings"}>
      <Stage runState={status} expression={desktop.expression} motion={desktop.motion} onReady={onReady}
        resolvedTheme={theme.resolvedTheme} stageSide={stageSide} onSwitchSide={() => layout.setStageSide(stageSide === "left" ? "right" : "left")}
        stageWidth={layout.stageWidth} onSaveWidth={layout.saveWidth} />
      <main className="chat-pane" id="chat-pane" tabIndex={-1}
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
          <button type="button" className="icon-button stage-toggle" aria-expanded={!collapsed} aria-controls="stage"
            title={collapsed ? "展开陪伴舞台" : "收起陪伴舞台"} aria-label={collapsed ? "展开陪伴舞台" : "收起陪伴舞台"} onClick={layout.toggle}><StageIcon /></button>
          <div className="header-room">
            Sofia
            {status !== "idle" && <span role="status" className="run-indicator">{status === "thinking" ? "正在思考…" : "正在输入…"}</span>}
          </div>
          <div className="header-tools">{launcher && !launcher.isDefaultHome && <span className="dev-badge" title={`当前使用独立数据目录：${launcher.home}`}>
            DEV · {launcher.home.split(/[\\/]/).filter(Boolean).at(-1) ?? launcher.home}
          </span>}
            <button type="button" ref={settingsButton} className="icon-button settings-trigger" title="设置 (⌘,)" aria-label="打开设置"
              onClick={() => openSettings()}><SettingsIcon /></button>
          </div>
        </header>
        <ChatStream desktop={desktop} preview={preview} />
        {launcher && launcher.status !== "running" && <ServiceBanner launcher={launcher} openSettings={openSettings} reportError={desktop.reportError} />}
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
    {page && <Settings page={page} onNavigate={setPage} active={view === "settings"} close={closeSettings} launcher={launcher}
      theme={theme} layout={layout} desktopUrl={url} />}
  </>
}
