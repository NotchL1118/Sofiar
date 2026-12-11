const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, screen, shell, Tray } = require("electron")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { builtIn, copyAvatar, listAvatars, resolveAvatarAsset } = require("./asset-protocol.cjs")
const { overlayPlacement } = require("./overlay-position.cjs")
const { followDaemonLog } = require("./daemon-log.cjs")
const { createDaemonManager } = require("./daemon-manager.cjs")
const { createGlance } = require("./glance.cjs")
const { createLocalHost } = require("./local-host.cjs")

const smoke = process.env.SOFIA_DESKTOP_SMOKE === "1"
const devUrl = process.env.SOFIA_DESKTOP_DEV_URL && new URL(process.env.SOFIA_DESKTOP_DEV_URL)
const isMac = process.platform === "darwin"
let win
let glance
let localHost
let daemonLog
let appIcon
let tray
let overlayWin
let overlayLoaded
let overlayHit = false
let drag
let cursorTimer
let lastCursor
let leavingFullscreen
let transition = 0
let registeredShortcut = ""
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

function readObject(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"))
    if (value && typeof value === "object" && !Array.isArray(value)) return value
  } catch { /* First launch or incomplete local preferences. */ }
  return {}
}

function readPreferences() {
  const saved = readObject(preferencesPath)
  return {
    autoStart: saved.autoStart === true, dnd: saved.dnd === true, closeToOverlay: saved.closeToOverlay !== false,
    avatarId: typeof saved.avatarId === "string" ? saved.avatarId : builtIn.id,
    overlayScale: ["sm", "md", "lg"].includes(saved.overlayScale) ? saved.overlayScale : "md",
    shortcut: typeof saved.shortcut === "string" ? saved.shortcut : "CommandOrControl+Shift+S",
    launchMode: ["stage", "overlay", "last"].includes(saved.launchMode) ? saved.launchMode : "stage",
    followPointer: saved.followPointer !== false,
    lastVisibleMode: saved.lastVisibleMode === "overlay" ? "overlay" : "stage",
  }
}
const prefs = readPreferences()
const savedBounds = readObject(statePath)
const desktopPresence = {
  mode: "stage", emotion: "neutral", posture: "idle", blush: false, dnd: prefs.dnd,
  avatarId: builtIn.id, modelUrl: builtIn.modelUrl,
  closeToOverlay: prefs.closeToOverlay, launchMode: prefs.launchMode, overlayScale: prefs.overlayScale, shortcut: prefs.shortcut,
  followPointer: prefs.followPointer,
  snappedEdge: null,
}

function savePreferences(patch) {
  const next = { ...prefs, ...patch }
  const tmp = preferencesPath + "." + process.pid + ".tmp"
  fs.writeFileSync(tmp, JSON.stringify(next))
  fs.renameSync(tmp, preferencesPath)
  Object.assign(prefs, patch)
}

const daemon = createDaemonManager({
  autoStart: prefs.autoStart, ensureDefaultConfig: () => localHost.ensureConfig(),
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
  const { x, y, width, height } = savedBounds
  if (![x, y, width, height].every(Number.isSafeInteger) || width < 380 || height < 480) return { width: 900, height: 650 }
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea
  const w = Math.min(width, area.width)
  const h = Math.min(height, area.height)
  return {
    width: w, height: h,
    x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - h)),
  }
}

function saveBounds() {
  if (smoke) return
  if (win && !win.isDestroyed()) Object.assign(savedBounds, win.getNormalBounds())
  try {
    fs.writeFileSync(statePath, JSON.stringify(savedBounds))
  } catch {
    console.warn("无法保存桌面窗口位置")
  }
}

const webPreferences = {
  preload: path.join(__dirname, "preload.cjs"),
  contextIsolation: true, nodeIntegration: false, sandbox: true,
}

