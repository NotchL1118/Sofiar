import { afterEach, describe, expect, it, vi } from "vitest"
import { formatTime, type Signal, validateExtensionConfig } from "@sofia/core"
import { fakeChannel, room, say, setup } from "../../core/test/harness.ts"
import heartbeat, { parseCron, parseQuietHours } from "../src/index.ts"

const main = room("main")
const MIN = 60_000
const HOUR = 60 * MIN

function defaultPrompt(at: number, idle = "") {
  return `现在是 ${formatTime(at)}，${idle}如果顺着最近聊过的事真有话想说、或冒出想分享的念头，可以自然开口；刚聊完不久或没什么特别想说的，就只回复 [[NO_REPLY]]，不必为了打卡而问候。`
}

afterEach(() => vi.useRealTimers())

describe("cron", () => {
  const at = (s: string) => new Date(s)
  it("5 段表达式：通配、列表、范围、步长；日与周同时受限时任一命中", () => {
    expect(parseCron("0 9 * * *")!(at("2026-11-10T09:00:00"))).toBe(true)
    expect(parseCron("0 9 * * *")!(at("2026-11-10T09:01:00"))).toBe(false)
    expect(parseCron("*/15 8-10 * * 1-5")!(at("2026-11-10T10:45:00"))).toBe(true) // 周二
    expect(parseCron("*/15 8-10 * * 1-5")!(at("2026-11-14T10:45:00"))).toBe(false) // 周六
    expect(parseCron("0 0 1 * 7")!(at("2026-11-15T00:00:00"))).toBe(true) // 周日（7 = 0）
    expect(parseCron("0 0 1 * 7")!(at("2026-11-01T00:00:00"))).toBe(true)
    expect(parseCron("0 0 1 * 7")!(at("2026-11-02T00:00:00"))).toBe(false)
    expect(parseCron("0 9,21 * 11 *")!(at("2026-11-10T21:00:00"))).toBe(true)
    for (const bad of ["", "0 9 * *", "60 9 * * *", "a b c d e", "5-1 * * * *", "*/0 * * * *"]) expect(parseCron(bad)).toBeUndefined()
  })
})

