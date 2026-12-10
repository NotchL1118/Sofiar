import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { fileURLToPath } from "node:url"
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai"
import { createModelRuntime } from "@sofia/core"
import { describe, expect, it } from "vitest"
import { acquireLock, buildModelRuntime, checkConfig, createTerminalExtension, defaultConfig, ensureConfig, loadExtensions, readConfig, readSecrets, startDaemon, writeConfig } from "../src/index.ts"

declare module "@sofia/core" {
  interface Contributions { testLabel: string }
}

const tmp = () => mkdtempSync(join(tmpdir(), "sofia-daemon-"))
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

const baseConfig = {
  providers: {
    anthropic: {},
    "my-proxy": {
      api: "openai-completions",
      baseUrl: "https://example.com/v1",
      models: [{ id: "deepseek-chat", contextWindow: 128000, maxTokens: 8192 }],
    },
  },
  model: { provider: "my-proxy", id: "deepseek-chat", thinking: "low" as const },
}

function fauxModels() {
  const faux = fauxProvider()
  const models = createModels()
  models.setProvider(faux.provider)
  return { faux, runtime: createModelRuntime(models, { model: faux.getModel() }) }
}

describe("单实例锁", () => {
  it("被存活进程占用时拒绝；残留锁被接管；释放后可再次获取", () => {
    const home = tmp()
    const release = acquireLock(home)
    expect(() => acquireLock(home)).toThrow(/already running/)
    release()
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)

    const dead = spawnSync(process.execPath, ["-e", ""]).pid!
    writeFileSync(join(home, "daemon.lock"), String(dead))
    const again = acquireLock(home)
    expect(readFileSync(join(home, "daemon.lock"), "utf8")).toBe(String(process.pid))
    again()
  })

  it("并发启动只有一个进程获得锁，持有者被强制终止后可立即接管", async () => {
    const home = tmp()
    const path = join(home, "daemon.lock")
    writeFileSync(path, "")
    const worker = `
      const { acquireLock } = await import(process.argv[1])
      let release
      process.on("message", () => {
        try {
          release = acquireLock(process.argv[2])
          process.send("acquired")
        } catch (e) {
          process.send(e.message)
        }
      })
      process.on("disconnect", () => release?.())
      process.send("ready")
    `
    const module = new URL("../src/lock.ts", import.meta.url).href
    const children = Array.from({ length: 3 }, () =>
      spawn(process.execPath, ["--input-type=module", "-e", worker, module, home], { stdio: ["ignore", "ignore", "inherit", "ipc"] }),
    )
    try {
      await Promise.all(children.map((child) => once(child, "message")))
      const results = await Promise.all(children.map((child) => {
        const message = once(child, "message")
        child.send("start")
        return message
      }))
      const winners = children.filter((_, i) => results[i]?.[0] === "acquired")
      expect(winners).toHaveLength(1)
      expect(results.filter(([result]) => String(result).includes("already running"))).toHaveLength(2)
      const winner = winners[0]!
      expect(readFileSync(path, "utf8")).toBe(String(winner.pid))
      const exited = once(winner, "exit")
      winner.kill("SIGKILL")
      await exited
      const release = acquireLock(home)
      expect(readFileSync(path, "utf8")).toBe(String(process.pid))
      release()
      expect(existsSync(path)).toBe(false)
    } finally {
      for (const child of children) if (child.connected) child.disconnect()
    }
  })
})

