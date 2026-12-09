import { stripLeadingCues } from "./cue.ts"

const separator = /^[ \t]*$/
const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/
const fenceAfterCue = /\]\s*(?:`{3,}|~{3,})/

export function createStreamSplitter() {
  let partialLine = ""
  let lines: string[] = []
  let openFence: string | undefined

  function finishMessage(completed: string[]): void {
    const text = lines.join("\n").trim()
    if (text) completed.push(text)
    lines = []
  }

  function acceptLine(line: string, completed: string[]): void {
    const content = line.endsWith("\r") ? line.slice(0, -1) : line
    if (!openFence && separator.test(content)) {
      finishMessage(completed)
      return
    }
    let match = fence.exec(content)
    if (!match && !openFence && fenceAfterCue.test(content)) {
      // 段首 Cue 可以跨行，结束的右括号后可能直接开启围栏。
      match = fence.exec(stripLeadingCues([...lines, content].join("\n")))
    }
    if (match) {
      const marker = match[1]!
      const info = match[2]!
      if (openFence) {
        if (marker.startsWith(openFence) && !info.trim()) openFence = undefined
      } else if (marker.startsWith("~") || !info.includes("`")) {
        openFence = marker
      }
    }
    lines.push(line)
  }

  return {
    push(delta: string): string[] {
      const completed: string[] = []
      const fragments = delta.split("\n")
      fragments[0] = partialLine + fragments[0]!
      partialLine = fragments.pop()!
      for (const line of fragments) acceptLine(line, completed)
      return completed
    },
    flush(): string[] {
      const completed: string[] = []
      acceptLine(partialLine, completed)
      partialLine = ""
      openFence = undefined
      finishMessage(completed)
      return completed
    },
  }
}

export function splitMessages(text: string): string[] {
  const splitter = createStreamSplitter()
  return splitter.push(text).concat(splitter.flush())
}
