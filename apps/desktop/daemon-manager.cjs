const { spawn: spawnProcess } = require("node:child_process")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createInterface } = require("node:readline")

const RESTART_EXIT_CODE = 75
const LOG_CAPACITY = 200
const repoRoot = path.resolve(__dirname, "..", "..")

function redactDiagnostic(line) {
  const credential = /(?:authorization|cookies?|token|secret|password|(?:api|access|private)[-_ ]?key|(?:\b|_)key|session(?:[-_]?id)?)["']?\s*[:=]\s*(?!(?:missing|unset|null|undefined)\s*$)\S/i
  if (credential.test(line) || /\bBearer\s+\S/i.test(line)) return "[已隐藏凭证]"
  return line.replace(/(\w+:\/\/)[^/\s?#]+@/g, "$1[已隐藏凭证]@")
}

function readOptional(file) {
  try {
    return fs.readFileSync(file, "utf8")
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

function discover(home, env) {
  const contents = readOptional(path.join(home, "config.json"))
  let config
  let configError = null
  if (contents !== null) {
    try {
      config = JSON.parse(contents)
    } catch {
      configError = "config.json contains invalid JSON"
    }
  }
  const extensions = Array.isArray(config?.extensions) ? config.extensions : []
  const configuredPort = extensions.find((ext) => ext?.use === "@sofia/ext-desktop")?.config?.port
  const port = Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535 ? configuredPort : 47822
  const desktopUrl = env.SOFIA_DESKTOP_URL || `ws://127.0.0.1:${port}`
  const model = config?.model
  return {
    desktopUrl,
    httpUrl: new URL(desktopUrl).origin.replace(/^ws/, "http"),
    hasModel: Boolean(typeof model?.provider === "string" && model.provider && typeof model.id === "string" && model.id),
    configError,
  }
}

function livePid(home, kill) {
  const contents = readOptional(path.join(home, "daemon.lock"))?.trim()
  if (!contents || !/^\d+$/.test(contents)) return null
  const pid = Number(contents)
  if (!Number.isSafeInteger(pid) || pid <= 0) return null
  try {
    kill(pid, 0)
    return pid
  } catch (error) {
    return error.code === "EPERM" ? pid : null
  }
}

function createDaemonManager({
  env = process.env, spawn = spawnProcess, kill = process.kill, resourcesPath = process.resourcesPath,
  autoStart = false, ensureDefaultConfig, onStartupError,
} = {}) {
  const defaultHome = path.join(os.homedir(), ".sofia")
  const home = path.resolve(env.SOFIA_HOME || defaultHome)
  const events = new EventEmitter()
  const logs = []
  let nextLog = 0
  const stopped = { mode: "managed", status: "stopped", pid: null, error: null }
  const state = { home, isDefaultHome: home === defaultHome, autoStart: Boolean(autoStart), ...stopped }
  let config
  let child = null
  let closed = Promise.resolve()
  let launchRequest = 0

  function getState() {
    config ??= discover(home, env)
    return { ...config, ...state, logs: logs.slice(nextLog).concat(logs.slice(0, nextLog)) }
  }

  function update(changes) {
    Object.assign(state, changes)
    events.emit("change", getState())
  }

  async function boot() {
    if (env.SOFIA_DESKTOP_SMOKE === "1") return
    const request = ++launchRequest
    if (!fs.existsSync(path.join(home, "config.json"))) await ensureDefaultConfig?.()
    if (request === launchRequest) launch(true)
  }

  async function start() {
    const error = launch()
    if (error) throw new Error(error)
  }

  function launch(onBoot = false) {
    if (child || env.SOFIA_DESKTOP_SMOKE === "1") return
    const pid = livePid(home, kill)
    if (pid !== null && state.mode === "attached" && state.pid === pid) return
    config = discover(home, env)
    if (pid !== null) {
      update({ mode: "attached", status: "running", pid, error: null })
      return
    }
    if (onBoot && (!state.autoStart || config.configError || !config.hasModel)) return update(stopped)
    if (config.configError) {
      update({ ...stopped, status: "error", error: config.configError })
      return config.configError
    }
    if (!config.hasModel) {
      update(stopped)
      return "请先在设置中配置模型供应商与主对话模型"
    }

    const entry = resourcesPath && path.join(resourcesPath, "daemon", "entry.cjs")
    const packaged = Boolean(entry && fs.existsSync(entry))
    const devOrigin = URL.parse(env.SOFIA_DESKTOP_DEV_URL)?.origin
    const proc = spawn(
      packaged ? process.execPath : "node",
      [packaged ? entry : path.join(repoRoot, "packages", "daemon", "src", "cli.ts"), "start", "--no-supervise"],
      {
        cwd: packaged ? resourcesPath : repoRoot,
        env: {
          ...env, SOFIA_HOME: home,
          ...(packaged ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
          ...(devOrigin ? { SOFIA_DESKTOP_DEV_ORIGIN: devOrigin } : {}),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    child = proc
    let failure = null
    let lastStderr = ""
    let lastLine = ""
    let startupStderr = []
    for (const stream of [proc.stdout, proc.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on("line", (raw) => {
        const line = redactDiagnostic(raw)
        if (line.trim()) {
          lastLine = line
          if (stream === proc.stderr) {
            lastStderr = line
            if (startupStderr) {
              // Once the daemon logger is active, its stderr mirrors daemon.log.
              if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[/.test(raw)) startupStderr = null
              else {
                startupStderr.push(line)
                if (startupStderr.length > LOG_CAPACITY) startupStderr.shift()
              }
            }
          }
        }
        logs[nextLog] = line
        nextLog = (nextLog + 1) % LOG_CAPACITY
      })
    }
    proc.once("error", (error) => { failure = redactDiagnostic(error.message) })
    proc.once("spawn", () => {
      if (state.status === "starting") update({ status: "running", pid: proc.pid })
    })
    closed = new Promise((resolve) => {
      proc.once("close", (code, signal) => {
        const stopping = state.status === "stopping"
        child = null
        resolve()
        if (!stopping && code === RESTART_EXIT_CODE) return launch()
        if (!stopping && (failure || signal || code !== 0)) {
          const exit = signal ? `Daemon exited on ${signal}` : `Daemon exited with code ${code}`
          const detail = failure || lastStderr || lastLine
          if (startupStderr && onStartupError) {
            if (failure) startupStderr.push(failure)
            startupStderr.push(exit)
            const now = new Date()
            const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, -1).replace("T", " ")
            onStartupError(startupStderr.map(line => `${stamp} [daemon] ERROR ${line}`))
          }
          update({ status: "error", pid: null, error: detail ? `${exit}: ${detail}` : exit })
        } else {
          update({ status: "stopped", pid: null, error: null })
        }
      })
    })
    update({ mode: "managed", status: "starting", pid: proc.pid ?? null, error: null })
  }

  function stopChild() {
    if (!child || state.status === "stopping") return closed
    const proc = child
    const timer = setTimeout(() => proc.kill("SIGKILL"), 5000)
    const done = closed.finally(() => clearTimeout(timer))
    update({ status: "stopping" })
    proc.kill("SIGTERM")
    return done
  }

  return {
    boot,
    start,
    async restart() {
      if (state.mode === "attached") {
        if (state.status === "running") {
          const response = await fetch(`${getState().httpUrl}/api/restart`, { method: "POST" })
          if (!response.ok) throw new Error(`Daemon restart failed (HTTP ${response.status})`)
          config = discover(home, env)
          update({})
        }
        return
      }
      const request = ++launchRequest
      await stopChild()
      if (request === launchRequest) await start()
    },
    stop() {
      launchRequest++
      return stopChild()
    },
    refreshConfig() {
      const next = discover(home, env)
      // A running daemon keeps listening on the port it read at launch.
      if (child || state.mode === "attached") {
        next.desktopUrl = config.desktopUrl
        next.httpUrl = config.httpUrl
      }
      config = next
      update({})
    },
    setAutoStart(enabled) {
      update({ autoStart: Boolean(enabled) })
    },
    getState,
    onChange(listener) {
      events.on("change", listener)
      return () => events.off("change", listener)
    },
  }
}

module.exports = { createDaemonManager }
