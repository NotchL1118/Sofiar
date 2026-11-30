import { memo } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"

const components: Components = {
  a({ node: _node, href, children, ...props }) {
    if (!href) return <>{children}</>
    if (/^(?:https?:|\/\/)/i.test(href)) {
      return <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    }
    return <a {...props} href={href}>{children}</a>
  },
}

export const MarkdownPreview = memo(function MarkdownPreview({ content }: { content: string }) {
  return <article className="persona-prose" aria-label="Markdown 实时预览">
    {content.trim()
      ? <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml>{content}</Markdown>
      : <p className="muted">输入人设后可在这里预览。</p>}
  </article>
})