describe("ext-heartbeat", () => {
  async function boot(config: object, start = "2026-11-10T08:58:30") {
    vi.useFakeTimers({ now: new Date(start) })
    const ch = fakeChannel()
    const t = setup({ extensions: [{ def: heartbeat, config }, ch.ext] })
    await t.kernel.start()
    const internal = () => t.entries(["signal"]).map((e) => e.data as Signal).filter((s) => s.source.kind === "internal")
    const advance = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms)
      await t.kernel.whenIdle()
    }
    return { ch, t, internal, advance }
  }

  it("configSchema 接受可选字段、小时间隔和两种目标，拒绝无效目标和字段类型", () => {
    const validate = (config: object) => validateExtensionConfig(heartbeat.configSchema, config)
    expect(validate({})).toEqual([])
    for (const target of ["owner", "none"]) {
      expect(validate({ idleHours: 0.5, cron: ["0 9 * * *"], quietHours: "23:00-08:00", target, prompt: "{idle}" })).toEqual([])
    }
    for (const config of [{ target: "all" }, { idleHours: "0.5" }, { cron: [9] }, { quietHours: 23 }, { prompt: false }]) {
      expect(validate(config)).not.toEqual([])
    }
  })

  it("cron 命中：low 优先级 internal Signal，目标为 Owner 最近活跃的私聊 Room，回复自动投递", async () => {
    const b = await boot({ cron: ["0 9 * * *", "not a cron"] })
    expect(b.t.of("log").map((e) => e.message)).toEqual(["ignoring invalid cron expression: not a cron"])
    b.t.reply("早", "[[NO_REPLY]]", "Owner 早上好")
    b.ch.api.signal(say(room("摸鱼小队", "group"), "群里说一句"))
    await b.advance(0)
    b.ch.api.signal(say(main, "我去睡了"))
    await b.advance(MIN)
    expect(b.internal()).toHaveLength(0)

    await b.advance(MIN) // 09:00
    const [signal] = b.internal()
    expect(signal).toMatchObject({ priority: "low", source: { kind: "internal", from: "heartbeat", room: { id: main.id } } })
    expect(signal!.content).toEqual([{ type: "text", text: defaultPrompt(new Date("2026-11-10T09:00:00").getTime()) }])
    expect(b.ch.delivered.at(-1)).toEqual({ room: main.id, text: "Owner 早上好" })
    await b.advance(2 * HOUR)
    expect(b.internal()).toHaveLength(1)
    await b.t.kernel.stop()
  })

  it("空闲：超过 idleHours 提醒一次，之后每隔 idleHours 再提醒；Owner 说话即重置", async () => {
    const b = await boot({ idleHours: 6 })
    b.t.reply("嗯", "[[NO_REPLY]]", "[[NO_REPLY]]", "在", "[[NO_REPLY]]")
    b.ch.api.signal(say(main, "我出门了"))
    await b.advance(5 * HOUR + 59 * MIN)
    expect(b.internal()).toHaveLength(0)
    await b.advance(2 * MIN)
    expect(b.internal()).toHaveLength(1)
    expect((b.internal()[0]!.content[0] as any).text).toContain("你已经 6 小时没和 Owner 说话了。")

    await b.advance(5 * HOUR)
    expect(b.internal()).toHaveLength(1)
    await b.advance(HOUR + MIN)
    expect(b.internal()).toHaveLength(2)
    expect((b.internal()[1]!.content[0] as any).text).toContain("你已经 12 小时没和 Owner 说话了。")

    b.ch.api.signal(say(main, "我回来了"))
    await b.advance(5 * HOUR)
    expect(b.internal()).toHaveLength(2)
    await b.advance(HOUR + MIN)
    expect(b.internal()).toHaveLength(3)
    await b.t.kernel.stop()
  })

  it('target: "none" 或找不到 Owner 的私聊时无目标，不自动投递', async () => {
    const b = await boot({ cron: ["0 9 * * *"], target: "none" })
    b.t.reply("嗯", "没人听得到")
    b.ch.api.signal(say(main, "在吗"))
    await b.advance(2 * MIN)
    expect(b.internal()[0]!.source).toEqual({ kind: "internal", from: "heartbeat" })
    expect(b.ch.delivered.map((d) => d.text)).toEqual(["嗯"])
    await b.t.kernel.stop()
  })

  it.each([
    { idleHours: 0.5, minutes: 30 },
    { idleHours: 0.1, minutes: 6 },
  ])("idleHours=$idleHours 在第 $minutes 分钟唤醒，并用分钟描述空闲时间", async ({ idleHours, minutes }) => {
    const b = await boot({ idleHours }, "2026-11-10T09:00:00")
    b.t.reply("嗯", "[[NO_REPLY]]")
    b.ch.api.signal(say(main, "一会见"))
    await b.advance((minutes - 1) * MIN)
    expect(b.internal()).toHaveLength(0)
    await b.advance(MIN)
    expect(b.internal()).toMatchObject([{ content: [{ text: defaultPrompt(Date.now(), `你已经 ${minutes} 分钟没和 Owner 说话了。`) }] }])
    await b.t.kernel.stop()
  })

  it("当地免打扰时段包含起始分钟，排除结束分钟", () => {
    const overnight = parseQuietHours("23:00-08:00")!
    expect(overnight(new Date("2026-11-10T22:59:59"))).toBe(false)
    expect(overnight(new Date("2026-11-10T23:00:00"))).toBe(true)
    expect(overnight(new Date("2026-11-11T07:59:59"))).toBe(true)
    expect(overnight(new Date("2026-11-11T08:00:00"))).toBe(false)
    const afternoon = parseQuietHours("13:00-14:00")!
    expect(afternoon(new Date("2026-11-10T12:59:59"))).toBe(false)
    expect(afternoon(new Date("2026-11-10T13:00:00"))).toBe(true)
    expect(afternoon(new Date("2026-11-10T13:59:59"))).toBe(true)
    expect(afternoon(new Date("2026-11-10T14:00:00"))).toBe(false)
    const quarterHour = parseQuietHours("09:15-09:30")!
    expect(quarterHour(new Date("2026-11-10T09:29:59"))).toBe(true)
    expect(quarterHour(new Date("2026-11-10T09:30:00"))).toBe(false)
    for (const invalid of ["", "9:00-10:00", "23:00-24:00", "12:60-14:00", "13:00-13:00"]) {
      expect(parseQuietHours(invalid)).toBeUndefined()
    }
  })

  it("跨午夜免打扰同时拦截 cron 和空闲提醒，08:00 立即补一次已到期的空闲提醒", async () => {
    const b = await boot({ cron: ["0 23 * * *"], idleHours: 0.5, quietHours: "23:00-08:00" }, "2026-11-10T22:59:00")
    b.t.reply("晚安", "[[NO_REPLY]]", "[[NO_REPLY]]")
    b.ch.api.signal(say(main, "睡了"))
    await b.advance(9 * HOUR) // 07:59
    expect(b.internal()).toHaveLength(0)
    await b.advance(MIN)
    expect(b.internal()).toMatchObject([{ at: Date.now() }])
    await b.advance(29 * MIN)
    expect(b.internal()).toHaveLength(1)
    await b.advance(MIN)
    expect(b.internal()).toHaveLength(2)
    await b.t.kernel.stop()
  })

  it.each(["9:00-10:00", "09:00-09:00"])("无效免打扰时段 %s 产生警告，cron 仍然生效", async (quietHours) => {
    const b = await boot({ quietHours, cron: ["0 9 * * *"] })
    expect(b.t.of("log")).toMatchObject([{ level: "warn", ext: "heartbeat" }])
    b.t.reply("[[NO_REPLY]]")
    await b.advance(2 * MIN)
    expect(b.internal()).toHaveLength(1)
    await b.t.kernel.stop()
  })

  it("自定义模板展开所有占位符；cron 唤醒也会推迟下一次空闲提醒", async () => {
    const prompt = "{time}｜{idle}｜{idleHours} 小时｜{idleMinutes} 分钟 ({idleMinutes})｜{unknown}"
    const b = await boot({ cron: ["0,20 9 * * *", "0 10 * * *"], idleHours: 0.5, prompt }, "2026-11-10T08:59:00")
    b.t.reply("[[NO_REPLY]]", "嗯", "[[NO_REPLY]]", "[[NO_REPLY]]", "[[NO_REPLY]]")
    await b.advance(MIN)
    expect(b.internal()).toMatchObject([{
      content: [{ text: `${formatTime(Date.now())}｜你还没有和 Owner 说过话。｜0 小时｜0 分钟 (0)｜{unknown}` }],
    }])
    b.ch.api.signal(say(main, "早"))
    await b.advance(20 * MIN)
    expect(b.internal()[1]?.content).toEqual([{
      type: "text", text: `${formatTime(Date.now())}｜你已经 20 分钟没和 Owner 说话了。｜0.3 小时｜20 分钟 (20)｜{unknown}`,
    }])
    await b.advance(29 * MIN)
    expect(b.internal()).toHaveLength(2)
    await b.advance(MIN)
    expect(b.internal()).toHaveLength(3)
    await b.advance(10 * MIN)
    expect(b.internal()[3]?.content).toEqual([{
      type: "text", text: `${formatTime(Date.now())}｜你已经 1 小时没和 Owner 说话了。｜1 小时｜60 分钟 (60)｜{unknown}`,
    }])
    await b.t.kernel.stop()
  })

  it.each(["", " \n\t "])("提示词为空或纯空白时使用完整默认模板 (%j)", async (prompt) => {
    const b = await boot({ cron: ["0 9 * * *"], prompt }, "2026-11-10T08:59:00")
    b.t.reply("[[NO_REPLY]]")
    await b.advance(MIN)
    expect(b.internal()).toMatchObject([{ content: [{ text: defaultPrompt(Date.now(), "你还没有和 Owner 说过话。") }] }])
    await b.t.kernel.stop()
  })
})