describe("配置", () => {
  it("首次创建默认配置，已有配置保留原文", () => {
    const home = join(tmp(), "new", "home")
    const path = join(home, "config.json")
    const defaults = defaultConfig()
    expect(defaults).toStrictEqual({
      providers: {},
      extensions: [
        { use: "@sofia/ext-persona" },
        { use: "@sofia/ext-memory-md" },
        { use: "@sofia/ext-compaction" },
        { use: "@sofia/ext-desktop" },
        { use: "@sofia/ext-heartbeat", config: { idleHours: 6, quietHours: "23:00-08:00" } },
        { use: "@sofia/ext-trace" },
        { use: "@sofia/ext-usage" },
      ],
    })
    expect(ensureConfig(home)).toStrictEqual(defaults)
    expect(readConfig(home)).toStrictEqual(defaults)
    defaults.extensions!.pop()
    expect(defaultConfig()).toStrictEqual(readConfig(home))

    const existing = JSON.stringify(baseConfig)
    writeFileSync(path, existing)
    expect(ensureConfig(home)).toEqual(baseConfig)
    expect(readFileSync(path, "utf8")).toBe(existing)
  })

  it("未选主模型时可以保存配置，仍须解析已启用扩展的模型", () => {
    const home = tmp()
    const config = {
      providers: baseConfig.providers,
      extensions: [{ use: "@sofia/ext-memory-md", config: { model: baseConfig.model } }],
    }
    writeConfig(home, config)
    expect(readConfig(home)).toEqual(config)

    const model = { provider: "anthropic", id: "no-such-model" }
    expect(() => writeConfig(home, { extensions: [{ use: "@sofia/ext-memory-md", config: { model } }] }))
      .toThrow('extensions[0].config.model: provider "anthropic" has no model "no-such-model"')
    expect(readConfig(home)).toEqual(config)
  })

  it("密钥文件读取分离的 providers 与 secrets，格式错误时只报告路径和原因", () => {
    const home = tmp()
    const path = join(home, "secrets.json")
    writeFileSync(path, "invalid example")
    expect(() => readSecrets(home)).toThrow(new Error(`${path}: invalid JSON`))
    writeFileSync(path, '{"DEEPSEEK_API_KEY":"legacy-flat"}')
    expect(() => readSecrets(home)).toThrow(new Error(`${path}: expected { providers?, secrets? } string maps`))
    writeFileSync(path, JSON.stringify({ providers: { deepseek: "sk-1" }, secrets: { TELEGRAM_BOT_TOKEN: "bot-1" } }))
    expect(readSecrets(home)).toEqual({ providers: { deepseek: "sk-1" }, secrets: { TELEGRAM_BOT_TOKEN: "bot-1" } })
  })

  it("checkConfig 报出各类问题", () => {
    expect(checkConfig(baseConfig)).toEqual([])
    expect(checkConfig({})).toEqual(["model is required"])
    const problems = checkConfig({
      providers: {
        nope: {},
        proxy: { api: "soap", baseUrl: "x", models: [{ id: "m" }] },
        anthropic: { baseUrl: "x", secret: "OLD_KEY" },
      },
      model: { provider: "ghost", id: "x" },
      extensions: [{ enabled: false }],
    })
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("providers.nope: not a built-in provider"),
        expect.stringContaining("providers.proxy.api must be one of"),
        "providers.proxy.models[0].contextWindow must be a positive number",
        "providers.proxy.models[0].maxTokens must be a positive number",
        expect.stringContaining("providers.anthropic: built-in provider name cannot be redefined"),
        expect.stringContaining("providers.anthropic.secret is no longer supported"),
        'model: unknown provider "ghost"',
        "extensions[0].use is required",
      ]),
    )
    expect(checkConfig({ ...baseConfig, model: { provider: "my-proxy", id: "missing" } })).toEqual([
      'model: provider "my-proxy" has no model "missing"',
    ])
  })

  it("拒绝旧模型表，并校验默认及已启用扩展的模型引用", () => {
    expect(checkConfig({ ...baseConfig, models: {} })).toEqual([
      "models is no longer supported; use top-level model and extension config.model",
    ])
    for (const model of [null, "chat", { provider: "", id: "chat" }, { provider: "faux", id: "" }]) {
      expect(checkConfig({ model })).toEqual(["model must have provider and id"])
      expect(checkConfig({ model }, { requireModel: false })).toEqual(["model must have provider and id"])
    }
    const model = { ...baseConfig.model, thinking: "off" }
    expect(checkConfig({ ...baseConfig, model }).join(" ")).toContain("thinking")
    const configs = [
      { model },
      { model: { id: "chat" } },
      { model: { provider: "missing", id: "chat" } },
      { provider: "calendar", id: "work", tasks: [{ editor: { provider: "my-proxy", id: "unknown" } }] },
    ]
    const extensions = configs.map((config) => ({ use: "test", config }))
    expect(checkConfig({ ...baseConfig, extensions })).toEqual([
      expect.stringMatching(/extensions\[0\].config.model.*thinking/),
      "extensions[1].config.model must have provider and id",
      'extensions[2].config.model: unknown provider "missing"',
      'extensions[3].config.tasks[0].editor: provider "my-proxy" has no model "unknown"',
    ])
    expect(checkConfig({ ...baseConfig, extensions: extensions.map((ext) => ({ ...ext, enabled: false })) })).toEqual([])
  })

  it("构建默认模型并注册仅由扩展引用的内置 provider", () => {
    const model = { provider: "anthropic", id: "claude-sonnet-4-6" }
    const config = {
      ...baseConfig,
      providers: { "my-proxy": baseConfig.providers["my-proxy"] },
      extensions: [
        { use: "@sofia/ext-memory-md", config: { model } },
        { use: "unused", enabled: false, config: { model: { provider: "missing", id: "missing" } } },
      ],
    }
    const runtime = buildModelRuntime(config, {})
    expect(runtime.resolve()).toMatchObject({ thinking: "low", model: { id: "deepseek-chat", provider: "my-proxy", api: "openai-completions", contextWindow: 128000, maxTokens: 8192, baseUrl: "https://example.com/v1" } })
    expect(runtime.resolve(model).model).toMatchObject(model)
    expect(runtime.resolve(model).thinking).toBeUndefined()
    const extra = buildModelRuntime({ ...config, extensions: [] }, {}, {}, [model])
    expect(extra.resolve(model).model).toMatchObject(model)
    const missing = { ...model, id: "no-such-model" }
    expect(() => runtime.resolve(missing)).toThrow('provider "anthropic" has no model "no-such-model"')
    expect(() => buildModelRuntime({ model: missing }, {})).toThrow(/model: provider "anthropic" has no model/)
    expect(() => buildModelRuntime({ ...config, extensions: [{ use: "memory", config: { model: missing } }] }, {}))
      .toThrow('extensions[0].config.model: provider "anthropic" has no model "no-such-model"')
  })

  it("检查压缩预算与逐模型覆盖，允许单字段覆盖和带斜线的模型 ID", () => {
    const check = (compaction: unknown) => checkConfig({ ...baseConfig, kernel: { compaction } })
    expect(check({ modelOverrides: { "router/vendor/chat": { keepRecentTokens: 0 } } })).toEqual([])
    expect(check({ reserveTokens: -1, modelOverrides: { "router/chat": { keepRecentTokens: 2.5 } } })).toEqual([
      "kernel.compaction.reserveTokens must be a non-negative safe integer",
      'kernel.compaction.modelOverrides["router/chat"].keepRecentTokens must be a non-negative safe integer',
    ])
    expect(check({ modelOverrides: [] })).toEqual(["kernel.compaction.modelOverrides must be an object"])
    expect(check({ modelOverrides: { "router/": null } })).toEqual([
      'kernel.compaction.modelOverrides["router/"] key must be provider/modelId',
      'kernel.compaction.modelOverrides["router/"] must be an object',
    ])
  })
})

