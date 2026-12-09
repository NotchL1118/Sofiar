const { app, BrowserWindow, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, screen, shell, Tray } = require("electron")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { resolveAvatarAsset } = require("./asset-protocol.cjs")
const { followDaemonLog } = require("./daemon-log.cjs")
const { createDaemonManager } = require("./daemon-manager.cjs")
const { createLocalHost } = require("./local-host.cjs")

const smoke = process.env.SOFIA_DESKTOP_SMOKE === "1"
const devUrl = process.env.SOFIA_DESKTOP_DEV_URL && new URL(process.env.SOFIA_DESKTOP_DEV_URL)
const isMac = process.platform === "darwin"
let win
let localHost
let daemonLog
let appIcon
let tray
let hidingToBackground = false
let allowQuit = false
let isQuitting = false

protocol.registerSchemesAsPrivileged([{
  scheme: "sofia-asset",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

if (smoke) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sofia-desktop-smoke-"))
  app.setPath("userData", profile)
  process.env.SOFIA_HOME ??= path.join(profile, "home")
  app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }))
}
const statePath = path.join(app.getPath("userData"), "window-state.json")
const preferencesPath = path.join(app.getPath("userData"), "preferences.json")

function readAutoStart() {
  try {
    return JSON.parse(fs.readFileSync(preferencesPath, "utf8")).autoStart === true
  } catch {
    return false
  }
}

const daemon = createDaemonManager({
  autoStart: readAutoStart(), ensureDefaultConfig: () => localHost.ensureConfig(),
  onStartupError: lines => daemonLog.append(lines),
})

function loadIcon(filename) {
  try {
    const image = nativeImage.createFromPath(path.join(__dirname, "assets", filename))
    if (!image.isEmpty()) return image
  } catch {
    // 图标不可读时也允许窗口正常启动。
  }
}

function initialBounds() {
  const defaults = { width: 900, height: 650 }
  try {
    const { x, y, width, height } = JSON.parse(fs.readFileSync(statePath, "utf8"))
    if (![x, y, width, height].every(Number.isSafeInteger) || width < 380 || height < 480) return defaults
    const area = screen.getDisplayMatching({ x, y, width, height }).workArea
    const w = Math.min(width, area.width)
    const h = Math.min(height, area.height)
    return {
      width: w,
      height: h,
      x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
      y: Math.max(area.y, Math.min(y, area.y + area.height - h)),
    }
  } catch {
    return defaults
  }
}

function saveBounds() {
  if (smoke || !win || win.isDestroyed()) return
  try {
    fs.writeFileSync(statePath, JSON.stringify(win.getNormalBounds()))
  } catch {
    console.warn("无法保存桌面窗口位置")
  }
}

function createWindow() {
  win = new BrowserWindow({
    ...initialBounds(),
    minWidth: 380,
    minHeight: 480,
    show: !smoke,
    title: "Sofia",
    ...(appIcon ? { icon: appIcon } : {}),
    ...(isMac ? {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 18 },
      vibrancy: "sidebar",
      visualEffectState: "active",
      backgroundColor: "#00000000",
    } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  })
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event) => {
    if (!devUrl || new URL(event.url).origin !== devUrl.origin) event.preventDefault()
  })
  win.on("close", (event) => {
    if (isMac && !smoke && !isQuitting) {
      event.preventDefault()
      hideToBackground()
    } else {
      saveBounds()
    }
  })
  win.on("closed", () => { win = undefined })

  const { desktopUrl: url } = daemon.getState()
  if (devUrl) {
    devUrl.searchParams.set("url", url)
    return win.loadURL(devUrl.toString())
  }
  return win.loadFile(path.join(__dirname, "dist", "index.html"), { query: { url } })
}

function hideToBackground() {
  saveBounds()
  if (!win || win.isDestroyed()) {
    if (tray) app.dock?.hide()
    return
  }
  if (win.isFullScreen()) {
    if (hidingToBackground) return
    hidingToBackground = true
    win.once("leave-full-screen", () => {
      if (!hidingToBackground || isQuitting) return
      hidingToBackground = false
      win?.hide()
      if (tray) app.dock?.hide()
    })
    win.setFullScreen(false)
    return
  }
  hidingToBackground = false
  win.hide()
  if (tray) app.dock?.hide()
}

async function showWindow() {
  hidingToBackground = false
  if (isQuitting) return
  if (isMac && app.dock && !app.dock.isVisible()) {
    await app.dock.show()
    if (isQuitting) return
    if (appIcon) app.dock.setIcon(appIcon)
  }
  if (!win) {
    await createWindow()
    if (isQuitting) return
  } else {
    if (win.isMinimized()) win.restore()
    win.show()
  }
  if (isMac) app.focus({ steal: true })
  win?.focus()
}

async function openSettings() {
  await showWindow()
  if (isQuitting) return
  win.webContents.send("launcher:open-settings")
}

