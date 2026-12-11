import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { ArrowUp, Expand, Eye, EyeOff, GripHorizontal, MessageCircle, Moon } from "lucide-react"
import { AvatarView, type AvatarHandle } from "./AvatarView"
import { useCommandHints } from "./commands"
import { imageUrl } from "./images"
import { useOverlayBubbleSeconds, useTheme } from "./preferences"
import { createOverlayInteraction } from "./overlay-pointer"
import { GlanceBlink } from "./GlanceBlink"
import { ToolButton } from "./ToolButton"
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
  useEffect(() => api.onCursor(({ x, y }) => avatar.current?.pointAt(x, y)), [api])
  const [quick, setQuick] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState("")
  const hints = useCommandHints(text, setText)
  const report = (error: Error) => desktop.reportError(error.message)
  const restore = () => { void api.setPresenceMode("stage").catch(report) }
  function focusQuick() {
    setQuick(true)
    input.current?.focus()
  }
  useEffect(() => api.onQuickReply(focusQuick), [api])
  useEffect(() => {
    if (quick) input.current?.focus()
  }, [quick])
  const thinking = !presence.dnd && desktop.chat.runState === "thinking"
  const hasSpeech = !presence.dnd && (desktop.overlayBubbles.length > 0 || thinking)
  useLayoutEffect(() => {
    pointer.current?.refresh()
  }, [desktop.overlayBubbles, hasSpeech, thinking, quick, !!hints.list])
  const online = desktop.connection === "online"
  const glance = useGlanceState(api)
  const blink = useGlanceBlink(api)
  return <main className="overlay-app" data-engaged={engaged || quick} aria-label="Sofia 桌面驻留"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
        setQuick(false)
      }
    }}>
    <AvatarView mode="overlay" modelUrl={presence.modelUrl}
      view={{ visible: true, runState: desktop.chat.runState, speaking: desktop.speaking,
        theme: resolvedTheme, stageSide: "left", framing: "full", snappedEdge: presence.snappedEdge,
        followPointer: presence.followPointer }}
      initialCue={{ emotion: presence.emotion, blush: presence.blush, posture: presence.posture }}
      lastCue={desktop.lastCue} onReady={onReady} onTouch={desktop.sendTouch} onPoseIdle={session.onPoseIdle} handleRef={avatar} />
    {blink > 0 && <GlanceBlink key={blink} />}
    <div className={`overlay-speech${hasSpeech ? " overlay-ui" : ""}`} role="log" aria-label="桌宠对话"
      style={{ "--bubble-stay": `${bubbleSeconds}s` } as CSSProperties}>
      {!presence.dnd && desktop.overlayBubbles.map(bubble => {
        const timed = !bubble.proactive && bubbleSeconds > 0
        return <div key={bubble.id} ref={scrollNewBubbleIntoView} className="overlay-bubble" data-role={bubble.role}
          data-timed={timed || undefined} onAnimationEnd={timed ? () => desktop.dismissBubble(bubble.id) : undefined}>
          <button type="button" className="overlay-bubble-reply" title="点击回复，双击打开聊天窗口" onClick={focusQuick} onDoubleClick={restore}>
            <span className="sr-only">{bubble.role === "me" ? "我：" : "Sofia："}</span>
            {bubble.images?.length ? <span className="overlay-bubble-images">
              {bubble.images.map((img, i) => <img key={i} src={imageUrl(img)} alt={`聊天图片 ${i + 1}`}
                onLoad={event => scrollNewBubbleIntoView(event.currentTarget.closest(".overlay-bubble"))} />)}
            </span> : null}
            {bubble.text && <span>{bubble.text}</span>}
          </button>
          {bubble.proactive && <button type="button" className="overlay-bubble-close" aria-label="关闭主动留言" onClick={event => {
            event.stopPropagation()
            desktop.dismissBubble(bubble.id)
          }}>×</button>}
        </div>
      })}
      {thinking && <div ref={scrollNewBubbleIntoView} className="overlay-thinking thinking-bubble" role="status" aria-label="Sofia 正在思考"><i /><i /><i /></div>}
    </div>
    {quick && <form className="overlay-quick overlay-ui" aria-label="快速回复" onSubmit={event => {
      event.preventDefault()
      const message = text.trim()
      if (message && desktop.say(message, [])) {
        setText("")
        setQuick(false)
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
      <ToolButton className="icon-button overlay-grip" tip="拖动形象" aria-label="拖动形象"
        onPointerDown={event => pointer.current?.drag(event, "start")} onPointerMove={event => pointer.current?.drag(event, "move")}
        onPointerUp={event => pointer.current?.drag(event, "end")} onPointerCancel={event => pointer.current?.drag(event, "end")}
        onLostPointerCapture={event => pointer.current?.drag(event, "end")}><GripHorizontal /></ToolButton>
      <ToolButton className="icon-button" tip="快速回复" aria-label="快速回复" aria-expanded={quick}
        onClick={() => { if (quick) setQuick(false); else focusQuick() }}><MessageCircle /></ToolButton>
      {glance?.settings.enabled && <ToolButton className="icon-button" tip={glanceReady(glance) ? "让 Sofia 看一眼屏幕" : "屏幕监控未就绪"}
        aria-label="让 Sofia 看一眼屏幕" disabled={!glanceReady(glance)} onClick={() => glanceNow(api, desktop.reportError)}><Eye /></ToolButton>}
      <ToolButton className="icon-button" tip="打开聊天窗口" aria-label="打开聊天窗口" onClick={restore}><Expand /></ToolButton>
      <span className="overlay-capsule-divider" aria-hidden="true" />
      <ToolButton className="icon-button" tip={presence.dnd ? "关闭专注勿扰" : "专注勿扰"} aria-label="专注勿扰"
        aria-pressed={presence.dnd} onClick={() => { void api.updateAvatarState({ dnd: !presence.dnd }).catch(report) }}><Moon /></ToolButton>
      <ToolButton className="icon-button" tip="隐藏形象" aria-label="隐藏形象"
        onClick={() => { void api.setPresenceMode("hidden").catch(report) }}><EyeOff /></ToolButton>
    </div>
  </main>
}

export function OverlayApp() {
  const session = useAvatarSession("overlay")
  const api = window.sofiaLauncher
  if (!session.active || !session.presence || !api) return null
  return <Overlay session={session} api={api} presence={session.presence} />
}
