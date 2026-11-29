import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Markdown, parseMarkdown } from "../src/markdown"

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

describe("companion Markdown", () => {
  it("renders headings, paragraphs, blockquotes and both list kinds", () => {
    const html = render("# 今天\n\n新的段落\n\n> 引用\n> 下一行\n\n- 苹果\n- 茶\n3. 三\n4. 四")
    expect(html).toContain("<h1>今天</h1>")
    expect(html).toContain("<p>新的段落</p>")
    expect(html).toContain("<blockquote>引用\n下一行</blockquote>")
    expect(html).toContain("<ul><li>苹果</li><li>茶</li></ul>")
    expect(html).toContain('<ol start="3"><li>三</li><li>四</li></ol>')
  })

  it("allows nested inline formatting, strike, escapes and literal inline code", () => {
    const html = render("**粗体和 *斜体*** / ~~划掉~~ / `**code**` / \\*文字\\* / file_name_here")
    expect(html).toContain("<strong>粗体和 <em>斜体</em></strong>")
    expect(html).toContain("<del>划掉</del>")
    expect(html).toContain("<code>**code**</code>")
    expect(render("```inline```")).toContain("<p><code>inline</code></p>")
    expect(html).toContain("*文字* / file_name_here")
    expect(render("她说 _你好_，再写 __慢慢来__，变量 桌面_room_标记 和 foo_bar 保持原文。")).toContain(
      "她说 <em>你好</em>，再写 <strong>慢慢来</strong>，变量 桌面_room_标记 和 foo_bar 保持原文。",
    )
    expect(render("还在 **流式输出")).toContain("还在 **流式输出")
  })

  it("preserves the source of fenced code and renders its language and copy control", () => {
    const code = "if (a < b) {\n  write('**hi**')\n}\n```"
    const text = "````ts\n" + code + "\n````\n\n完成"
    expect(parseMarkdown(text)[0]).toEqual({ type: "code", language: "ts", text: code })
    const html = render(text)
    expect(html).toContain("<span>ts</span>")
    expect(html).toContain('aria-label="复制代码"')
    expect(html).toContain("<pre><code>if (a &lt; b)")
    expect(html).toContain("<p>完成</p>")
    expect(parseMarkdown("~~~py\r\nprint(1)")).toEqual([{ type: "code", language: "py", text: "print(1)" }])
  })

  it("renders HTTP(S) links as external links and treats embedded tags and unsafe destinations as text", () => {
    const html = render("[**手册**](https://example.com/wiki/A_(B))\n<img src=x onerror=alert(1)> <script>1</script>")
    expect(html).toContain('<a href="https://example.com/wiki/A_(B)" target="_blank" rel="noopener noreferrer"><strong>手册</strong></a>')
    expect(html).toContain("&lt;script&gt;1&lt;/script&gt;")
    expect(html).not.toMatch(/<(img|script)\b/)
    for (const url of ["javascript:alert(1)", "data:text/html,test", "//example.com", "file:///private", "https://"]) {
      expect(render("[文字](" + url + ")")).not.toContain("<a ")
    }
  })
})
