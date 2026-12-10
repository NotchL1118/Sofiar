import { createContext, useContext, useState, type ReactNode } from "react"
import { Bell, Brain, ChevronRight, CircleAlert, Code2, FoldVertical, Image as ImageIcon, Layers3, Radio, Sparkles, Wrench } from "lucide-react"
import { blocks, json, record, str, strings, summaryOf, textOf, type TimelineEntry, type ToolIndex, type ToolPair } from "./records"

const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })

export function when(at: number, full = false): string {
  return (full ? dateFormat.format(at) + " " : "") + timeFormat.format(at)
}

export const typeLabels = new Map(Object.entries({
  signal: "消息/信号", assistant: "Sofia 回复", toolResult: "工具结果", compaction: "上下文压缩",
  session: "新会话", notice: "系统通知", recall: "记忆召回", system: "系统提示词变更", user: "用户",
}))

const typeColors: Record<string, string> = {
  signal: "accent", assistant: "violet", recall: "violet", toolResult: "blue", notice: "amber", compaction: "blue", session: "blue",
}

export function Tag({ type }: { type: string }) {
  return <span className={"tl-tag tl-" + (typeColors[type] ?? "neutral")}>{typeLabels.get(type) ?? type}</span>
}

export interface PreviewImage {
  src: string
  alt: string
}

export const TimelineHttpUrl = createContext<string | undefined>(undefined)

type OnPreview = (image: PreviewImage) => void

function TimelineImage({ seq, index, omitted, onPreview }: {
  seq: number; index: number; omitted?: number; onPreview?: OnPreview
}) {
  const [failed, setFailed] = useState(false)
  const httpUrl = useContext(TimelineHttpUrl)
  if (omitted === 0 || failed) {
    return <span className="tl-image"><ImageIcon size={13} />{failed ? "[图片加载失败]" : "[图片]"}</span>
  }
  const src = new URL(`/api/timeline/${seq}/images/${index}`, httpUrl).href
  const alt = `时间线 #${seq} 图片 ${index + 1}`
  return <button type="button" className="tl-image-thumb" onClick={() => onPreview?.({ src, alt })}
    aria-label={`查看 ${alt}`}>
    <img crossOrigin="anonymous" src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />
  </button>
}

function MessageContent({ value, seq, onPreview }: { value: unknown; seq: number; onPreview?: OnPreview }) {
  const parts: ReactNode[] = []
  let images: ReactNode[] = []
  let imageIndex = 0
  function flushImages() {
    if (!images.length) return
    parts.push(<div key={parts.length} className="tl-images">{images}</div>)
    images = []
  }
  for (const block of blocks(value)) {
    if (block.type === "image") {
      const index = imageIndex++
      images.push(<TimelineImage key={`${seq}-${index}`} seq={seq} index={index}
        omitted={typeof block.omitted === "number" ? block.omitted : undefined} onPreview={onPreview} />)
    } else {
      flushImages()
      if (block.type === "text" && str(block.text)) parts.push(<p key={parts.length} className="tl-text">{str(block.text)}</p>)
    }
  }
  flushImages()
  return <>{parts}</>
}

function Tool({ pair, result = pair?.result, inspect, onPreview }: {
  pair?: ToolPair; result?: TimelineEntry; inspect?: boolean; onPreview?: OnPreview
}) {
  const data = record(result?.data)
  const name = str(pair?.call.name) || str(data.toolName) || "工具"
  return <details className="tl-disclosure tl-tool" open={inspect || undefined}>
    <summary><ChevronRight size={13} className="tl-chevron" /><Wrench size={14} /><code>{name}(…)</code>
      <span className={"tl-tag tl-" + (!result ? "neutral" : data.isError ? "failure" : "accent")}>
        {!result ? "未见结果" : data.isError ? "错误" : "成功"}
      </span>
    </summary>
    <div className="tl-disclosure-body">
      <span className="tl-label">调用参数</span>
      {pair ? <pre>{json(pair.call.arguments ?? {})}</pre> : <p className="muted">已加载记录中没有对应调用。</p>}
      {result && <><span className="tl-label">工具结果 · #{result.seq}</span>
        {blocks(data.content).length ? <MessageContent value={data.content} seq={result.seq} onPreview={onPreview} /> : <pre>{json(data)}</pre>}
      </>}
    </div>
  </details>
}

