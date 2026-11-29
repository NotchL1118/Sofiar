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

function Envelope() {
  return <svg width="92" height="76" viewBox="0 0 100 82" fill="none" aria-hidden="true">
    <g transform="rotate(-9 48 41)" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
      <path d="M22 36 45 20a5 5 0 0 1 6 0l25 16v24a3 3 0 0 1-3 3H25a3 3 0 0 1-3-3Z" fill="var(--me)" />
      <path d="M30 41V22a2 2 0 0 1 2-2h30a2 2 0 0 1 2 2v20L47 52Z" fill="var(--panel)" />
      <path d="M38 29h17m-17 5h10" opacity=".55" />
      <path d="m22 36 25 17 29-17m-53 26 18-16m34 16L55 47" />
      <path d="M49 46c-4-5-8 1 0 5 8-4 4-10 0-5Z" fill="var(--accent)" stroke="none" />
    </g>
    <path d="m77 12 1.5 4.5L83 18l-4.5 1.5L77 24l-1.5-4.5L71 18l4.5-1.5Z" fill="var(--accent)" />
    <circle cx="86" cy="30" r="1.4" fill="currentColor" />
  </svg>
}

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
const day = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" })

const Bubble = memo(function Bubble({ item, preview }: { item: ChatItem; preview: (image: ChatImage) => void }) {
  return <article className={`message-row ${item.role}`} data-message={item.id} aria-label={item.role === "me" ? "我" : "Sofia"}>
    <div className="message-bubble">
      {item.images?.length ? <div className="image-grid">{item.images.map((img, i) =>
        <button key={i} type="button" onClick={() => preview(img)} aria-label={`放大图片 ${i + 1}`}><img src={imageUrl(img)} alt={`聊天图片 ${i + 1}`} /></button>,
      )}</div> : null}
      {item.role === "her" ? <Markdown text={item.text} /> : item.text && <p className="owner-text">{item.text}</p>}
    </div>
    <time className="message-time" dateTime={new Date(item.at).toISOString()}>{clock.format(item.at)}</time>
  </article>
})

export function ChatStream({ desktop, preview }: { desktop: ReturnType<typeof useDesktop>; preview: (image: ChatImage) => void }) {
  const { chat, loadingHistory } = desktop
  return <ScrollViewport historyUpdate={desktop.historyUpdate} loadOlder={desktop.loadOlder}>
    {chat.hasMore && <button type="button" className="history-button" disabled={loadingHistory || desktop.connection !== "online"} onClick={desktop.loadOlder}><ChevronUp size={14} />{loadingHistory ? "加载中…" : "加载更早的对话"}</button>}
    {!chat.items.length && chat.runState === "idle" && <div className="empty-state">
      <div className="empty-emblem"><Envelope /></div>
      <h1>想聊点什么？</h1>
      <p>从一句问候，或一张照片开始。</p>
    </div>}
    {chat.items.map((item, i) => <Fragment key={item.id}>
      {(i === 0 || day.format(chat.items[i - 1]!.at) !== day.format(item.at)) && <div className="day-divider"><span>{day.format(item.at)}</span></div>}
      <Bubble item={item} preview={preview} />
    </Fragment>)}
    {chat.runState !== "idle" && <div className="thinking-bubble" role="status"
      aria-label={chat.runState === "speaking" ? "Sofia 正在输入" : "Sofia 正在思考"}><i /><i /><i /></div>}
    {chat.silenced && <p role="status" key={chat.noticeRevision} className="inline-note silence-note">她听到了，安静地没有接话</p>}
    {chat.error && <p role="alert" className="inline-note error-note">{chat.error}</p>}
  </ScrollViewport>
}
