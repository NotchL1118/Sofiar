import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { createDaemonManager } = createRequire(import.meta.url)("../daemon-manager.cjs")

class FakeChild extends EventEmitter {
  readonly pid: number
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn((_signal: NodeJS.Signals) => true)
  constructor(pid: number) {
    super()
    this.pid = pid
  }
  finish(code: number) {
    this.stdout.end()
    this.stderr.end()
    this.emit("exit", code, null)
    this.emit("close", code, null)
  }
}

describe("desktop daemon manager", () => {
  let home: string
  const model = { provider: "openai", id: "gpt-4o" }
  function saveConfig(config: unknown) {
    writeFileSync(join(home, "config.json"), JSON.stringify(config))
  }
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "sofia-launcher-"))
    saveConfig({ model })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(home, { recursive: true, force: true })
  })

  function fixture(options: { env?: NodeJS.ProcessEnv; autoStart?: boolean; ensureDefaultConfig?: () => Promise<void>; onStartupError?: (lines: string[]) => void } = {}) {
    const children: FakeChild[] = []
    const spawn = vi.fn(() => {
      const child = new FakeChild(1000 + children.length)
      children.push(child)
      queueMicrotask(() => child.emit("spawn"))
      return child
    })
    const kill = vi.fn((_pid: number, _signal: number) => true)
    const manager = createDaemonManager({ ...options, env: { SOFIA_HOME: home, ...options.env }, resourcesPath: home, spawn, kill })
    return { manager, children, spawn, kill }
  }

  it("discovers both endpoints from the desktop port and derives the HTTP origin from an override", () => {
    saveConfig({ extensions: [
      { use: "@sofia/ext-desktop", config: { port: 49001 } },
    ] })
    expect(fixture().manager.getState()).toMatchObject({
      home, isDefaultHome: false, hasModel: false, configError: null,
      desktopUrl: "ws://127.0.0.1:49001", httpUrl: "http://127.0.0.1:49001",
    })
    const override = "wss://localhost:49003/desktop?transport=ws"
    expect(fixture({ env: { SOFIA_DESKTOP_URL: override } }).manager.getState()).toMatchObject({
      desktopUrl: override, httpUrl: "https://localhost:49003",
    })
  })

  it("uses port 47822 and stays stopped by default even with a model", async () => {
    const { manager, spawn } = fixture()
    await manager.boot()
    expect(manager.getState()).toMatchObject({
      desktopUrl: "ws://127.0.0.1:47822", httpUrl: "http://127.0.0.1:47822",
      autoStart: false, hasModel: true, mode: "managed", status: "stopped", pid: null, error: null,
    })
    const onChange = vi.fn()
    manager.onChange(onChange)
    manager.setAutoStart(true)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoStart: true, status: "stopped" }))
    expect(spawn).not.toHaveBeenCalled()
  })

  it("initializes a missing config once and waits for it before auto-starting", async () => {
    rmSync(join(home, "config.json"))
    const ensureDefaultConfig = vi.fn(() => Promise.resolve().then(() => saveConfig({ model })))
    const { manager, spawn } = fixture({ autoStart: true, ensureDefaultConfig })
    expect(manager.getState().hasModel).toBe(false)
    await manager.boot()
    await manager.boot()
    expect(ensureDefaultConfig).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(manager.getState()).toMatchObject({ autoStart: true, hasModel: true, mode: "managed", status: "running" })
  })

  it("honors stop while boot is initializing config", async () => {
    rmSync(join(home, "config.json"))
    const { manager, spawn } = fixture({
      autoStart: true, ensureDefaultConfig: () => Promise.resolve().then(() => saveConfig({ model })),
    })
    const booting = manager.boot()
    await manager.stop()
    await booting
    expect(spawn).not.toHaveBeenCalled()
  })

  it("waits for a model before auto-starting and lets the owner start manually after a save", async () => {
    saveConfig({})
    const { manager, spawn } = fixture({ autoStart: true })
    await manager.boot()
    expect(manager.getState()).toMatchObject({ hasModel: false, mode: "managed", status: "stopped", pid: null, error: null })
    await expect(manager.start()).rejects.toThrow("请先在设置中配置模型供应商与主对话模型")
    expect(manager.getState().status).toBe("stopped")
    expect(spawn).not.toHaveBeenCalled()

    const onChange = vi.fn()
    manager.onChange(onChange)
    saveConfig({ model, extensions: [{ use: "@sofia/ext-desktop", config: { port: 48012 } }] })
    manager.refreshConfig()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      hasModel: true, status: "stopped", desktopUrl: "ws://127.0.0.1:48012", httpUrl: "http://127.0.0.1:48012",
    }))
    await Promise.all([manager.start(), manager.start()])
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(manager.getState().status).toBe("running")
  })

  it("reports malformed JSON on discovery and manual start", async () => {
    writeFileSync(join(home, "config.json"), "{")
    const { manager, spawn } = fixture({ autoStart: true })
    await manager.boot()
    const { configError } = manager.getState()
    expect(configError).toMatch(/invalid JSON/)
    expect(manager.getState()).toMatchObject({ hasModel: false, status: "stopped", pid: null, error: null })
    await expect(manager.start()).rejects.toThrow(configError)
    expect(manager.getState()).toMatchObject({ status: "error", error: configError })
    expect(spawn).not.toHaveBeenCalled()
    saveConfig({})
    manager.refreshConfig()
    expect(manager.getState().configError).toBeNull()
    await expect(manager.start()).rejects.toThrow("请先在设置中配置模型供应商与主对话模型")
    expect(manager.getState()).toMatchObject({ status: "stopped", pid: null, error: null })
  })

  it.each(["managed", "attached"])("uses the current %s daemon's port until restart accepts the saved config", async mode => {
    if (mode === "attached") writeFileSync(join(home, "daemon.lock"), "1234")
    const { manager, children } = fixture()
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    await manager.start()
    saveConfig({ model, extensions: [{ use: "@sofia/ext-desktop", config: { port: 48012 } }] })
    manager.refreshConfig()
    await manager.start()
    const oldEndpoints = { desktopUrl: "ws://127.0.0.1:47822", httpUrl: "http://127.0.0.1:47822" }
    expect(manager.getState()).toMatchObject(oldEndpoints)
    if (mode === "attached") {
      request.mockResolvedValueOnce(new Response(null, { status: 503 }))
      await expect(manager.restart()).rejects.toThrow("503")
      expect(manager.getState()).toMatchObject(oldEndpoints)
      await manager.restart()
      expect(request.mock.calls).toEqual(Array(2).fill(["http://127.0.0.1:47822/api/restart", { method: "POST" }]))
    } else {
      const restarting = manager.restart()
      children[0]!.finish(0)
      await restarting
      expect(request).not.toHaveBeenCalled()
    }
    expect(manager.getState()).toMatchObject({
      mode, status: "running", desktopUrl: "ws://127.0.0.1:48012", httpUrl: "http://127.0.0.1:48012",
    })
  })

  it.each(["boot", "start"])("attaches to a live PID on %s, delegates restart over HTTP and leaves it running on stop", async action => {
    const restart = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 202 }))
    const { manager, spawn, kill } = fixture({ env: { SOFIA_DESKTOP_URL: "ws://localhost:48001/" } })
    writeFileSync(join(home, "config.json"), "{")
    writeFileSync(join(home, "daemon.lock"), "1234\n")
    if (action === "start") {
      kill.mockImplementation(() => { throw Object.assign(new Error("permission denied"), { code: "EPERM" }) })
    }
    await manager[action]()
    expect(manager.getState()).toMatchObject({
      autoStart: false, mode: "attached", status: "running", pid: 1234, error: null,
    })
    expect(kill).toHaveBeenCalledWith(1234, 0)
    kill.mockClear()
    await manager.restart()
    await manager.stop()
    expect(restart).toHaveBeenCalledExactlyOnceWith("http://localhost:48001/api/restart", { method: "POST" })
    expect(manager.getState()).toMatchObject({ mode: "attached", status: "running", pid: 1234 })
    expect(kill).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it("starts a managed daemon for a stale lock and relaunches it on exit code 75", async () => {
    writeFileSync(join(home, "daemon.lock"), "1234")
    const { manager, spawn, kill, children } = fixture({ env: { SOFIA_DESKTOP_DEV_URL: "http://127.0.0.1:5174/" } })
    kill.mockImplementation(() => { throw Object.assign(new Error("no such process"), { code: "ESRCH" }) })
    await manager.start()
    expect(spawn).toHaveBeenCalledWith("node", [
      expect.stringContaining(join("packages", "daemon", "src", "cli.ts")), "start", "--no-supervise",
    ], expect.objectContaining({ env: expect.objectContaining({ SOFIA_DESKTOP_DEV_ORIGIN: "http://127.0.0.1:5174" }) }))
    expect(manager.getState()).toMatchObject({ mode: "managed", status: "running", pid: children[0]!.pid })
    children[0]!.finish(75)
    await vi.waitFor(() => expect(manager.getState()).toMatchObject({ status: "running", pid: children[1]!.pid }))
    children[1]!.stderr.write("port is occupied\n")
    children[1]!.finish(1)
    expect(manager.getState()).toMatchObject({ status: "error", error: expect.stringContaining("port is occupied") })
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it("uses Electron as Node when the packaged daemon exists", async () => {
    mkdirSync(join(home, "daemon"))
    const entry = join(home, "daemon", "entry.cjs")
    writeFileSync(entry, "")
    const { manager, spawn, children } = fixture()
    await manager.start()
    expect(spawn).toHaveBeenCalledWith(process.execPath, [entry, "start", "--no-supervise"], expect.objectContaining({
      env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: "1", SOFIA_HOME: home }),
    }))
    children[0]!.finish(0)
  })

  it("gives a managed child five seconds to stop and suppresses relaunch during shutdown", async () => {
    const { manager, spawn, children } = fixture()
    await manager.start()
    const child = children[0]!
    vi.useFakeTimers()
    try {
      const stopped = manager.stop()
      await vi.advanceTimersByTimeAsync(4999)
      expect(child.kill.mock.calls).toEqual([["SIGTERM"]])
      await vi.advanceTimersByTimeAsync(1)
      expect(child.kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]])
      child.finish(75)
      await stopped
      expect(spawn).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("restarts a managed child once it exits, unless stop supersedes the restart", async () => {
    const { manager, children, spawn } = fixture()
    await manager.start()
    const restarting = manager.restart()
    expect(children[0]!.kill.mock.calls).toEqual([["SIGTERM"]])
    expect(spawn).toHaveBeenCalledTimes(1)
    children[0]!.finish(0)
    await restarting
    expect(spawn).toHaveBeenCalledTimes(2)

    const pendingRestart = manager.restart()
    const stopping = manager.stop()
    children[1]!.finish(75)
    await Promise.all([pendingRestart, stopping])
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(manager.getState()).toMatchObject({ status: "stopped", pid: null })
  })

  it("buffers the latest 200 output lines and reports them on the next state change", async () => {
    const { manager, children } = fixture()
    await manager.start()
    const onChange = vi.fn()
    manager.onChange(onChange)
    const child = children[0]!
    for (let i = 0; i < 200; i++) child.stdout.write(`line ${i}\n`)
    child.stderr.write("API key: ")
    child.stderr.write("missing\n")
    const { logs } = manager.getState()
    expect(logs).toHaveLength(200)
    expect(logs[0]).toBe("line 1")
    expect(logs.at(-1)).toBe("API key: missing")
    expect(onChange).not.toHaveBeenCalled()
    child.finish(2)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "error", error: expect.stringContaining("code 2: API key: missing"), logs,
    }))
  })

  it("never spawns a daemon in smoke mode", async () => {
    rmSync(join(home, "config.json"))
    const ensureDefaultConfig = vi.fn()
    const { manager, spawn } = fixture({ env: { SOFIA_DESKTOP_SMOKE: "1" }, autoStart: true, ensureDefaultConfig })
    await manager.boot()
    await manager.start()
    await manager.restart()
    expect(ensureDefaultConfig).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it("redacts credentials before retaining output or reporting an exit error", async () => {
    const { manager, children } = fixture()
    await manager.start()
    const child = children[0]!
    child.stdout.write("connecting to https://example:sample@part@host.invalid/api\n")
    child.stdout.write('{"OPENAI_API_KEY":"sample"}\nCookie: session=sample\n')
    child.stderr.write("Authorization: Bearer sample\n")
    child.finish(1)
    expect(manager.getState()).toMatchObject({
      logs: ["connecting to https://[已隐藏凭证]@host.invalid/api", "[已隐藏凭证]", "[已隐藏凭证]", "[已隐藏凭证]"],
      error: "Daemon exited with code 1: [已隐藏凭证]",
    })
  })

  it("reports stderr from early crashes without duplicating structured daemon output", async () => {
    const onStartupError = vi.fn()
    const { manager, children } = fixture({ onStartupError })
    writeFileSync(join(home, "daemon.log"), "old daemon output\n")
    await manager.start()
    children[0]!.stderr.write("startup failed\nBearer sample\n")
    children[0]!.finish(1)
    expect(onStartupError).toHaveBeenCalledExactlyOnceWith([
      expect.stringMatching(/\[daemon\] ERROR startup failed$/),
      expect.stringMatching(/\[daemon\] ERROR \[已隐藏凭证\]$/),
      expect.stringMatching(/\[daemon\] ERROR Daemon exited with code 1$/),
    ])
    await manager.start()
    children[1]!.stderr.write("2026-01-02 03:04:05.006 [daemon] ERROR startup failed\n")
    children[1]!.finish(1)
    expect(onStartupError).toHaveBeenCalledTimes(1)
  })
})
