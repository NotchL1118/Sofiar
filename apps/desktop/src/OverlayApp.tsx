import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { ArrowUp, Expand, Eye, EyeOff, GripHorizontal, MessageCircle, Moon } from "lucide-react"
import { AvatarView, type AvatarHandle } from "./AvatarView"
import { useCommandHints } from "./commands"
import { useOverlayBubbleSeconds, useTheme } from "./preferences"
import { createOverlayInteraction } from "./overlay-pointer"
import { GlanceBlink } from "./GlanceBlink"
import { useAvatarSession } from "./useAvatarSession"
import { glanceNow, glanceReady, useGlanceBlink, useGlanceState } from "./useGlance"
import type { SofiaLauncherAPI } from "./useLauncher"

function scrollNewBubbleIntoView(bubble: HTMLElement | null) {
  const list = bubble?.parentElement
  if (list) list.scrollTop = list.scrollHeight
}

type Session = ReturnType<typeof useAvatarSession>
function Overlay({ session, api, presence }: {
  session: Session
  api: SofiaLauncherAPI
  presence: NonNullable<Session["presence"]>
}) {
  const { desktop, onReady } = session
  const { resolvedTheme } = useTheme()
  const [bubbleSeconds] = useOverlayBubbleSeconds()
  const avatar = useRef<AvatarHandle | null>(null)
  const pointer = useRef<ReturnType<typeof createOverlayInteraction> | null>(null)
  const [engaged, setEngaged] = useState(false)
  useEffect(() => {
    const interaction = createOverlayInteraction({
      pick: (x, y) => avatar.current?.hitTest(x, y) != null,
      onHit: api.setOverlayHit,
      onEngaged: setEngaged,
      onDrag: api.dragOverlay,
      onDragVelocity: (vx, vy) => avatar.current?.applyDragVelocity(vx, vy),
    })
    pointer.current = interaction
    return () => {
      interaction.stop()
      pointer.current = null
    }
  }, [api])
  const [panel, setPanel] = useState<"menu" | "reply" | null>(null)
  const quick = panel === "reply"
  const menu = panel === "menu"
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState("")
  const hints = useCommandHints(text, setText)
  const grip = useRef<HTMLButtonElement>(null)
  const menuItem = useRef<HTMLButtonElement>(null)
  const report = (error: Error) => desktop.reportError(error.message)
  const restore = () => { void api.setPresenceMode("stage").catch(report) }
  function focusQuick() {
    setPanel("reply")
    input.current?.focus()
  }
  useEffect(() => api.onQuickReply(focusQuick), [api])
  useEffect(() => {
    if (quick) input.current?.focus()
    if (menu) menuItem.current?.focus()
  }, [quick, menu])
  const thinking = !presence.dnd && desktop.chat.runState === "thinking"
  const hasSpeech = !presence.dnd && (desktop.overlayBubbles.length > 0 || thinking)
  useLayoutEffect(() => {
    pointer.current?.refresh()
  }, [desktop.overlayBubbles, hasSpeech, thinking, panel, !!hints.list])
  const online = desktop.connection === "online"
  const glance = useGlanceState(api)
  const blink = useGlanceBlink(api)
  return <main className="overlay-app" data-engaged={engaged || menu || quick} aria-label="Sofia 桌面驻留"
    onContextMenu={event => {
      if (!pointer.current?.canOpenMenu(event.target, event.clientX, event.clientY)) return
      event.preventDefault()
      setPanel("menu")
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
        setPanel(null)
        if (menu) grip.current?.focus()
      }
    }}>
    <AvatarView mode="overlay" modelUrl={presence.modelUrl}
      view={{ visible: true, runState: desktop.chat.runState, speaking: desktop.speaking,
        theme: resolvedTheme, stageSide: "left", framing: "full", snappedEdge: presence.snappedEdge }}
      initialCue={{ emotion: presence.emotion, blush: presence.blush, posture: presence.posture }}
      lastCue={desktop.lastCue} onReady={onReady} onTouch={desktop.sendTouch} handleRef={avatar} />
    {blink > 0 && <GlanceBlink key={blink} />}
    <div className={`overlay-speech${hasSpeech ? " overlay-ui" : ""}`} role="log" aria-label="桌宠对话"
      data-timed={bubbleSeconds > 0 || undefined} style={{ "--bubble-stay": `${bubbleSeconds}s` } as CSSProperties}>
      {!presence.dnd && desktop.overlayBubbles.map(bubble =>
        <button key={bubble.id} ref={scrollNewBubbleIntoView} type="button" className="overlay-bubble" data-role={bubble.role}
          title="点击回复，双击打开聊天窗口" onClick={focusQuick} onDoubleClick={restore}
          onAnimationEnd={bubbleSeconds > 0 ? () => desktop.dismissBubble(bubble.id) : undefined}>
          <span className="sr-only">{bubble.role === "me" ? "我：" : "Sofia："}</span><span>{bubble.text}</span>
        </button>)}
      {thinking && <div ref={scrollNewBubbleIntoView} className="overlay-thinking thinking-bubble" role="status" aria-label="Sofia 正在思考"><i /><i /><i /></div>}
    </div>
    {menu && <div className="overlay-menu overlay-ui" role="group" aria-label="驻留选项"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPanel(null) }}>
      <button type="button" ref={menuItem} aria-pressed={presence.dnd} onClick={() => {
        setPanel(null)
        void api.updateAvatarState({ dnd: !presence.dnd }).catch(report)
      }}><Moon size={15} />专注勿扰{presence.dnd && <span>✓</span>}</button>
      <button type="button" onClick={() => { void api.setPresenceMode("hidden").catch(report) }}><EyeOff size={15} />隐藏形象</button>
    </div>}
    {quick && <form className="overlay-quick overlay-ui" aria-label="快速回复" onSubmit={event => {
      event.preventDefault()
      const message = text.trim()
      if (message && desktop.say(message, [])) {
        setText("")
        setPanel(null)
      }
    }}>
      {hints.list}
      <input ref={input} type="text" aria-label="快速回复" {...hints.inputProps}
        placeholder={online ? "给 Sofia 留句话…" : "正在等待连接…"} onKeyDown={event => {
          if (hints.onKeyDown(event)) return
          if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
        }} />
      <button className="send-button" aria-label="发送回复" disabled={!online || !text.trim()}><ArrowUp size={16} /></button>
    </form>}
    {desktop.chat.error && <p className="overlay-error overlay-ui" role="alert">{desktop.chat.error}</p>}
    <div className="overlay-capsule overlay-ui" role="group" aria-label="驻留控制">
      <button type="button" ref={grip} className="icon-button overlay-grip" title="拖动形象，右键打开驻留选项" aria-label="拖动形象"
        onPointerDown={event => pointer.current?.drag(event, "start")} onPointerMove={event => pointer.current?.drag(event, "move")}
        onPointerUp={event => pointer.current?.drag(event, "end")} onPointerCancel={event => pointer.current?.drag(event, "end")}
        onLostPointerCapture={event => pointer.current?.drag(event, "end")}><GripHorizontal /></button>
      <button type="button" className="icon-button" title="快速回复" aria-label="快速回复" aria-expanded={quick}
        onClick={() => { if (quick) setPanel(null); else focusQuick() }}><MessageCircle /></button>
      {glance?.settings.enabled && <button type="button" className="icon-button" title={glanceReady(glance) ? "让 Sofia 看一眼屏幕" : "屏幕监控未就绪"}
        aria-label="让 Sofia 看一眼屏幕" disabled={!glanceReady(glance)} onClick={() => glanceNow(api, desktop.reportError)}><Eye /></button>}
      <button type="button" className="icon-button" title="打开聊天窗口" aria-label="打开聊天窗口" onClick={restore}><Expand /></button>
    </div>
  </main>
}

export function OverlayApp() {
  const session = useAvatarSession("overlay")
  const api = window.sofiaLauncher
  if (!session.active || !session.presence || !api) return null
  return <Overlay session={session} api={api} presence={session.presence} />
}
