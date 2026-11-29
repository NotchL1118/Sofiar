import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MarkdownPreview } from "../src/persona/MarkdownPreview"

function render(content: string) {
  return renderToStaticMarkup(createElement(MarkdownPreview, { content }))
}

describe("人设 Markdown 预览", () => {
  it("空白草稿显示预览提示", () => {
    expect(render(" \n\t")).toContain("输入人设后可在这里预览。")
  })

  it("忽略原始 HTML 和事件属性，保留相邻的 Markdown", () => {
    const html = render('<script>run()</script>\n\n<img src=x onerror="run()"> **保留**')
    expect(html).toContain("<strong>保留</strong>")
    expect(html).not.toMatch(/<script\b|<img\b|onerror=/i)
  })

  it("禁用 javascript 链接并保留链接文字", () => {
    const html = render("[链接文字](javascript:run)")
    expect(html).toContain("链接文字")
    expect(html).not.toMatch(/<a\b/)
  })

  it.each([
    ["[文档](http://example.com/docs)", "http://example.com/docs"],
    ["[文档](https://example.com/docs)", "https://example.com/docs"],
    ["https://example.com/guide", "https://example.com/guide"],
  ])("安全地在新标签页打开 %s", (source, url) => {
    const anchor = render(source).match(/<a\b[^>]*>/)?.[0]
    expect(anchor).toContain(`href="${url}"`)
    expect(anchor).toContain('target="_blank"')
    expect(anchor).toContain('rel="noopener noreferrer"')
  })

  it("渲染标题、段落、引用、嵌套列表和分隔线，包括 CRLF", () => {
    const html = render([
      "## 人设", "", "第一行", "第二行", "", "> 引用", "> 继续", "",
      "- 茶", "  - 乌龙", "", "3. 第三", "4. 第四", "", "---",
    ].join("\r\n")).replaceAll("\r\n", "\n")
    expect(html).toContain("<h2>人设</h2>")
    expect(html).toContain("<p>第一行\n第二行</p>")
    expect(html).toMatch(/<blockquote>\s*<p>引用\n继续<\/p>\s*<\/blockquote>/)
    expect(html).toMatch(/<ul>\s*<li>茶\s*<ul>\s*<li>乌龙<\/li>/)
    expect(html).toMatch(/<ol start="3">\s*<li>第三<\/li>\s*<li>第四<\/li>/)
    expect(html).toContain("<hr")
  })

  it("支持嵌套强调、转义符和行内代码", () => {
    const html = render("**粗体 _斜体_** `**原文**` \\*未强调\\* foo_bar")
    expect(html).toContain("<strong>粗体 <em>斜体</em></strong>")
    expect(html).toContain("<code>**原文**</code> *未强调* foo_bar")
    expect(render("**未闭合")).toContain("<p>**未闭合</p>")
  })

  it("围栏中的 HTML 和 Markdown 显示为代码，未闭合围栏可实时预览", () => {
    const html = render(["````md", "<section>", "## 原文", "```", "````", "后续"].join("\n"))
    expect(html).toContain('<pre><code class="language-md">&lt;section&gt;\n## 原文\n```\n</code></pre>')
    expect(html).toContain("<p>后续</p>")
    expect(render("~~~\n**输入中**")).toContain("<pre><code>**输入中**\n</code></pre>")
  })

  it("渲染 GFM 表头、单元格和删除线", () => {
    const html = render("| 事项 | 状态 |\n| --- | --- |\n| ~~待办~~ | 完成 |")
    expect(html).toMatch(/<table>\s*<thead>\s*<tr>\s*<th>事项<\/th>\s*<th>状态<\/th>/)
    expect(html).toMatch(/<tbody>\s*<tr>\s*<td><del>待办<\/del><\/td>\s*<td>完成<\/td>/)
  })

  it("显示只读的 GFM 任务列表和勾选状态", () => {
    const html = render("- [x] 已完成\n- [ ] 待处理")
    expect(html).toContain('<ul class="contains-task-list">')
    const boxes = html.match(/<input\b[^>]*>/g) ?? []
    expect(boxes).toHaveLength(2)
    for (const box of boxes) {
      expect(box).toContain('type="checkbox"')
      expect(box).toContain("disabled")
    }
    expect(boxes[0]).toContain("checked")
    expect(boxes[1]).not.toContain("checked")
  })
})
