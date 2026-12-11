import { useLayoutEffect, useRef } from "react"
import { ChatNotices, MessageTime } from "./ChatStream"
import { imageUrl } from "./images"
import { Markdown } from "./markdown"
import type { ChatImage, ChatItem } from "./protocol"
import type { useDesktop } from "./useDesktop"

export function currentTurn(items: ChatItem[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.role === "session") return { owner: undefined, replies: items.slice(i + 1) }
    if (item.role === "me") return { owner: item, replies: items.slice(i + 1) }
    if (item.proactive && !items[i - 1]?.proactive) return { owner: undefined, replies: items.slice(i) }
  }
  return { owner: undefined, replies: items }
}

export function SpeechCard({ desktop, preview, statusText }: {
  desktop: ReturnType<typeof useDesktop>
  preview: (image: ChatImage) => void
  statusText: string
}) {
  const { chat, connection } = desktop
  const { owner, replies } = currentTurn(chat.items)
  const latest = replies.at(-1)
  const lines = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = lines.current!
    el.scrollTop = el.scrollHeight
  }, [chat.items, chat.runState, chat.silenced, chat.error, connection])

  return <section className="speech" aria-label="本轮对话">
    {owner && <div className="heard-row">
      <div className="heard" aria-label="我" tabIndex={0}>
        {owner.images?.length ? <div className="image-grid">{owner.images.map((image, i) =>
          <button key={i} type="button" onClick={() => preview(image)} aria-label={`放大图片 ${i + 1}`}><img src={imageUrl(image)} alt={`聊天图片 ${i + 1}`} /></button>,
        )}</div> : null}
        {owner.text && <p className="owner-text">{owner.text}</p>}
      </div>
      <MessageTime at={owner.at} showDate />
    </div>}
    <article className="speech-card" tabIndex={latest ? 0 : undefined}>
      <header><strong>Sofia</strong><span className="stage-status">{statusText}</span>
        {replies[0]?.proactive && <span className="message-tag">主动留言</span>}
        {latest && <MessageTime at={latest.at} showDate />}
      </header>
      <div className="speech-lines" ref={lines} role="log" aria-label="Sofia 的回复">
        {!owner && !replies.length && chat.runState === "idle" && <p>和 Sofia 打个招呼吧</p>}
        {replies.map(item => <Markdown key={item.id} text={item.text} />)}
        {chat.runState === "thinking" && <div className="thinking-bubble" role="status" aria-label="Sofia 正在思考"><i /><i /><i /></div>}
        <ChatNotices desktop={desktop} />
      </div>
    </article>
  </section>
}
