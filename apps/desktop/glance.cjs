const { execFile } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const { promisify } = require("node:util")

const run = promisify(execFile)
const DEFAULT_SETTINGS = { enabled: false, intervalMinutes: 10, blockedApps: [] }

function shouldAutoGlance({ available, connected, dnd, idleState }) {
  return available && connected && !dnd && idleState !== "locked" && idleState !== "idle"
}

function isBlockedApp(blockedApps, bundleId) {
  return blockedApps.some(app => app.bundleId === bundleId)
}

function createGlance({ desktopPresence, sendWindows }) {
  const { app, desktopCapturer, powerMonitor, screen, shell, systemPreferences } = require("electron")
  const file = path.join(app.getPath("userData"), "glance.json")
  // 打包后的应用沿用 Electron 可执行文件名，app.isPackaged 不可靠，按文件位置判断。
  const bundledHelper = path.join(process.resourcesPath, "glance-helper")
  const helperPath = () => fs.existsSync(bundledHelper) ? bundledHelper : path.join(__dirname, "native", "build", "glance-helper")
  let settings = { ...DEFAULT_SETTINGS, ...(fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"))) }
  let lastGlance
  let previousState
  let announced
  let url
  let socket
  let retry
  let delay = 1000
  let scheduler

  function getGlance() {
    const permission = process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : "unknown"
    const helper = fs.existsSync(helperPath())
    const connected = socket?.readyState === WebSocket.OPEN
    const state = { settings, permission, helper, connected, ...(lastGlance && { lastGlance }) }
    if (connected) {
      const announcement = JSON.stringify({
        type: "glance_hello", available: isAvailable(state), intervalMinutes: settings.intervalMinutes,
      })
      if (announcement !== announced) {
        socket.send(announcement)
        announced = announcement
      }
    }
    if (!previousState || Object.keys(state).some(key => state[key] !== previousState[key])) {
      previousState = state
      sendWindows("launcher:glance-state", state)
    }
    return state
  }

  function isAvailable({ settings, permission, helper }) {
    return settings.enabled && permission === "granted" && helper
  }

  async function helper(command) {
    const { stdout } = await run(helperPath(), [command])
    return JSON.parse(stdout)
  }

  // 未请求过权限时，getSources 会弹出系统授权框。
  async function capture() {
    const { app, bundleId, title } = await helper("frontmost")
    if (isBlockedApp(settings.blockedApps, bundleId)) return { blocked: true, app }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const { width, height } = display.size
    const scale = 1568 / Math.max(width, height)
    const thumbnailSize = { width: Math.round(width * scale), height: Math.round(height * scale) }
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize })
    const source = sources.find(item => item.display_id === String(display.id))
    if (!source || source.thumbnail.isEmpty()) throw new Error("无法截取屏幕，请检查屏幕录制权限")
    return { data: source.thumbnail.toJPEG(80).toString("base64"), mimeType: "image/jpeg", app, bundleId, title, at: Date.now() }
  }

  const toEvent = (source, { at, app, title, data, mimeType }) => ({ at, source, app, title, image: `data:${mimeType};base64,${data}` })

  // Only captures Sofia actually receives count as her last Glance.
  function publishCapture(source, result) {
    lastGlance = toEvent(source, result)
    sendWindows("launcher:glance", lastGlance)
    getGlance()
    return lastGlance
  }

  function sendGlance(ws, source, { data, mimeType, app, title, at }) {
    ws.send(JSON.stringify({ type: "glance", source, image: { data, mimeType }, app, title, at }))
  }

  async function ownerCapture(send) {
    if (send && socket?.readyState !== WebSocket.OPEN) throw new Error("后台服务未连接")
    const result = await capture()
    if (result.blocked) return { at: Date.now(), source: "owner", blocked: true, app: result.app }
    if (!send) return toEvent("owner", result)
    sendGlance(socket, "owner", result)
    return publishCapture("owner", result)
  }

  async function autoGlance() {
    const state = getGlance()
    const idleState = powerMonitor.getSystemIdleState(settings.intervalMinutes * 60)
    if (!shouldAutoGlance({ available: isAvailable(state), connected: state.connected, dnd: desktopPresence.dnd, idleState })) return
    const result = await capture()
    if (result.blocked || socket?.readyState !== WebSocket.OPEN) return
    sendGlance(socket, "auto", result)
    publishCapture("auto", result)
  }

  function restartScheduler() {
    clearInterval(scheduler)
    if (settings.enabled) {
      scheduler = setInterval(() => { void autoGlance().catch(() => {}) }, settings.intervalMinutes * 60_000)
    }
  }

  async function answerRequest(ws, id) {
    let reply
    try {
      const result = await capture()
      if (result.blocked) {
        reply = result
      } else {
        const { data, mimeType, app, title } = result
        publishCapture("tool", result)
        reply = { image: { data, mimeType }, app, title }
      }
    } catch (error) {
      reply = { error: error.message }
    }
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "glance_result", id, ...reply }))
  }

  function connect() {
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      if (socket !== ws) return
      delay = 1000
      getGlance()
    }
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return
      const frame = JSON.parse(data)
      if (frame.type === "glance_request" && typeof frame.id === "string") void answerRequest(ws, frame.id)
    }
    // Electron 的 Node WebSocket 在连接被拒时只触发 error、不触发 close（daemon 刚启动尚未监听时会遇到）。
    ws.onerror = ws.onclose = () => {
      if (socket !== ws) return
      socket = announced = undefined
      getGlance()
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 8000)
    }
  }

  function syncDaemon({ status, desktopUrl }) {
    const next = status === "running" ? desktopUrl : undefined
    if (next === url) return
    url = next
    clearTimeout(retry)
    const previous = socket
    socket = announced = undefined
    previous?.close()
    delay = 1000
    if (url) connect()
    getGlance()
  }

  restartScheduler()
  return {
    getGlance, syncDaemon,
    setGlanceSettings(patch) {
      const next = { ...settings, ...patch }
      const temp = file + "." + process.pid + ".tmp"
      fs.writeFileSync(temp, JSON.stringify(next))
      fs.renameSync(temp, file)
      settings = next
      announced = undefined
      restartScheduler()
      return getGlance()
    },
    listRunningApps: () => helper("apps"),
    openScreenPermission: () => shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"),
    previewGlance: () => ownerCapture(false),
    glanceNow: () => ownerCapture(true),
    dispose() {
      clearInterval(scheduler)
      syncDaemon({ status: "stopped" })
    },
  }
}

module.exports = { createGlance, shouldAutoGlance, isBlockedApp }
