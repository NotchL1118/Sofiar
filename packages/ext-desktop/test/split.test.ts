import { expect, it } from "vitest"
import { parseLeadingCue } from "../src/cue.ts"
import { createStreamSplitter, splitMessages } from "../src/split.ts"

it("空行分条，保留单换行并忽略连续或首尾空行", () => {
  const text = "\n\t  \n  第一行\r\n下一行  \r\n  \t\r\n\n\t甲 || 乙\n尾巴\n\n"
  expect(splitMessages(text)).toEqual(["第一行\r\n下一行", "甲 || 乙\n尾巴"])
})

it.each(["`", "~"])("围栏 %s 内的空行按原文保留，任意切块都得到相同分条", (marker) => {
  const code = [marker.repeat(4) + "js", "", marker.repeat(3), "   ", marker.repeat(4) + "x", "", marker.repeat(5)].join("\n")
  const text = "首条\r\n  \r\n" + code + "\n\n末条\n\n"
  const expected = ["首条", code, "末条"]
  expect(splitMessages(text)).toEqual(expected)
  for (let i = 0; i <= text.length; i++) {
    const stream = createStreamSplitter()
    expect([...stream.push(text.slice(0, i)), ...stream.push(text.slice(i)), ...stream.flush()]).toEqual(expected)
  }
  const stream = createStreamSplitter()
  expect([...Array.from(text).flatMap((ch) => stream.push(ch)), ...stream.flush()]).toEqual(expected)
})

it("收到空行的换行符就返回前条；同一增量可结束多条", () => {
  const stream = createStreamSplitter()
  expect(stream.push(" 一\n ")).toEqual([])
  expect(stream.push("\t")).toEqual([])
  expect(stream.push("\n")).toEqual(["一"])
  expect(stream.push("二\n\n三\n\n四")).toEqual(["二", "三"])
  expect(stream.flush()).toEqual(["四"])
  expect(stream.flush()).toEqual([])
})

it("一行内成对的反引号是行内代码，后续空行仍生效", () => {
  const inline = "```inline```"
  const stream = createStreamSplitter()
  expect(stream.push(inline + "\n\n")).toEqual([inline])
  expect(splitMessages(inline + "\n\n下一条")).toEqual([inline, "下一条"])
})

it("合并段首的 Cue，同一维度取最后一个有效值，保留上报的名称拼写", () => {
  const capabilities = { emotions: ["shy", "Joy"], postures: ["shy", "sit"], gestures: ["sit", "nod"] }
  expect(parseLeadingCue(" [ACT: shy, sit, nod, blush, gaze=away] \n[aCt: Joy, joy, no_blush, gaze=down, gaze=invalid, distance=close]到啦。", capabilities))
    .toEqual({ text: "到啦。", cue: { emotion: "Joy", posture: "sit", gesture: "nod", blush: false, gaze: "down", distance: "close" } })
  expect(parseLeadingCue("[act: shy, sit]", capabilities)).toEqual({ text: "", cue: { emotion: "shy", posture: "sit" } })
  expect(parseLeadingCue("[act: shy,\r\n  blush] hello", capabilities))
    .toEqual({ text: "hello", cue: { emotion: "shy", blush: true } })
})

it("Cue 可混用中英文分隔符，显式指定同名动作的类别，忽略大小写", () => {
  const capabilities = { emotions: ["Joy"], postures: ["Shy"], gestures: ["Shy"] }
  expect(parseLeadingCue("[ACT: EMOTION=joy，Posture=SHY、GESTURE=shy BLUSH=TRUE\tGAZE=DOWN, DISTANCE=Close] 嗨", capabilities))
    .toEqual({ text: "嗨", cue: { emotion: "Joy", posture: "Shy", gesture: "Shy", blush: true, gaze: "down", distance: "close" } })
  expect(parseLeadingCue("[act: JOY NO_BLUSH gesture=unknown posture=Joy]", capabilities))
    .toEqual({ text: "", cue: { emotion: "Joy", blush: false } })
})

it("没有上报能力时仍识别内置 Cue，同时去掉未知或空的指令", () => {
  expect(parseLeadingCue("[act: shy, nod, blush=true, gaze=chat, distance=far]"))
    .toEqual({ text: "", cue: { blush: true, gaze: "chat", distance: "far" } })
  expect(parseLeadingCue("[act: blush=false, gaze=owner, distance=normal] 嗯。"))
    .toEqual({ text: "嗯。", cue: { blush: false, gaze: "owner", distance: "normal" } })
  expect(parseLeadingCue("[act: unknown, distance=near, gaze=owner=x][act: ] 正文")).toEqual({ text: "正文" })
  expect(parseLeadingCue("[act: unknown] ")).toEqual({ text: "" })
})

it.each(["正文 [act: blush]", "`[act: blush]`", "[act: 没写完", "[其他标记] [act: blush]"])(
  "普通正文和未闭合指令原样保留：%s", (text) => {
    expect(parseLeadingCue(text)).toEqual({ text })
  },
)

it.each(["`", "~"])("Cue 之后同一行开启 %s 围栏，任意流切块都保留围栏内的空行和指令", (marker) => {
  const fence = marker.repeat(3)
  const code = [fence + "md", "", "[act: blush]", "", fence].join("\n")
  const first = "[act: distance=close]\n[ACT: nod,\r\n  blush]" + code
  const text = first + "\n\n[act: no_blush] 末条"
  const paragraphs = [first, "[act: no_blush] 末条"]
  expect(splitMessages(text)).toEqual(paragraphs)
  const stream = createStreamSplitter()
  expect([...Array.from(text).flatMap((ch) => stream.push(ch)), ...stream.flush()]).toEqual(paragraphs)
  expect(paragraphs.map((paragraph) => parseLeadingCue(paragraph))).toEqual([
    { text: code, cue: { blush: true, distance: "close" } }, { text: "末条", cue: { blush: false } },
  ])
  expect(parseLeadingCue(code)).toEqual({ text: code })
  const interrupted = "[act: blush,\n" + fence + "md\nexample]\n\n" + fence
  expect(parseLeadingCue(interrupted)).toEqual({ text: interrupted })
  expect(splitMessages(interrupted + "\n\n末条")).toEqual([interrupted, "末条"])
})