describe("daemon", () => {
  it("host 依配置顺序返回投递，跳过禁用扩展并在末尾追加 extraExtensions", async () => {
    const home = tmp()
    const names = ["zulu", "disabled", "bravo"]
    for (const name of names) {
      writeFileSync(join(home, name + ".ts"), `export default { name: "${name}", setup(s) { s.contribute("testLabel", s.name) } }`)
    }
    const extensions = names.map((name) => ({ use: "./" + name + ".ts", enabled: name !== "disabled" }))
    writeFileSync(join(home, "config.json"), JSON.stringify({ ...baseConfig, extensions }))
    const daemon = await startDaemon({
      home, models: fauxModels().runtime,
      extraExtensions: [{ def: { name: "alpha", setup: (s) => s.contribute("testLabel", s.name) } }],
    })
    try {
      expect(daemon.host.contributions("testLabel")).toEqual([
        { ext: "zulu", value: "zulu" }, { ext: "bravo", value: "bravo" }, { ext: "alpha", value: "alpha" },
      ])
    } finally {
      await daemon.stop()
    }
  })

  it("禁用扩展只读元信息，定义无效或文件缺失时仍保留配置条目", async () => {
    const home = tmp()
    writeFileSync(join(home, "metadata.ts"), 'export default { name: "metadata" }')
    writeFileSync(join(home, "invalid.ts"), 'export default { name: 3, configSchema: {} }')
    const uses = ["./metadata.ts", "./invalid.ts", "./missing.ts"]
    const extensions = uses.map((use) => ({ use, enabled: false, config: { tag: "off" } }))
    const { loaded, skipped } = await loadExtensions({ ...baseConfig, extensions }, home)
    expect(loaded).toEqual([])
    expect(skipped).toEqual(extensions.map(({ use, config }, i) => ({
      name: i === 0 ? "metadata" : use, use, status: "disabled", config,
    })))
  })

  it("加载本地 TS 扩展、跑通一次对话；禁用与失败的扩展被跳过；单实例；host 读写配置", async () => {
    const home = tmp()
    writeFileSync(
      join(home, "echo.ts"),
      `import { defineExtension } from "@sofia/core"
       export default defineExtension({
         name: "echo",
         configSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
         setup(sofia) {
           const g = globalThis as any
           g.__echo = { sofia, delivered: [] }
           sofia.registerChannel({ debounceMs: 0, deliver: async (_r, text) => void g.__echo.delivered.push(sofia.config.tag + text) })
         },
       })`,
    )
    const config = {
      ...baseConfig,
      extensions: [
        { use: "./echo.ts", config: { tag: "> " } },
        { use: "./missing.ts" },
        { use: "./echo.ts", enabled: false },
      ],
    }
    writeFileSync(join(home, "config.json"), JSON.stringify(config))
    writeFileSync(join(home, "secrets.json"), JSON.stringify({ providers: { "my-proxy": "provider-only" }, secrets: { ECHO_TOKEN: "ext-only" } }))
    const { faux, runtime } = fauxModels()
    const daemon = await startDaemon({ home, models: runtime })
    try {
      await expect(startDaemon({ home, models: runtime })).rejects.toThrow(/already running/)
      const extensions = daemon.host.extensions()
      expect(extensions.map((e) => [e.name, e.status])).toEqual([["echo", "loaded"], ["./missing.ts", "error"], ["echo", "disabled"]])
      expect(extensions[2]).toEqual({
        name: "echo", use: "./echo.ts", status: "disabled",
        configSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
      })

      const echo = (globalThis as any).__echo
      expect(echo.sofia.secret("ECHO_TOKEN")).toBe("ext-only")
      expect(echo.sofia.secret("my-proxy")).toBeUndefined()
      expect(echo.sofia.secret("providers")).toBeUndefined()
      faux.setResponses([fauxAssistantMessage("你好")])
      const room = { channel: "echo", id: "echo:direct:main", label: "main", kind: "direct" as const }
      echo.sofia.signal({ source: { kind: "room", room, sender: { id: "o", name: "Owner", isOwner: true } }, priority: "high", content: [{ type: "text", text: "在吗" }] })
      await daemon.kernel.whenIdle()
      expect(echo.delivered).toEqual(["> 你好"])
      expect(existsSync(join(home, "timeline.db"))).toBe(true)

      expect(echo.sofia.host.readConfig()).toEqual(config)
      const missing = { provider: "anthropic", id: "no-such-model" }
      expect(() => daemon.host.writeConfig({ ...config, model: missing })).toThrow(/has no model "no-such-model"/)
      expect(() => daemon.host.writeConfig({ ...config, extensions: [{ use: "@sofia/ext-memory-md", config: { model: missing } }] }))
        .toThrow(/extensions\[0\].config.model: provider "anthropic" has no model/)
      expect(daemon.host.readConfig()).toEqual(config)
      echo.sofia.host.writeConfig({ ...config, kernel: { maxTurnsPerRun: 5 } })
      expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8")).kernel).toEqual({ maxTurnsPerRun: 5 })
    } finally {
      await daemon.stop()
    }
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)
  })

  it("host.restart：停止后回调", async () => {
    const home = tmp()
    writeFileSync(join(home, "config.json"), JSON.stringify(baseConfig))
    let restarted = false
    const daemon = await startDaemon({ home, models: fauxModels().runtime, onRestart: () => void (restarted = true) })
    daemon.host.restart()
    await tick()
    expect(restarted).toBe(true)
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)
  })

  it("默认配置未选主模型时拒绝启动并释放锁", async () => {
    const home = tmp()
    ensureConfig(home)
    await expect(startDaemon({ home })).rejects.toThrow(/model is required/)
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)
  })
})

