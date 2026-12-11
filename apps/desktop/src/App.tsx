import { useCallback, useEffect, useRef, useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { ImagePlus, X } from "lucide-react"
import { WindowBar } from "./Stage"
import { SpeechCard } from "./SpeechCard"
import { AvatarView } from "./AvatarView"
import { GlanceBlink } from "./GlanceBlink"
import { ChatStream } from "./ChatStream"
import { Composer, useAttachments } from "./Composer"
import { Settings, type SettingsPage } from "./Settings"
import { imageUrl } from "./images"
import type { ChatImage } from "./protocol"
import { useStageLayout, useTheme } from "./preferences"
import { useAvatarSession } from "./useAvatarSession"
import { glanceNow, glanceReady, useGlanceBlink, useGlanceState } from "./useGlance"
import type { Launcher } from "./useLauncher"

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
  const { launcher, presence, active, desktop, url, onReady, onPoseIdle } = useAvatarSession("stage")
  const api = window.sofiaLauncher
  const theme = useTheme()
  const layout = useStageLayout()
  const { collapsed, stageLayout, stageScene } = layout
  const windowLayout = collapsed ? "plain" : stageLayout
  const scene = stageScene === "auto" ? (theme.resolvedTheme === "dark" ? "night" : "sunlit") : stageScene
  const [showHistory, setShowHistory] = useState(false)
  const historyOpen = windowLayout === "theater" && showHistory
  const historyButton = useRef<HTMLButtonElement>(null)
  const closeHistory = useCallback(() => {
    setShowHistory(false)
    historyButton.current!.focus()
  }, [])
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
  useEffect(() => api?.onOpenSettings(() => openSettings()), [api, openSettings])
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault()
        openSettings()
      } else if (event.key === "Escape" && view === "settings") {
        closeSettings()
      } else if (event.key === "Escape" && historyOpen && lightbox === null) {
        closeHistory()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [openSettings, closeSettings, closeHistory, view, historyOpen, lightbox])
  const glance = useGlanceState(api)
  const blink = useGlanceBlink(api)
  const glanceTool = glance?.settings.enabled
    ? { look: glanceReady(glance) ? () => glanceNow(api!, desktop.reportError) : undefined }
    : undefined
  const connected = active && desktop.connection === "online"
  const status = desktop.chat.runState
  const statusText = status === "idle" ? "在线" : status === "thinking" ? "正在思考…" : "正在输入…"

  return <>
    <div className="desktop-app" data-layout={windowLayout} data-scene={scene} data-history={historyOpen || undefined} inert={view === "settings"}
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
      {view === "chat" && <WindowBar layout={layout} statusText={statusText} devHome={launcher && !launcher.isDefaultHome ? launcher.home : undefined}
        historyOpen={historyOpen} historyButton={historyButton} toggleHistory={() => setShowHistory(open => !open)}
        openOverlay={api && (() => api.setPresenceMode("overlay").catch(error => desktop.reportError(error.message)))}
        settingsButton={settingsButton} openSettings={openSettings} />}
      <aside className="stage" id="stage" hidden={collapsed} aria-label="陪伴舞台">
        {active && presence && <AvatarView mode="stage" modelUrl={presence.modelUrl}
          view={{ visible: !collapsed && view === "chat", runState: status, speaking: desktop.speaking,
            theme: theme.resolvedTheme, stageSide: "left", framing: stageLayout === "theater" ? "theater" : "full", snappedEdge: presence.snappedEdge,
            followPointer: presence.followPointer }}
          initialCue={{ emotion: presence.emotion, blush: presence.blush, posture: presence.posture }}
          lastCue={desktop.lastCue} onReady={onReady} onTouch={desktop.sendTouch} onPoseIdle={onPoseIdle} />}
        {blink > 0 && <GlanceBlink key={blink} />}
        {windowLayout === "side" && <div className="stage-nameplate">Sofia<span className="stage-status" role="status">{statusText}</span></div>}
      </aside>
      {windowLayout === "theater" && !historyOpen && <SpeechCard desktop={desktop} statusText={statusText} preview={preview} />}
      <main className="chat-pane" id="chat-pane" tabIndex={-1}>
        {historyOpen && <header className="history-header">
          <h2>对话记录</h2>
          <button type="button" className="icon-button" aria-label="收起对话记录" onClick={closeHistory}><X /></button>
        </header>}
        {(windowLayout !== "theater" || historyOpen) && <ChatStream desktop={desktop} preview={preview} />}
        <div className="chat-dock">
          {launcher && launcher.status !== "running" && <ServiceBanner launcher={launcher} openSettings={openSettings} reportError={desktop.reportError} />}
          <Composer uploads={uploads} connected={connected} active={status !== "idle"}
            say={desktop.say} stop={desktop.stop} newSession={desktop.newSession} preview={preview} glance={glanceTool} />
        </div>
      </main>
      {dragging && <div className="drop-overlay"><ImagePlus size={30} /><span>松开以添加图片</span></div>}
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
    {page && <Settings page={page} onNavigate={setPage} active={active && view === "settings"} close={closeSettings} launcher={launcher} presence={presence}
      theme={theme} layout={layout} desktopUrl={url} />}
  </>
}
