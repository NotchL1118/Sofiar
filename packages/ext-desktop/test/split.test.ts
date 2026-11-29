import { expect, it } from "vitest"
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