function loadWindow(window, mode) {
  window.setMenuBarVisibility(false)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  window.webContents.on("will-navigate", event => {
    if (!devUrl || URL.parse(event.url)?.origin !== devUrl.origin) event.preventDefault()
  })
  const query = { url: daemon.getState().desktopUrl, ...(mode === "overlay" && { mode }) }
  if (devUrl) {
    const target = new URL(devUrl)
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value)
    return window.loadURL(target.toString())
  }
  return window.loadFile(path.join(__dirname, "dist", "index.html"), { query })
}

function createWindow() {
  win = new BrowserWindow({
    ...initialBounds(),
    minWidth: 380,
    minHeight: 480,
    show: !smoke && desktopPresence.mode === "stage",
    title: "Sofia",
    ...(appIcon ? { icon: appIcon } : {}),
    ...(isMac ? {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 18 },
      vibrancy: "sidebar",
      visualEffectState: "active",
      backgroundColor: "#00000000",
    } : {}),
    webPreferences,
  })
  win.on("close", (event) => {
    if (isMac && !smoke && !isQuitting) {
      event.preventDefault()
      void setPresenceMode(closedMode(), { remember: false })
    } else if (!isMac && !smoke && !isQuitting) {
      event.preventDefault()
      quitApp()
    } else {
      saveBounds()
    }
  })
  win.on("closed", () => { win = undefined })

  return loadWindow(win, "stage")
}

