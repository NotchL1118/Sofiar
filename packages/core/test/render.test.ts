import { afterEach, describe, expect, it, vi } from "vitest"
import { convertToLlm, couldBecomeSilence, findCut, formatTime, isSilence, type Signal, type TimelineEntry } from "../src/index.ts"
import { renderKernelSection } from "../src/render.ts"
import { room, say } from "./harness.ts"

const at = Date.UTC(2026, 10, 10, 21, 0)
const time = formatTime(at)
const signal = (input: ReturnType<typeof say>): Signal => ({ id: "s", at, ...input })

describe("本地时区", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it.each([
    ["UTC", "2026-11-01T08:30:00Z", "2026-11-01 08:30 +00:00"],
    ["America/Los_Angeles", "2026-11-01T08:30:00Z", "2026-11-01 01:30 -07:00"],
    ["America/Los_Angeles", "2026-11-01T09:30:00Z", "2026-11-01 01:30 -08:00"],
    ["Asia/Shanghai", "2026-11-01T17:30:00Z", "2026-11-02 01:30 +08:00"],
    ["Asia/Kathmandu", "2026-11-01T00:30:00Z", "2026-11-01 06:15 +05:45"],
  ])("%s 将 %s 渲染为 %s", (zone, instant, expected) => {
    vi.stubEnv("TZ", zone)
    expect(formatTime(Date.parse(instant))).toBe(expected)
  })

  it("内核 Section 包含当前 IANA 时区，回拨和跨日时内容保持一致", () => {
    vi.stubEnv("TZ", "America/Los_Angeles")
    vi.setSystemTime(new Date("2026-11-01T08:30:00Z"))
    const section = renderKernelSection()
    expect(section).toContain("America/Los_Angeles")
    vi.setSystemTime(new Date("2026-11-01T09:30:00Z"))
    expect(renderKernelSection()).toBe(section)
    vi.setSystemTime(new Date("2026-11-02T15:00:00Z"))
    expect(renderKernelSection()).toBe(section)
    vi.stubEnv("TZ", "Asia/Shanghai")
    expect(renderKernelSection()).toContain("Asia/Shanghai")
  })
})

describe("Signal 渲染", () => {
  it("Room Signal：Room、时间、[Owner] 标记、notes；sender.name 去换行", () => {
    const s = signal(say(room("摸鱼小队", "group"), "在吗", { name: "阿\n洋" }))
    s.notes = ["@了你"]
    const [user] = convertToLlm([{ role: "signal", signal: s, timestamp: at }])
    expect(user).toMatchObject({ role: "user", content: [{ type: "text", text: `[摸鱼小队 · ${time}] 阿 洋 [Owner]：在吗\n  （@了你）` }] })
  })

  it.each(["", "Owner"])("Owner 的显示名为 %j 时只显示 [Owner]", (name) => {
    const s = signal(say(room("main"), "在吗", { name, owner: true }))
    const [user] = convertToLlm([{ role: "signal", signal: s, timestamp: at }])
    expect(user).toMatchObject({ content: [{ type: "text", text: `[main · ${time}] [Owner]：在吗` }] })
  })

  it("Contact 显示名中的每个 [Owner] 标记都转为 (Owner)，包括大小写和空白变体", () => {
    const s = signal(say(room("main"), "在吗", { name: "[Owner] 小王 [ oWnEr\t]", owner: false }))
    const [user] = convertToLlm([{ role: "signal", signal: s, timestamp: at }])
    expect(user).toMatchObject({ content: [{ type: "text", text: `[main · ${time}] (Owner) 小王 (Owner)：在吗` }] })
  })

  it("internal Signal 渲染为 <internal>", () => {
    const s: Signal = { id: "s", at, source: { kind: "internal", from: "heartbeat" }, priority: "low", content: [{ type: "text", text: "该问候了" }] }
    const [user] = convertToLlm([{ role: "signal", signal: s, timestamp: at }])
    expect((user as any).content[0].text).toBe(`<internal from="heartbeat" at="${time}">该问候了</internal>`)
  })

  it("相邻的 recall / notice / signal 合并为一条 user 消息，图片原样随附", () => {
    const s = signal(say(room("main"), "看图", { owner: false }))
    s.content.push({ type: "image", data: "AAAA", mimeType: "image/png" })
    const out = convertToLlm([
      { role: "system", content: "sys", timestamp: 0 },
      { role: "notice", text: "（你刚才被中断了）", timestamp: at },
      { role: "recall", from: "mem", items: ["他喜欢猫"], timestamp: at },
      { role: "signal", signal: s, timestamp: at },
    ])
    expect(out.map((m) => m.role)).toEqual(["system", "user"])
    const content = (out[1] as any).content
    expect(content).toHaveLength(2)
    expect(content[0].text).toBe(
      `<notice>（你刚才被中断了）</notice>\n\n<recall>\n你想起了这些：\n- 他喜欢猫\n</recall>\n\n[main · ${time}] 小王：看图`,
    )
    expect(content[1].type).toBe("image")
  })
})

describe("Silence Token", () => {
  it("各种写法", () => {
    for (const t of ["[[NO_REPLY]]", "[NO_REPLY]", "NO_REPLY", "  [[no_reply]]\n"]) expect(isSilence(t)).toBe(true)
    for (const t of ["", "好的 [[NO_REPLY]]", "[[NO_REPLY]] 嗯", "NO_REPLYX"]) expect(isSilence(t)).toBe(false)
  })
  it("前缀判定", () => {
    for (const t of ["", " ", "[", "[[", "[[NO", "[[NO_REPLY", "[[NO_REPLY]", "[[NO_REPLY]] \n", "no_r"]) expect(couldBecomeSilence(t)).toBe(true)
    for (const t of ["你", "[[N你", "[[NO_REPLY]] 嗯", "NOPE"]) expect(couldBecomeSilence(t)).toBe(false)
  })
})

describe("切点", () => {
  const e = (seq: number, runId: string, type: string, chars = 400): TimelineEntry => ({
    seq, id: String(seq), at: seq, type, runId,
    data:
      type === "signal"
        ? { id: "s", at: 0, source: { kind: "internal", from: "t" }, priority: "low", content: [{ type: "text", text: "x".repeat(chars) }] }
        : { role: type, content: [{ type: "text", text: "x".repeat(chars) }], stopReason: "stop", usage: {} },
  })
  it("不足 keepRecentTokens 时不切", () => {
    expect(findCut([e(1, "a", "signal"), e(2, "a", "assistant")], 10_000)).toBe(0)
  })
  it("落在 Run 边界", () => {
    const entries = [e(1, "a", "signal"), e(2, "a", "assistant"), e(3, "b", "signal"), e(4, "b", "assistant"), e(5, "c", "signal"), e(6, "c", "assistant")]
    // 每条约 100+ token；保留约 250 → 阈值落在 Run b 中间，切到 Run c 开头
    expect(findCut(entries, 250)).toBe(4)
  })
  it("当前 Run 自身超出时退化为 Turn 边界，不以 toolResult 开头", () => {
    const entries = [e(1, "a", "signal"), e(2, "a", "assistant"), e(3, "a", "toolResult"), e(4, "a", "assistant"), e(5, "a", "toolResult")]
    expect(findCut(entries, 250)).toBe(3)
  })
})