function registerLauncherIpc() {
  const handle = (channel, action) => ipcMain.handle(`launcher:${channel}`, (event, ...args) => {
    if (isQuitting || !win || event.senderFrame !== win.webContents.mainFrame) throw new Error("Launcher unavailable")
    return action(...args)
  })
  handle("get-state", daemon.getState)
  ipcMain.on("launcher:logs", event => {
    const [port] = event.ports
    if (isQuitting || !win || event.senderFrame !== win.webContents.mainFrame) return port.close()
    const unsubscribe = daemonLog.subscribe(lines => port.postMessage(lines))
    port.once("close", unsubscribe)
    port.start()
  })
  handle("start-daemon", daemon.start)
  handle("stop-daemon", daemon.stop)
  handle("restart-daemon", daemon.restart)
  handle("set-auto-start", (enabled) => {
    if (typeof enabled !== "boolean") throw new TypeError("Expected a boolean for autoStart")
    const tmp = `${preferencesPath}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ autoStart: enabled }))
    fs.renameSync(tmp, preferencesPath)
    daemon.setAutoStart(enabled)
  })
  handle("read-config", localHost.readConfig)
  handle("write-config", async (config) => {
    const result = await localHost.writeConfig(config)
    daemon.refreshConfig()
    return result
  })
  handle("get-catalog", localHost.getCatalog)
  handle("get-extensions", localHost.getExtensions)
  handle("read-secrets", localHost.readSecrets)
  handle("write-secrets", localHost.writeSecrets)
  handle("open-home-dir", async () => {
    const error = await shell.openPath(daemon.getState().home)
    if (error) throw new Error(error)
  })
}

function updateTray({ status, mode }) {
  if (!tray) return
  const statusLabel = { running: "运行中", stopped: "已停止", starting: "启动中", stopping: "停止中", error: "异常" }[status]
  const modeLabel = { managed: "应用托管", attached: "外部运行" }[mode]
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `后台服务：${statusLabel}（${modeLabel}）`, enabled: false },
    { type: "separator" },
    { label: "显示 Sofia", click: showWindow },
    { label: "设置…", click: openSettings },
    ...(status === "stopped" || status === "error" ? [
      { label: "启动后台服务", click: () => void daemon.start().catch(() => {}) },
    ] : []),
    ...(status === "running" ? [
      { label: "重启后台服务", click: () => void daemon.restart().catch(() => {}) },
    ] : []),
    ...(status === "running" && mode === "managed" ? [
      { label: "停止后台服务", click: () => void daemon.stop() },
    ] : []),
    { type: "separator" },
    { label: "退出 Sofia", click: quitApp },
  ]))
}

function quitApp() {
  allowQuit = true
  app.quit()
}

function beforeQuit(event) {
  event.preventDefault()
  if (isQuitting) return
  if (isMac && !smoke && !allowQuit && tray) {
    hideToBackground()
    return
  }
  isQuitting = true
  tray?.destroy()
  tray = undefined
  daemon.stop().then(() => {
    app.removeListener("before-quit", beforeQuit)
    app.quit()
  })
}
app.on("before-quit", beforeQuit)
app.on("window-all-closed", () => { if (!isMac || smoke) app.quit() })
process.once("SIGINT", quitApp)
process.once("SIGTERM", quitApp)

app.whenReady().then(async () => {
  const { home } = daemon.getState()
  daemonLog = followDaemonLog(home)
  app.once("will-quit", daemonLog.close)
  localHost = createLocalHost({ home, resourcesPath: process.resourcesPath })
  protocol.handle("sofia-asset", async ({ method, url, headers }) => {
    const origin = devUrl?.origin || (headers.get("Origin") === "file://" ? "file://" : "null")
    const cors = { "Access-Control-Allow-Origin": origin }
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, { status: 405, headers: { ...cors, Allow: "GET, HEAD" } })
    }
    const file = await resolveAvatarAsset(home, url)
    const response = file && await net.fetch(pathToFileURL(file).href, { method }).catch(() => null)
    if (!response) return new Response(null, { status: 404, headers: cors })
    response.headers.set("Access-Control-Allow-Origin", origin)
    return response
  })
  registerLauncherIpc()
  appIcon = loadIcon("icon.png")
  if (isMac && appIcon) app.dock?.setIcon(appIcon)
  if (!smoke) {
    powerMonitor.on("shutdown", () => { allowQuit = true })
    await daemon.boot()
  }
  if (isQuitting) return
  daemon.onChange((state) => {
    updateTray(state)
    if (win && !win.isDestroyed()) win.webContents.send("launcher:state", state)
  })
  await createWindow()
  if (isQuitting) return
  if (!smoke) {
    app.on("activate", showWindow)
    if (isMac) Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: "Sofia", submenu: [
        { label: "设置…", accelerator: "CmdOrCtrl+,", click: openSettings },
        ...(devUrl ? [{ role: "reload" }] : []),
        { type: "separator" },
        { label: "退出 Sofia", accelerator: "CmdOrCtrl+Q", click: quitApp },
      ] },
      { role: "editMenu" },
      { role: "windowMenu" },
    ]))
    const trayIcon = isMac && loadIcon("tray.png")
    if (trayIcon) {
      tray = new Tray(trayIcon)
      updateTray(daemon.getState())
      tray.setToolTip("Sofia")
    }
  } else {
    setTimeout(async () => {
      try {
        const state = await win.webContents.executeJavaScript(`window.sofiaLauncher.getState().then(launcher => ({
          launcher: launcher.status === "stopped" && launcher.pid === null,
          avatar: Boolean(document.querySelector("#avatar")?.childElementCount),
          settings: Boolean(document.querySelector(".settings-trigger"))
        }))`)
        console.log("[desktop smoke]", JSON.stringify(state))
        app.exit(state.avatar && state.settings && state.launcher ? 0 : 1)
      } catch {
        app.exit(1)
      }
    }, Number(process.env.SOFIA_DESKTOP_SMOKE_MS || 4000))
  }
}).catch(async () => {
  console.error("Sofia 桌面窗口加载失败")
  await daemon.stop()
  app.exit(1)
})
