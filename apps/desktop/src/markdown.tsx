import { Check, Copy } from "lucide-react"
import { memo, useEffect, useRef, useState, type ReactNode } from "react"

type Inline =
  | { type: "text" | "code"; text: string }
  | { type: "strong" | "em" | "del"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }

export type MarkdownBlock =
  | { type: "heading"; level: number; content: Inline[] }
  | { type: "paragraph" | "quote"; content: Inline[] }
  | { type: "code"; language: string; text: string }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }

function externalUrl(raw: string): string | null {
  if (!/^https?:\/\//i.test(raw)) return null
  try {
    return new URL(raw).href
  } catch {
    return null
  }
}

interface Group {
  marker: string
  children: Inline[]
}

function parseInline(source: string): Inline[] {
  const root: Group = { marker: "", children: [] }
  const stack = [root]
  const top = () => stack[stack.length - 1]!
  function append(text: string) {
    if (!text) return
    const children = top().children
    const last = children[children.length - 1]
    if (last?.type === "text") last.text += text
    else children.push({ type: "text", text })
  }
  const tokens = Array.from(source.matchAll(/\\[\\`*_~\[\]()]|`+|\*+|_+|~~|\[([^\[\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))*)\)/g))
  // Pair equal-length code delimiters once, including unmatched delimiters while streaming.
  const closingCode = new Map<number, number>()
  const nextCode = new Map<string, number>()
  for (let i = tokens.length - 1; i >= 0; i--) {
    const marker = tokens[i]![0]
    if (!marker.startsWith("`")) continue
    const end = nextCode.get(marker)
    if (end !== undefined) closingCode.set(i, end)
    nextCode.set(marker, i)
  }
  let cursor = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const marker = token[0]
    append(source.slice(cursor, token.index))
    cursor = token.index + marker.length
    if (marker.startsWith("\\")) {
      append(marker.slice(1))
      continue
    }
    if (marker.startsWith("[")) {
      const href = externalUrl(token[2]!)
      if (href) top().children.push({ type: "link", href, children: parseInline(token[1]!) })
      else append(marker)
      continue
    }
    if (marker.startsWith("`")) {
      const end = closingCode.get(i)
      if (end === undefined) append(marker)
      else {
        const closing = tokens[end]!
        top().children.push({ type: "code", text: source.slice(cursor, closing.index) })
        cursor = closing.index + marker.length
        i = end
      }
      continue
    }
    const before = source[token.index - 1] ?? ""
    const after = source[cursor] ?? ""
    const insideWord = marker.startsWith("_") && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)
    if (marker.length > 3 || insideWord) {
      append(marker)
      continue
    }
    let remaining = marker
    while (remaining) {
      const group = top()
      if (group !== root && remaining.startsWith(group.marker) && /\S/.test(before)) {
        stack.pop()
        const type = group.marker === "~~" ? "del" : group.marker.length === 2 ? "strong" : "em"
        top().children.push({ type, children: group.children })
        remaining = remaining.slice(group.marker.length)
      } else if (/\S/.test(after) && stack.length < 32) {
        const opening = remaining.slice(0, 2)
        stack.push({ marker: opening, children: [] })
        remaining = remaining.slice(opening.length)
      } else {
        append(remaining)
        break
      }
    }
  }
  append(source.slice(cursor))
  while (stack.length > 1) {
    const group = stack.pop()!
    append(group.marker)
    for (const child of group.children) top().children.push(child)
  }
  return root.children
}

const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/
const heading = /^ {0,3}(#{1,6})(?:\s+|$)(.*)$/
const bullet = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/
const quote = /^ {0,3}> ?/
function openingFence(line: string) {
  const match = fence.exec(line)
  // Backtick fences forbid backticks in the info string, so a whole bubble can be an inline code span.
  return match && (match[1]!.startsWith("~") || !match[2]!.includes("`")) ? match : null
}
const startsBlock = (line: string) => openingFence(line) !== null || heading.test(line) || bullet.test(line) || quote.test(line)

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n")
  const blocks: MarkdownBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i++]!
    if (!line.trim()) continue
    const opening = openingFence(line)
    const title = heading.exec(line)
    const firstItem = bullet.exec(line)
    if (opening) {
      const marker = opening[1]!
      const start = i
      while (i < lines.length) {
        const close = fence.exec(lines[i]!)
        if (close && close[1]!.startsWith(marker) && !close[2]!.trim()) break
        i++
      }
      blocks.push({ type: "code", language: opening[2]!.trim(), text: lines.slice(start, i).join("\n") })
      i++
    } else if (title) {
      blocks.push({ type: "heading", level: title[1]!.length, content: parseInline(title[2]!) })
    } else if (quote.test(line)) {
      const parts = [line.replace(quote, "")]
      while (i < lines.length && quote.test(lines[i]!)) parts.push(lines[i++]!.replace(quote, ""))
      blocks.push({ type: "quote", content: parseInline(parts.join("\n")) })
    } else if (firstItem) {
      const ordered = /^\d/.test(firstItem[1]!)
      const items = [parseInline(firstItem[2]!)]
      while (i < lines.length) {
        const next = bullet.exec(lines[i]!)
        if (!next || /^\d/.test(next[1]!) !== ordered) break
        items.push(parseInline(next[2]!))
        i++
      }
      blocks.push({ type: "list", ordered, start: ordered ? parseInt(firstItem[1]!, 10) : 1, items })
    } else {
      const parts = [line]
      while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!)) parts.push(lines[i++]!)
      blocks.push({ type: "paragraph", content: parseInline(parts.join("\n")) })
    }
  }
  return blocks
}

function inlineElements(parts: Inline[]): ReactNode[] {
  return parts.map((part, i) => {
    switch (part.type) {
      case "text": return part.text
      case "code": return <code key={i}>{part.text}</code>
      case "link": return <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">{inlineElements(part.children)}</a>
      default: {
        const Tag = part.type
        return <Tag key={i}>{inlineElements(part.children)}</Tag>
      }
    }
  })
}

function CodeBlock({ language, text }: { language: string; text: string }) {
  const [feedback, setFeedback] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback("已复制")
    } catch {
      setFeedback("复制失败")
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setFeedback(""), 1800)
  }
  return <div className="code-block">
    <div className="code-header"><span>{language || "代码"}</span>
      <button type="button" aria-label="复制代码" onClick={copy}>
        {feedback === "已复制" ? <Check size={13} /> : <Copy size={13} />}
        <span aria-live="polite">{feedback || "复制"}</span>
      </button>
    </div>
    <pre><code>{text}</code></pre>
  </div>
}

const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="markdown">{parseMarkdown(text).map((block, i) => {
    switch (block.type) {
      case "code": return <CodeBlock key={i} language={block.language} text={block.text} />
      case "list": {
        const items = block.items.map((item, j) => <li key={j}>{inlineElements(item)}</li>)
        return block.ordered ? <ol key={i} start={block.start}>{items}</ol> : <ul key={i}>{items}</ul>
      }
      case "heading": {
        const Heading = headings[block.level - 1]!
        return <Heading key={i}>{inlineElements(block.content)}</Heading>
      }
      case "quote": return <blockquote key={i}>{inlineElements(block.content)}</blockquote>
      case "paragraph": return <p key={i}>{inlineElements(block.content)}</p>
    }
  })}</div>
})