describe("终端 Channel", () => {
  it("多 Room、Owner 与 Contact 身份、/stop 与 /new 不产生 Signal", async () => {
    const home = tmp()
    writeFileSync(join(home, "config.json"), JSON.stringify(baseConfig))
    const { faux, runtime } = fauxModels()
    const input = new PassThrough()
    const output = new PassThrough()
    let out = ""
    output.on("data", (chunk) => (out += chunk))
    const seen: string[] = []
    faux.setResponses(
      ["私聊回复", "群里回复"].map((text) => (context: any) => {
        seen.push(JSON.stringify(context.messages.at(-1).content))
        return fauxAssistantMessage(text)
      }),
    )
    const daemon = await startDaemon({ home, models: runtime, extraExtensions: [{ def: createTerminalExtension({ input, output }) }] })
    try {
      input.write("在吗\n")
      await tick()
      await daemon.kernel.whenIdle()
      input.write("/room 摸鱼小队 group\n/as 小王\n/stop\n大家好\n")
      await tick()
      await daemon.kernel.whenIdle()
      input.write("/new\n")
      await tick()
      await daemon.kernel.whenIdle()

      expect(seen[0]).toMatch(/\[私聊·main · [^\]]+\] \[Owner\]：在吗/)
      expect(seen[1]).toMatch(/\[群聊·摸鱼小队 · [^\]]+\] 小王：大家好/)
      expect(seen[1]).not.toContain("小王 [Owner]")
      expect(out).toContain("[私聊·main] Sofia：私聊回复")
      expect(out).toContain("[群聊·摸鱼小队] Sofia：群里回复")
      const signals = daemon.kernel.timeline.query({ types: ["signal"] })
      expect(signals.map((s) => s.room)).toEqual(["terminal:direct:main", "terminal:group:摸鱼小队"])
      expect(daemon.kernel.timeline.query({ types: ["session"] })).toMatchObject([{ data: { reason: "terminal /new" } }])
      const system = daemon.kernel.timeline.query({ types: ["system"] })
      expect(JSON.stringify(system.map((s) => s.data))).toContain("terminal_send")
    } finally {
      // shutdown hook 关闭输入会再次触发 onQuit → stop；两次 stop 必须等到同一次收尾
      await Promise.all([daemon.stop(), daemon.stop()])
    }
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)
  })
})

