import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Signal } from "@sofia/core"
import { afterEach, expect, it } from "vitest"
import { createDaemonLog, redactLog } from "../src/log.ts"

const homes: string[] = []
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), "sofia-log-"))
  homes.push(home)
  return home
}
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }) })

it("摘要使用本地时间，不写聊天、工具数据或流式片段", () => {
  const home = tempHome()
  const { onEvent } = createDaemonLog(home, true)
  const at = new Date(2026, 10, 7, 9, 5, 2, 3).getTime()
  const room = { id: "desktop:direct:main", channel: "desktop", kind: "direct" as const, label: "桌面" }
  const signal: Signal = { id: "s", at, source: { kind: "room", room, sender: { id: "u", name: "Owner", isOwner: true } },
    priority: "high", content: [{ type: "text", text: "private text" }] }
  const run = { id: "12345678-abcd", startedAt: at, focusRoom: room }
  onEvent({ type: "signal_received", signal, at })
  onEvent({ type: "steered", signal: { ...signal, source: { kind: "internal", from: "heartbeat" } }, at })
  onEvent({ type: "run_start", run, signals: 2, at })
  onEvent({ type: "llm_request", model: "small", provider: "local", tokens: 1234, cost: 0, ms: 100, at })
  onEvent({ type: "tool_execution_start", toolName: "desktop_send", args: "private args", toolCallId: "c", at })
  onEvent({ type: "tool_execution_update", toolName: "desktop_send", args: {}, partialResult: "private chunk", toolCallId: "c", at })
  onEvent({ type: "tool_execution_end", toolName: "desktop_send", result: "private result", isError: false, toolCallId: "c", at })
  onEvent({ type: "run_end", run, status: "ok", at: at + 120 })
  onEvent({ type: "hook", ext: "test", event: "run_end", ms: 2, at })
  onEvent({ type: "compaction", reason: "manual", ok: false, tokensBefore: 0, error: "nothing to compact", at })
  onEvent({ type: "log", level: "info", ext: "test", message: "first\nsecond", data: "private payload", at })
  expect(readFileSync(join(home, "daemon.log"), "utf8").trimEnd().split("\n")).toEqual([
    "2026-11-07 09:05:02.003 [signal] signal_received desktop:direct:main · Owner",
    "2026-11-07 09:05:02.003 [signal] steered internal:heartbeat",
    "2026-11-07 09:05:02.003 [run] run_start 12345678 focusRoom=desktop:direct:main signals=2",
    "2026-11-07 09:05:02.003 [llm] llm_request main local/small · 1234 tok · 100 ms",
    "2026-11-07 09:05:02.003 [tool] desktop_send started",
    "2026-11-07 09:05:02.003 [tool] desktop_send completed",
    "2026-11-07 09:05:02.123 [run] run_end 12345678 ok 120 ms",
    "2026-11-07 09:05:02.003 [test] first second",
  ])
})

it("隐藏 URL 登录信息、认证头及凭证赋值，保留普通诊断和用量", () => {
  expect(redactLog("https://sample:example@host.invalid/path?api_key=example&count=3 · 1234 tok"))
    .toBe("https://[已隐藏凭证]@host.invalid/path?api_key=[已隐藏凭证]&count=3 · 1234 tok")
  expect(redactLog(`{"secret":"example value", "token":'other value'} password=sample 1234 tok`))
    .toBe(`{"secret":[已隐藏凭证], "token":[已隐藏凭证]} password=[已隐藏凭证] 1234 tok`)
  for (const message of ["Authorization: Basic sample", "Bearer sample", "Cookie: first=sample; second=example"]) {
    expect(redactLog(message)).toContain("[已隐藏凭证]")
    expect(redactLog(message)).not.toMatch(/sample|example/)
  }
})

it("达到 1 MiB 后在下次写入前轮转且仅保留一份备份", () => {
  const home = tempHome()
  const log = createDaemonLog(home, true)
  const file = join(home, "daemon.log")
  writeFileSync(file, Buffer.alloc(1_048_575, "a"))
  log.write("daemon", "crosses threshold")
  expect(existsSync(file + ".1")).toBe(false)
  const first = statSync(file).size
  log.write("daemon", "new file")
  expect(statSync(file + ".1").size).toBe(first)
  expect(readFileSync(file, "utf8")).toMatch(/\[daemon\] new file\n$/)
  writeFileSync(file, Buffer.alloc(1_048_576, "b"))
  log.write("daemon", "newer file")
  expect(statSync(file + ".1").size).toBe(1_048_576)
  expect(existsSync(file + ".2")).toBe(false)
})

it("start 的致命错误在交互模式下也写入 stderr 和 daemon.log", () => {
  const home = tempHome()
  const result = spawnSync(process.execPath, [cli, "start", "--terminal", "--no-supervise"], {
    env: { ...process.env, SOFIA_HOME: home }, encoding: "utf8",
  })
  expect(result.status).toBe(1)
  const log = readFileSync(join(home, "daemon.log"), "utf8")
  expect(log).toMatch(/\[daemon\] ERROR startup failed .*config.json not found/)
  expect(result.stderr).toContain(log)
})

it.each([false, true])("start 的落盘和 stderr 分流（terminal=%s）", async terminal => {
  const home = tempHome()
  writeFileSync(join(home, "config.json"), JSON.stringify({
    model: { provider: "openai", id: "gpt-4o" },
    extensions: [{ use: "./probe.ts" }, { use: "./inactive.ts", enabled: false }],
  }))
  writeFileSync(join(home, "probe.ts"), `export default { name: "probe", setup(s) {
    s.on("start", () => {
      s.log.info("start probe")
      s.log.warn("client_secret=sample 1234 tok")
      setTimeout(() => s.host.restart(), 10)
    })
  } }`)
  const child = spawn(process.execPath, [cli, "start", "--no-supervise", ...(terminal ? ["--terminal"] : [])], {
    env: { ...process.env, SOFIA_HOME: home },
  })
  let stderr = ""
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk })
  expect((await once(child, "close"))[0]).toBe(75)
  const log = readFileSync(join(home, "daemon.log"), "utf8")
  expect(log).toContain(`starting pid=${child.pid} SOFIA_HOME=${home} model=openai/gpt-4o`)
  expect(log).toContain("probe: loaded")
  expect(log).toContain("./inactive.ts: disabled")
  expect(log).toContain("[daemon] stopped for restart")
  expect(log).not.toContain("sample")
  const lines = log.trimEnd().split("\n")
  expect(stderr).toBe((terminal ? lines.filter(line => line.includes("] WARN ")) : lines).join("\n") + "\n")
})