function Signal({ entry, inspect, onPreview }: { entry: TimelineEntry; inspect?: boolean; onPreview?: OnPreview }) {
  const data = record(entry.data)
  const source = record(data.source)
  const sender = record(source.sender)
  const internal = source.kind === "internal"
  const name = internal ? str(source.from) : str(sender.name)
  const role = internal ? "内部触发" : sender.isOwner ? "我（主人）" : "联系人"
  const room = record(source.room)
  const notes = strings(data.notes)
  return <div className="tl-signal">
    <div className="tl-message-title"><Radio size={14} /><span>{typeLabels.get("signal")}</span>
      <strong>{name}</strong><span className={"tl-tag " + (sender.isOwner ? "tl-accent" : "tl-neutral")}>{role}</span>
    </div>
    <MessageContent value={data.content} seq={entry.seq} onPreview={onPreview} />
    {notes.length > 0 && <div className="tl-pills">{notes.map((note, i) => <span className="tl-note" key={i}>{note}</span>)}</div>}
    {inspect && <dl className="tl-meta">
      <dt>来源</dt><dd>{internal ? "内部触发" : str(source.kind)}</dd>
      {internal ? <><dt>Extension</dt><dd>{str(source.from)}</dd></> : <><dt>发送者 ID</dt><dd>{str(sender.id)}</dd></>}
      {room.id != null && <><dt>Room</dt><dd>{str(room.label)} · {str(room.id)}</dd><dt>Channel</dt><dd>{str(room.channel)} · {str(room.kind)}</dd></>}
      <dt>优先级</dt><dd>{str(data.priority) || "—"}</dd>
    </dl>}
  </div>
}

function Reply({ entry, tools, inspect, onPreview }: { entry: TimelineEntry; tools: ToolIndex; inspect?: boolean; onPreview?: OnPreview }) {
  const data = record(entry.data)
  const content = blocks(data.content)
  const thinking = content.filter(block => block.type === "thinking")
  const calls = tools.calls.get(entry.seq) ?? []
  const reply = textOf(data.content)
  const failure = data.stopReason === "error" || data.stopReason === "aborted"
  return <div className="tl-reply">
    {thinking.length > 0 && <details className="tl-disclosure" open={inspect || undefined}>
      <summary><ChevronRight size={13} className="tl-chevron" /><span>💭 思考过程</span></summary>
      <div className="tl-disclosure-body">{thinking.map((block, i) =>
        <p key={i} className="tl-text">{str(block.thinking) || "思考内容未提供"}</p>)}</div>
    </details>}
    {calls.map((pair, i) => <Tool key={i} pair={pair} inspect={inspect} onPreview={onPreview} />)}
    {reply.trim() === "[[NO_REPLY]]" ? <span className="tl-silence">🤫 静默（选择不回复）</span>
      : reply && <div className="tl-reply-text"><div className="tl-message-title"><Sparkles size={14} />Sofia 回复</div>
        <MessageContent value={data.content} seq={entry.seq} onPreview={onPreview} /></div>}
    {failure && <div className="tl-failure-box"><CircleAlert size={15} /><span>{str(data.stopReason)} · {str(data.errorMessage) || "此 Turn 已结束"}</span></div>}
    {!failure && !reply && !thinking.length && !calls.length && <span className="muted">Sofia 回复为空</span>}
  </div>
}

export function EntryBody({ entry, tools, inspect = false, onPreview }: {
  entry: TimelineEntry; tools: ToolIndex; inspect?: boolean; onPreview?: OnPreview
}) {
  const data = record(entry.data)
  switch (entry.type) {
    case "signal":
      return <Signal entry={entry} inspect={inspect} onPreview={onPreview} />
    case "assistant":
      return <Reply entry={entry} tools={tools} inspect={inspect} onPreview={onPreview} />
    case "toolResult":
      return <Tool pair={tools.results.get(entry.seq)} result={entry} inspect={inspect} onPreview={onPreview} />
    case "recall":
      return <div><div className="tl-message-title"><Brain size={14} />{typeLabels.get("recall")} <strong>{str(data.from)}</strong></div>
        <div className="tl-pills">{strings(data.items).map((item, i) => <span key={i} className="tl-memory">{item}</span>)}</div></div>
    case "compaction":
      return <details className="tl-compaction" open={inspect || undefined}><summary>
        <FoldVertical size={16} /><strong>上下文压缩</strong><span>· 压缩前 {typeof data.tokensBefore === "number" ? data.tokensBefore.toLocaleString() : "—"} tok</span><ChevronRight size={14} className="tl-chevron" />
      </summary><p className="tl-text">{str(data.summary) || "摘要为空"}</p></details>
    case "session":
      return <p className="tl-text">{summaryOf(entry)}</p>
    case "notice":
      return <div className="tl-notice"><Bell size={15} /><div><strong>{typeLabels.get("notice")}</strong><p className="tl-text">{str(data.text)}</p></div></div>
    case "system":
      return <details className="tl-disclosure" open={inspect || undefined}><summary>
        <ChevronRight size={13} className="tl-chevron" /><Layers3 size={15} /><strong>{typeLabels.get("system")}</strong><span>{summaryOf(entry)}</span>
      </summary><pre className="tl-disclosure-body">{json(data)}</pre></details>
    case "user":
      return <div><div className="tl-message-title"><Code2 size={14} />{typeLabels.get("user")}</div><MessageContent value={data.content} seq={entry.seq} onPreview={onPreview} /></div>
    default:
      return <div><Tag type={entry.type} /><pre>{json(entry.data)}</pre></div>
  }
}