function sendWindows(channel, payload) {
  for (const window of [win, overlayWin]) {
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

function publishPresence() {
  sendWindows("launcher:presence", { ...desktopPresence })
  trackCursor()
  updateTray(daemon.getState())
}

// The Overlay only receives pointer events over its own window, so the rest of the screen is polled.
function trackCursor() {
  const wanted = Boolean(overlayWin) && desktopPresence.mode === "overlay" && desktopPresence.followPointer
  if (wanted === Boolean(cursorTimer)) return
  clearInterval(cursorTimer)
  cursorTimer = wanted ? setInterval(sendCursor, 40) : undefined
  lastCursor = undefined
}

function sendCursor() {
  if (!overlayWin || overlayWin.isDestroyed()) return
  const cursor = screen.getCursorScreenPoint()
  const { x, y } = overlayWin.getBounds()
  const point = { x: cursor.x - x, y: cursor.y - y }
  if (lastCursor?.x === point.x && lastCursor.y === point.y) return
  lastCursor = point
  overlayWin.webContents.send("launcher:cursor", point)
}

function closedMode() { return desktopPresence.closeToOverlay && tray ? "overlay" : "hidden" }

function setOverlayHit(hit) {
  if (!overlayWin || overlayHit === hit) return
  overlayHit = hit
  overlayWin.setIgnoreMouseEvents(!hit, { forward: true })
}

function createOverlay() {
  const bounds = placeOverlay(savedBounds.overlay)
  overlayWin = new BrowserWindow({
    ...bounds, show: false, frame: false, transparent: true, hasShadow: false,
    resizable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
    backgroundColor: "#00000000", title: "Sofia", webPreferences,
  })
  overlayWin.setAlwaysOnTop(true, "floating")
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  overlayWin.setIgnoreMouseEvents(true, { forward: true })
  overlayHit = false
  overlayWin.on("close", event => {
    if (!isQuitting) { event.preventDefault(); void setPresenceMode("hidden") }
  })
  overlayWin.on("closed", () => { overlayWin = undefined; overlayLoaded = undefined; drag = undefined; trackCursor() })
  overlayLoaded = loadWindow(overlayWin, "overlay")
  saveBounds()
}

function placeOverlay(saved) {
  const { bounds, snappedEdge } = overlayPlacement(screen, desktopPresence.overlayScale, saved)
  overlayWin?.setBounds(bounds)
  savedBounds.overlay = { ...bounds, snappedEdge }
  desktopPresence.snappedEdge = snappedEdge
  return bounds
}

function reclampOverlay() {
  const saved = savedBounds.overlay
  if (drag || (!overlayWin && !saved)) return
  const prev = desktopPresence.snappedEdge
  placeOverlay(saved)
  if (Object.entries(savedBounds.overlay).some(([key, value]) => saved?.[key] !== value)) saveBounds()
  if (prev !== desktopPresence.snappedEdge) publishPresence()
}

function dragOverlay(payload) {
  if (!payload || !overlayWin || desktopPresence.mode !== "overlay") return
  const { phase } = payload
  if (phase === "start") {
    drag = { bounds: overlayWin.getBounds(), cursor: screen.getCursorScreenPoint() }
    return
  }
  if (!drag || (phase !== "move" && phase !== "end")) return
  const cursor = screen.getCursorScreenPoint()
  const x = Math.round(drag.bounds.x + cursor.x - drag.cursor.x)
  const y = Math.round(drag.bounds.y + cursor.y - drag.cursor.y)
  if (phase === "move") {
    overlayWin.setBounds({ ...drag.bounds, x, y })
    return
  }
  const prev = desktopPresence.snappedEdge
  placeOverlay({ x, y })
  drag = undefined
  saveBounds()
  if (prev !== desktopPresence.snappedEdge) publishPresence()
}

// remember: false for transitions the Owner did not choose (closing the main window),
// so they do not decide which mode the "last" launch preference restores.
async function setPresenceMode(mode, { remember = true } = {}) {
  if (!["stage", "overlay", "hidden"].includes(mode)) throw new TypeError("未知的形象模式")
  if (isQuitting) return
  const request = ++transition
  if (mode !== "stage" && win?.isFullScreen()) {
    if (!leavingFullscreen) {
      leavingFullscreen = new Promise(resolve => win.once("leave-full-screen", () => {
        leavingFullscreen = undefined
        resolve()
      }))
      win.setFullScreen(false)
    }
    await leavingFullscreen
    if (request !== transition || isQuitting) return
  }
  if (mode !== "stage" && desktopPresence.mode === "stage") saveBounds()
  if (drag) {
    drag = undefined
    placeOverlay(savedBounds.overlay)
  }
  if (remember && mode !== "hidden" && prefs.lastVisibleMode !== mode) savePreferences({ lastVisibleMode: mode })
  desktopPresence.mode = mode
  if (mode !== "overlay" && overlayWin) { setOverlayHit(false); overlayWin.hide() }
  if (mode === "stage") {
    publishPresence()
    if (isMac && app.dock && !app.dock.isVisible()) {
      await app.dock.show()
      if (request !== transition || isQuitting) {
        if (!isQuitting && tray && desktopPresence.mode !== "stage") app.dock.hide()
        return
      }
      if (appIcon) app.dock.setIcon(appIcon)
    }
    if (!win) await createWindow()
    if (request !== transition || isQuitting) return
    if (win.isMinimized()) win.restore()
    win.show()
    if (isMac) app.focus({ steal: true })
    win.focus()
    return
  }
  win?.hide()
  if (tray) app.dock?.hide()
  if (mode === "hidden") return publishPresence()
  try {
    if (!overlayWin) createOverlay()
    publishPresence()
    await overlayLoaded
    if (request === transition && !isQuitting) overlayWin.showInactive()
  } catch {
    if (request !== transition || isQuitting) return
    overlayWin?.destroy()
    console.warn("无法打开桌宠模式，已恢复聊天窗口")
    await showWindow()
  }
}

function showWindow() { return setPresenceMode("stage") }

async function openSettings() {
  await showWindow()
  if (!isQuitting && desktopPresence.mode === "stage") win.webContents.send("launcher:open-settings")
}

async function onShortcut() {
  if (isQuitting) return
  if (desktopPresence.mode === "hidden") return setPresenceMode(prefs.lastVisibleMode)
  if (desktopPresence.mode === "stage") return setPresenceMode(win?.isFocused() ? "overlay" : "stage")
  await overlayLoaded
  if (isQuitting || desktopPresence.mode !== "overlay") return
  overlayWin.show()
  overlayWin.focus()
  overlayWin.webContents.send("launcher:quick-reply")
}

function setShortcut(accelerator) {
  if (smoke || accelerator === registeredShortcut) return
  if (accelerator && !globalShortcut.register(accelerator, onShortcut)) throw new Error("无法注册此快捷键")
  if (registeredShortcut) globalShortcut.unregister(registeredShortcut)
  registeredShortcut = accelerator
}

async function updateAvatarState(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("无效的形象设置")
  const changes = {}, saved = {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === desktopPresence[key]) continue
    switch (key) {
      case "blush": case "dnd": case "closeToOverlay": case "followPointer":
        if (typeof value !== "boolean") throw new TypeError("无效的开关值")
        break
      case "emotion": case "posture":
        if (typeof value !== "string" || !value || value.length > 64) throw new TypeError("无效的形象状态")
        break
      case "launchMode":
        if (!["stage", "overlay", "last"].includes(value)) throw new TypeError("无效的启动模式")
        break
      case "overlayScale":
        if (!["sm", "md", "lg"].includes(value)) throw new TypeError("无效的形象尺寸")
        break
      case "shortcut":
        if (typeof value !== "string" || value.length > 128) throw new TypeError("无效的快捷键")
        break
      case "avatarId": {
        const choice = (await listAvatars(daemon.getState().home)).find(item => item.id === value)
        if (!choice) throw new Error("找不到此形象")
        changes.modelUrl = choice.modelUrl
        break
      }
      default: throw new TypeError("未知的形象设置")
    }
    changes[key] = value
    if (!["emotion", "blush", "posture"].includes(key)) saved[key] = value
  }
  if (!Object.keys(changes).length) return
  if ("shortcut" in changes) setShortcut(changes.shortcut)
  if (Object.keys(saved).length) savePreferences(saved)
  Object.assign(desktopPresence, changes)
  if (changes.overlayScale && (overlayWin || savedBounds.overlay)) {
    placeOverlay(savedBounds.overlay)
    saveBounds()
  }
  publishPresence()
}

function trustedWindow(event) {
  return !isQuitting && event.senderFrame && [win, overlayWin].find(window =>
    window && !window.isDestroyed() && window.webContents.mainFrame === event.senderFrame)
}

function registerLauncherIpc() {
  const handle = (channel, action) => ipcMain.handle(`launcher:${channel}`, (event, ...args) => {
    if (!trustedWindow(event)) throw new Error("Launcher unavailable")
    return action(...args)
  })
  handle("get-presence", () => ({ ...desktopPresence }))
  handle("get-glance", glance.getGlance)
  handle("set-glance-settings", glance.setGlanceSettings)
  handle("list-running-apps", glance.listRunningApps)
  handle("open-screen-permission", glance.openScreenPermission)
  handle("preview-glance", glance.previewGlance)
  handle("glance-now", glance.glanceNow)
  handle("set-presence-mode", setPresenceMode)
  handle("update-avatar-state", updateAvatarState)
  handle("list-avatars", () => listAvatars(daemon.getState().home))
  handle("import-avatar", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(desktopPresence.mode === "overlay" ? overlayWin : win, {
      title: "导入形象", filters: [{ name: "VRM", extensions: ["vrm"] }], properties: ["openFile"],
    })
    if (canceled || !filePaths[0] || isQuitting) return null
    const home = daemon.getState().home
    const id = await copyAvatar(home, filePaths[0])
    await updateAvatarState({ avatarId: id })
    return { avatars: await listAvatars(home), id }
  })
  handle("reset-overlay-position", () => {
    placeOverlay(undefined)
    saveBounds()
    publishPresence()
  })
  ipcMain.on("launcher:overlay-hit", (event, hit) => {
    if (typeof hit === "boolean" && overlayWin && trustedWindow(event) === overlayWin && desktopPresence.mode === "overlay") setOverlayHit(hit)
  })
  ipcMain.on("launcher:drag-overlay", (event, payload) => {
    if (overlayWin && trustedWindow(event) === overlayWin) dragOverlay(payload)
  })
  handle("get-state", daemon.getState)
  ipcMain.on("launcher:logs", event => {
    const [port] = event.ports
    if (!port) return
    if (!trustedWindow(event)) return port.close()
    const unsubscribe = daemonLog.subscribe(lines => port.postMessage(lines))
    port.once("close", unsubscribe)
    port.start()
  })
  handle("start-daemon", daemon.start)
  handle("stop-daemon", daemon.stop)
  handle("restart-daemon", daemon.restart)
  handle("set-auto-start", (enabled) => {
    if (typeof enabled !== "boolean") throw new TypeError("Expected a boolean for autoStart")
    savePreferences({ autoStart: enabled })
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
    { label: "桌宠模式", type: "checkbox", checked: desktopPresence.mode === "overlay",
      click: () => setPresenceMode(desktopPresence.mode === "overlay" ? "stage" : "overlay") },
    { label: "专注勿扰", type: "checkbox", checked: desktopPresence.dnd, click: () => updateAvatarState({ dnd: !desktopPresence.dnd }) },
    { label: "隐藏形象", enabled: desktopPresence.mode !== "hidden", click: () => setPresenceMode("hidden") },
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
    void setPresenceMode(closedMode(), { remember: false })
    return
  }
  isQuitting = true
  glance?.dispose()
  clearInterval(cursorTimer)
  overlayWin?.destroy()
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
  if (prefs.avatarId !== builtIn.id) {
    const choice = (await listAvatars(home)).find(item => item.id === prefs.avatarId) ?? builtIn
    Object.assign(desktopPresence, { avatarId: choice.id, modelUrl: choice.modelUrl })
  }
  daemonLog = followDaemonLog(home)
  app.once("will-quit", daemonLog.close)
  glance = createGlance({ desktopPresence, sendWindows })
  app.on("browser-window-focus", glance.getGlance)
  screen.on("display-removed", reclampOverlay)
  screen.on("display-metrics-changed", reclampOverlay)
  localHost = createLocalHost({ home, resourcesPath: process.resourcesPath })
  protocol.handle("sofia-asset", async ({ method, url, headers }) => {
    const origin = devUrl?.origin || (headers.get("Origin") === "file://" ? "file://" : "null")
    const cors = { "Access-Control-Allow-Origin": origin }
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, { status: 405, headers: { ...cors, Allow: "GET, HEAD" } })
    }
    const file = await resolveAvatarAsset({ home }, url)
    const response = file && await net.fetch(pathToFileURL(file).href, { method }).catch(() => null)
    if (!response) return new Response(null, { status: 404, headers: cors })
    const resultHeaders = new Headers(response.headers)
    resultHeaders.set("Access-Control-Allow-Origin", origin)
    return new Response(method === "HEAD" ? null : response.body, { status: response.status, headers: resultHeaders })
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
    if (!isQuitting) glance.syncDaemon(state)
    updateTray(state)
    sendWindows("launcher:state", state)
  })
  glance.syncDaemon(daemon.getState())
  if (!smoke) desktopPresence.mode = prefs.launchMode === "last" ? prefs.lastVisibleMode : prefs.launchMode
  await createWindow()
  if (isQuitting) return
  if (!smoke) {
    try { setShortcut(desktopPresence.shortcut) } catch { console.warn("未能注册 Sofia 快捷键") }
    app.once("will-quit", () => setShortcut(""))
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
    const trayIcon = loadIcon("tray.png") || (!isMac && appIcon)
    if (trayIcon) {
      tray = new Tray(trayIcon)
      updateTray(daemon.getState())
      tray.setToolTip("Sofia")
    }
    if (desktopPresence.mode === "overlay") await setPresenceMode("overlay")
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
