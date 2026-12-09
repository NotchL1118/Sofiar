import { Component, createRef, Fragment, memo, type ReactNode } from "react"
import { ChevronUp } from "lucide-react"
import { Markdown } from "./markdown"
import { imageUrl } from "./images"
import type { ChatImage, ChatItem } from "./protocol"
import type { useDesktop } from "./useDesktop"

interface ScrollProps {
  historyUpdate: { reset: boolean }
  loadOlder: () => void
  children: ReactNode
}
interface Position {
  height: number
  top: number
  atBottom: boolean
  anchor?: Element
  anchorY?: number
}

// Snapshot the actual viewport immediately before React inserts a history page.
class ScrollViewport extends Component<ScrollProps, Record<string, never>, Position> {
  private viewport = createRef<HTMLDivElement>()
  getSnapshotBeforeUpdate(previous: ScrollProps): Position {
    const el = this.viewport.current!
    const page = previous.historyUpdate !== this.props.historyUpdate && !this.props.historyUpdate.reset
    const anchor = page ? el.querySelector("[data-message]") ?? undefined : undefined
    return {
      top: el.scrollTop, height: el.scrollHeight,
      atBottom: el.scrollHeight - el.clientHeight - el.scrollTop < 48,
      anchor, anchorY: anchor?.getBoundingClientRect().top,
    }
  }
  componentDidUpdate(previous: ScrollProps, _state: Record<string, never>, position: Position) {
    const el = this.viewport.current!
    if (previous.historyUpdate !== this.props.historyUpdate && !this.props.historyUpdate.reset) {
      const delta = position.anchor?.isConnected && position.anchorY !== undefined
        ? position.anchor.getBoundingClientRect().top - position.anchorY
        : el.scrollHeight - position.height
      el.scrollTop = position.top + delta
    } else if (position.atBottom || previous.historyUpdate !== this.props.historyUpdate) {
      el.scrollTop = el.scrollHeight
    }
  }
  render() {
    return <div className="message-stream" ref={this.viewport} onScroll={event => {
      if (event.currentTarget.scrollTop < 55) this.props.loadOlder()
    }}><div className="stream-inner">{this.props.children}</div></div>
  }
}

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
const day = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" })

function timeDivider(at: number, previous: ChatItem | undefined, today: string) {
  const date = day.format(at)
  if (!previous || date !== day.format(previous.at)) {
    return `${date === today ? "今天" : date} ${clock.format(at)}`
  }
  return at - previous.at > 5 * 60_000 ? clock.format(at) : null
}

const Bubble = memo(function Bubble({ item, preview }: { item: ChatItem; preview: (image: ChatImage) => void }) {
  return <article className={`message-row ${item.role}`} data-message={item.id} aria-label={item.role === "me" ? "我" : "Sofia"}>
    {item.proactive && <span className="message-tag" title="Sofia 主动发来的消息">主动留言</span>}
    <div className="message-bubble">
      {item.images?.length ? <div className="image-grid">{item.images.map((img, i) =>
        <button key={i} type="button" onClick={() => preview(img)} aria-label={`放大图片 ${i + 1}`}><img src={imageUrl(img)} alt={`聊天图片 ${i + 1}`} /></button>,
      )}</div> : null}
      {item.text && (item.role === "her" ? <Markdown text={item.text} /> : <p className="owner-text">{item.text}</p>)}
    </div>
    <time className="message-time" dateTime={new Date(item.at).toISOString()}>{clock.format(item.at)}</time>
  </article>
})

export function ChatStream({ desktop, preview }: { desktop: ReturnType<typeof useDesktop>; preview: (image: ChatImage) => void }) {
  const { chat, loadingHistory, connection } = desktop
  const today = day.format(Date.now())
  const disconnected = connection === "offline"
  return <ScrollViewport historyUpdate={desktop.historyUpdate} loadOlder={desktop.loadOlder}>
    {chat.hasMore && <button type="button" className="history-button" disabled={loadingHistory || connection !== "online"} onClick={desktop.loadOlder}><ChevronUp size={14} />{loadingHistory ? "加载中…" : "加载更早的对话"}</button>}
    {!chat.items.length && chat.runState === "idle" && <div className="empty-state">
      <h1>想聊点什么？</h1>
      <p>从一句问候，或一张照片开始。</p>
    </div>}
    {chat.items.map((item, i) => {
      const label = timeDivider(item.at, chat.items[i - 1], today)
      return <Fragment key={item.optimisticId ?? item.id}>
        {label && <div className="time-divider">{label}</div>}
        <Bubble item={item} preview={preview} />
      </Fragment>
    })}
    {chat.runState === "thinking" && <div className="message-row her" role="status" aria-label="Sofia 正在思考">
      <div className="message-bubble thinking-bubble"><i /><i /><i /></div>
    </div>}
    {chat.silenced && <p role="status" className="silence-note">Sofia 看到了，这次没有回复</p>}
    {chat.error && <p role="alert" className="error-note">{chat.error}</p>}
    {disconnected && <p role="status" className="error-note">连接已断开。<button type="button" onClick={desktop.retry}>重新连接</button></p>}
  </ScrollViewport>
}