describe("CLI", () => {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const run = (home: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { env: { ...process.env, SOFIA_HOME: home }, encoding: "utf8" })

  it("check 与 export", async () => {
    const home = tmp()
    ensureConfig(home)
    const unconfigured = run(home, "check")
    expect(unconfigured.status).toBe(1)
    expect(unconfigured.stderr).toContain("model is required")

    writeFileSync(join(home, "config.json"), JSON.stringify({ ...baseConfig, extensions: [{ use: "./nope.ts" }] }))
    const bad = run(home, "check")
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain("extension ./nope.ts")

    const unknownModel = { provider: "anthropic", id: "no-such-model" }
    const extensions = [{ use: "@sofia/ext-memory-md", config: { model: unknownModel } }]
    writeFileSync(join(home, "config.json"), JSON.stringify({ ...baseConfig, extensions }))
    const invalid = run(home, "check")
    expect(invalid.status).toBe(1)
    expect(invalid.stderr).toContain('extensions[0].config.model: provider "anthropic" has no model "no-such-model"')
    await expect(startDaemon({ home })).rejects.toThrow(/extensions\[0\].config.model/)
    expect(existsSync(join(home, "daemon.lock"))).toBe(false)

    writeFileSync(join(home, "config.json"), JSON.stringify(baseConfig))
    const ok = run(home, "check")
    expect(ok.stderr).toBe("")
    expect(ok.stdout).toContain("OK")

    const daemon = await startDaemon({ home, models: fauxModels().runtime })
    daemon.kernel.timeline.append({ type: "notice", data: { text: "测试" }, at: Date.parse("2026-11-01") })
    await daemon.stop()
    const lines = run(home, "export").stdout.trim().split("\n").map((l) => JSON.parse(l))
    expect(lines.map((l) => l.type)).toEqual(["system", "notice"])
    expect(run(home, "export", "--since", "2026-11-05").stdout.trim().split("\n")).toHaveLength(1)
    expect(run(home, "bogus").status).toBe(1)
  })
})
