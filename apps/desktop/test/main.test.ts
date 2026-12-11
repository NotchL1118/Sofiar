import { EventEmitter } from "node:events"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire, Module } from "node:module"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { setImmediate } from "node:timers/promises"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"

const require = createRequire(import.meta.url)

interface MenuItem {
  label?: string
  enabled?: boolean
  checked?: boolean
  accelerator?: string
  click?: () => void | Promise<void>
  submenu?: MenuItem[]
}

function menuItem(menu: MenuItem[], label: string) {
  const item = menu.find(item => item.label === label)
  if (!item) throw new Error(`Missing menu item: ${label}`)
  return item
}

function emitCancelable(emitter: EventEmitter, name: string) {
  const preventDefault = vi.fn()
  emitter.emit(name, { preventDefault })
  return preventDefault
}

type Bounds = { x: number; y: number; width: number; height: number }
const workArea = { x: 0, y: 24, width: 1280, height: 800 }
const primaryDisplay = { id: 1, size: { width: 1280, height: 824 }, workArea }
const secondDisplay = {
  id: 2, size: { width: 1920, height: 1080 }, workArea: { x: 1280, y: 100, width: 1920, height: 1000 },
}

function mockWindow(options: Partial<Bounds> = {}) {
  let bounds = { x: options.x ?? 5, y: options.y ?? 8, width: options.width ?? 900, height: options.height ?? 650 }
  return Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => false), destroy: vi.fn(), isFocused: vi.fn(() => true),
    getNormalBounds: () => bounds, getBounds: () => bounds, setBounds: vi.fn((next: Bounds) => { bounds = next }),
    isMinimized: vi.fn(() => false), restore: vi.fn(), show: vi.fn(), showInactive: vi.fn(), hide: vi.fn(), focus: vi.fn(),
    isFullScreen: vi.fn(() => false), setFullScreen: vi.fn(), setMenuBarVisibility: vi.fn(),
    setAlwaysOnTop: vi.fn(), setIgnoreMouseEvents: vi.fn(), setVisibleOnAllWorkspaces: vi.fn(),
    loadFile: vi.fn(), webContents: Object.assign(new EventEmitter(), { mainFrame: {}, setWindowOpenHandler: vi.fn(), send: vi.fn() }),
  })
}

async function launch(trayAvailable = true, prefs: Record<string, unknown> = {}, savedBounds = {}, platform = "darwin") {
  const home = mkdtempSync(join(tmpdir(), "sofia-desktop-main-"))
  writeFileSync(join(home, "preferences.json"), JSON.stringify(prefs))
  writeFileSync(join(home, "window-state.json"), JSON.stringify(savedBounds))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  vi.stubEnv("SOFIA_HOME", home)
  vi.stubEnv("SOFIA_DESKTOP_SMOKE", undefined)
  vi.stubEnv("SOFIA_DESKTOP_DEV_URL", undefined)
  const sockets: GlanceSocket[] = []
  class GlanceSocket {
    static readonly OPEN = 1
    readonly url: string
    readyState = 0
    onopen?: () => void
    onerror?: () => void
    onclose?: () => void
    onmessage?: (event: { data: string }) => void
    send = vi.fn()
    close = vi.fn()
    constructor(url: string) {
      this.url = url
      sockets.push(this)
    }
  }
  vi.stubGlobal("WebSocket", GlanceSocket)
  const originalResources = Object.getOwnPropertyDescriptor(process, "resourcesPath")
  Object.defineProperty(process, "resourcesPath", { value: home, configurable: true })
  onTestFinished(() => {
    if (originalResources) Object.defineProperty(process, "resourcesPath", originalResources)
    else Reflect.deleteProperty(process, "resourcesPath")
  })
  const daemon = {
    boot: vi.fn(), onChange: vi.fn(), setAutoStart: vi.fn(), stop: vi.fn(async () => {}),
    getState: () => ({ home, status: "running", mode: "managed", desktopUrl: "ws://localhost" }),
  }
  vi.spyOn(require("../daemon-manager.cjs"), "createDaemonManager").mockReturnValue(daemon)
  vi.spyOn(require("../daemon-log.cjs"), "followDaemonLog").mockReturnValue({ close: vi.fn() })

  let dockVisible = true
  const dock = {
    isVisible: () => dockVisible,
    show: vi.fn(async () => { dockVisible = true }),
    hide: vi.fn(() => { dockVisible = false }),
    setIcon: vi.fn(),
  }
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, getPath: () => home, whenReady: () => Promise.resolve(), dock, focus: vi.fn(), exit: vi.fn(),
    quit: vi.fn(() => {
      if (!emitCancelable(app, "before-quit").mock.calls.length) app.emit("will-quit")
    }),
  })
  const windows: ReturnType<typeof mockWindow>[] = []
  const BrowserWindow = vi.fn(function (options: Bounds) {
    const window = mockWindow(options)
    windows.push(window)
    return window
  })
  const globalShortcut = { register: vi.fn((_key: string, _callback: () => Promise<void>) => true), unregister: vi.fn() }
  const dialog = { showOpenDialog: vi.fn() }
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => primaryDisplay, getDisplayMatching: vi.fn(() => primaryDisplay),
    getAllDisplays: vi.fn(() => [primaryDisplay, secondDisplay]),
    getCursorScreenPoint: vi.fn(() => ({ x: 1300, y: 200 })),
    getDisplayNearestPoint: vi.fn((point: { x: number; y: number }) => point.x < secondDisplay.workArea.x ? primaryDisplay : secondDisplay),
  })
  const handlers = new Map<string, (event: { senderFrame: object }, ...args: unknown[]) => unknown>()
  const ipcMain = Object.assign(new EventEmitter(), {
    handle: (channel: string, action: (event: { senderFrame: object }, ...args: unknown[]) => unknown) => handlers.set(channel, action),
  })
  const tray = { destroy: vi.fn(), setToolTip: vi.fn(), setContextMenu: vi.fn<(menu: MenuItem[]) => void>() }
  const powerMonitor = new EventEmitter()
  const appIcon = { isEmpty: () => false }
  const Menu = { buildFromTemplate: (items: MenuItem[]) => items, setApplicationMenu: vi.fn<(menu: MenuItem[]) => void>() }
  const systemPreferences = { getMediaAccessStatus: vi.fn(() => "denied") }
  const desktopCapturer = { getSources: vi.fn() }
  const electron = {
    app, powerMonitor, Menu, BrowserWindow, screen, globalShortcut, dialog, ipcMain, systemPreferences, desktopCapturer,
    Tray: vi.fn(function () { return tray }),
    nativeImage: { createFromPath: (file: string) => basename(file) === "icon.png" ? appIcon : { isEmpty: () => !trayAvailable } },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  }

  const electronId = require.resolve("electron")
  const mainId = require.resolve("../main.cjs")
  const previousElectron = require.cache[electronId]
  const previousMain = require.cache[mainId]
  onTestFinished(() => {
    if (previousElectron) require.cache[electronId] = previousElectron
    else delete require.cache[electronId]
    if (previousMain) require.cache[mainId] = previousMain
    else delete require.cache[mainId]
  })
  delete require.cache[mainId]
  require.cache[electronId] = Object.assign(new Module(electronId), { exports: electron, loaded: true })
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    const original = new Set(process.listeners(signal))
    onTestFinished(() => {
      for (const listener of process.listeners(signal)) {
        if (!original.has(listener)) process.off(signal, listener)
      }
    })
  }
  const originalPlatform = process.platform
  Object.defineProperty(process, "platform", { value: platform })
  try {
    require(mainId)
  } finally {
    Object.defineProperty(process, "platform", { value: originalPlatform })
  }
  await setImmediate()
  expect(app.exit).not.toHaveBeenCalled()
  const win = windows[0]!
  function invoke(channel: string, ...args: unknown[]) {
    return handlers.get("launcher:" + channel)!({ senderFrame: win.webContents.mainFrame }, ...args)
  }
  function drag(phase: "start" | "move" | "end", x: number, y: number, rendererPoint?: { screenX: number; screenY: number }) {
    screen.getCursorScreenPoint.mockReturnValue({ x, y })
    ipcMain.emit("launcher:drag-overlay", { senderFrame: windows[1]!.webContents.mainFrame }, { phase, ...rendererPoint })
  }
  return {
    app, appIcon, BrowserWindow, desktopCapturer, dialog, drag, globalShortcut, invoke, ipcMain, handlers, screen, sockets, systemPreferences, windows,
    appMenu: Menu.setApplicationMenu.mock.lastCall?.[0] ?? [], daemon, dock, home, powerMonitor, tray, win,
    trayItem: (label: string) => menuItem(tray.setContextMenu.mock.lastCall![0], label),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("opens a separate Glance socket and uses trusted launcher IPC for settings", async () => {
  const { app, home, invoke, handlers, sockets, win, trayItem } = await launch()
  const ws = sockets[0]!
  expect(ws.url).toBe("ws://localhost")
  expect(invoke("get-glance")).toMatchObject({ settings: { enabled: false, intervalMinutes: 10, blockedApps: [] }, connected: false })
  ws.readyState = 1
  ws.onopen!()
  expect(ws.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([{ type: "glance_hello", available: false, intervalMinutes: 10 }])

  const settings = { enabled: true, intervalMinutes: 5, blockedApps: [{ bundleId: "com.example.private", app: "私密应用" }] }
  expect(invoke("set-glance-settings", settings)).toMatchObject({ settings, connected: true })
  expect(JSON.parse(readFileSync(join(home, "glance.json"), "utf8"))).toEqual(settings)
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({ type: "glance_hello", available: false, intervalMinutes: 5 })
  expect(win.webContents.send).toHaveBeenCalledWith("launcher:glance-state", expect.objectContaining({ settings, connected: true }))
  expect(() => handlers.get("launcher:glance-now")!({ senderFrame: {} })).toThrow("Launcher unavailable")
  const quit = onceAppQuit()
  await trayItem("退出 Sofia").click!()
  await quit
  expect(ws.close).toHaveBeenCalledOnce()

  function onceAppQuit() {
    return new Promise<void>(resolve => app.once("will-quit", resolve))
  }
})

it("reconnects the Glance socket when the connection is refused without a close event", async () => {
  const { sockets, trayItem } = await launch()
  onTestFinished(trayItem("退出 Sofia").click!)
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  sockets[0]!.onerror!()
  vi.advanceTimersByTime(1000)
  expect(sockets).toHaveLength(2)
  // A late close from the failed socket must not schedule a second reconnect.
  sockets[0]!.onclose!()
  sockets[1]!.onerror!()
  vi.advanceTimersByTime(2000)
  expect(sockets).toHaveLength(3)
})

it.runIf(process.platform === "darwin")("captures the display under the cursor and skips a blocked foreground app", async () => {
  const { home, invoke, sockets, desktopCapturer, systemPreferences, screen, trayItem, win } = await launch()
  onTestFinished(trayItem("退出 Sofia").click!)
  const app = "测试编辑器"
  const title = "Sofia"
  const bundleId = "com.example.editor"
  writeFileSync(join(home, "glance-helper"), `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify({ app, title, bundleId })}'\n`, { mode: 0o755 })
  systemPreferences.getMediaAccessStatus.mockReturnValue("granted")
  const thumbnail = { isEmpty: () => false, toJPEG: vi.fn(() => Buffer.from([0])) }
  desktopCapturer.getSources.mockResolvedValue([{ display_id: "1" }, { display_id: "2", thumbnail }])
  const ws = sockets[0]!
  ws.readyState = 1
  ws.onopen!()

  const preview = { at: expect.any(Number), source: "owner", app, title, image: "data:image/jpeg;base64,AA==" }
  expect(await invoke("preview-glance")).toEqual(preview)
  expect(ws.send).toHaveBeenCalledOnce()
  expect(screen.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 1300, y: 200 })
  expect(desktopCapturer.getSources).toHaveBeenCalledWith({ types: ["screen"], thumbnailSize: { width: 1568, height: 882 } })
  expect(thumbnail.toJPEG).toHaveBeenCalledWith(80)
  expect(await invoke("glance-now")).toEqual(preview)
  const image = { data: "AA==", mimeType: "image/jpeg" }
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({ type: "glance", source: "owner", app, title, image, at: expect.any(Number) })
  expect(invoke("get-glance")).toMatchObject({ lastGlance: preview })
  expect(win.webContents.send).toHaveBeenCalledWith("launcher:glance", expect.objectContaining(preview))

  invoke("set-glance-settings", { enabled: true })
  ws.onmessage!({ data: JSON.stringify({ type: "glance_request", id: "tool" }) })
  await vi.waitFor(() => expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({ type: "glance_result", id: "tool", app, title, image }))
  expect(invoke("get-glance")).toMatchObject({ lastGlance: { source: "tool" } })

  invoke("set-glance-settings", { enabled: false, blockedApps: [{ bundleId, app }] })
  desktopCapturer.getSources.mockClear()
  ws.send.mockClear()
  const blocked = { at: expect.any(Number), source: "owner", blocked: true, app }
  expect(await invoke("glance-now")).toEqual(blocked)
  expect(win.webContents.send).not.toHaveBeenCalledWith("launcher:glance", expect.objectContaining(blocked))
  expect(desktopCapturer.getSources).not.toHaveBeenCalled()
  expect(ws.send).not.toHaveBeenCalled()
})

it("saves the window bounds and hides the window and Dock on close", async () => {
  const { win, dock, home, daemon } = await launch()
  expect(emitCancelable(win, "close")).toHaveBeenCalledOnce()
  expect(JSON.parse(readFileSync(join(home, "window-state.json"), "utf8"))).toEqual({
    ...win.getNormalBounds(), overlay: { x: 944, y: 334, width: 320, height: 490, snappedEdge: null },
  })
  expect(win.hide).toHaveBeenCalledOnce()
  expect(dock.hide).toHaveBeenCalledOnce()
  expect(daemon.stop).not.toHaveBeenCalled()
})

it("keeps the daemon and tray running when Quit comes from the Dock", async () => {
  const { app, daemon, tray, win, dock } = await launch()
  expect(emitCancelable(app, "before-quit")).toHaveBeenCalledOnce()
  expect(win.hide).toHaveBeenCalledOnce()
  expect(dock.hide).toHaveBeenCalledOnce()
  expect(daemon.stop).not.toHaveBeenCalled()
  expect(tray.destroy).not.toHaveBeenCalled()
  expect(app.quit).not.toHaveBeenCalled()
})

it.each(["显示 Sofia", "设置…", "activate"])("%s brings back the Dock icon and focuses the window", async action => {
  const { app, appIcon, win, dock, trayItem } = await launch()
  emitCancelable(win, "close")
  dock.setIcon.mockClear()
  if (action === "activate") app.emit("activate")
  else await trayItem(action).click!()
  await setImmediate()
  expect(dock.show).toHaveBeenCalledOnce()
  expect(dock.setIcon).toHaveBeenCalledExactlyOnceWith(appIcon)
  expect(win.show).toHaveBeenCalledOnce()
  expect(app.focus).toHaveBeenCalledExactlyOnceWith({ steal: true })
  expect(win.focus).toHaveBeenCalledOnce()
  if (action === "设置…") expect(win.webContents.send).toHaveBeenCalledWith("launcher:open-settings")
})

it.each(["application menu", "tray", "shutdown", "SIGTERM"])("waits for daemon shutdown before quitting via %s", async action => {
  const { app, appMenu, daemon, globalShortcut, powerMonitor, tray, trayItem, windows } = await launch()
  await trayItem("桌宠模式").click!()
  const stopped = Promise.withResolvers<void>()
  daemon.stop.mockReturnValue(stopped.promise)
  const willQuit = vi.fn()
  app.on("will-quit", willQuit)
  if (action === "shutdown") {
    powerMonitor.emit("shutdown")
    app.quit()
  } else if (action === "SIGTERM") {
    process.emit("SIGTERM")
  } else if (action === "application menu") {
    const quit = menuItem(menuItem(appMenu, "Sofia").submenu!, "退出 Sofia")
    expect(quit.accelerator).toBe("CmdOrCtrl+Q")
    quit.click!()
  } else {
    trayItem("退出 Sofia").click!()
  }
  expect(tray.destroy).toHaveBeenCalledOnce()
  expect(windows[1]!.destroy).toHaveBeenCalledOnce()
  expect(daemon.stop).toHaveBeenCalledOnce()
  expect(willQuit).not.toHaveBeenCalled()
  stopped.resolve()
  await setImmediate()
  expect(willQuit).toHaveBeenCalledOnce()
  expect(globalShortcut.unregister).toHaveBeenCalledWith("CommandOrControl+Shift+S")
})

it("leaves the Dock available on close and honors Dock Quit when the tray icon is missing", async () => {
  const { app, daemon, win, dock } = await launch(false)
  expect(emitCancelable(win, "close")).toHaveBeenCalledOnce()
  expect(win.hide).toHaveBeenCalledOnce()
  expect(dock.hide).not.toHaveBeenCalled()
  const willQuit = vi.fn()
  app.on("will-quit", willQuit)
  app.quit()
  await setImmediate()
  expect(daemon.stop).toHaveBeenCalledOnce()
  expect(willQuit).toHaveBeenCalledOnce()
})

it.each([false, true])("defers hiding until fullscreen exits (reopened: %s)", async reopened => {
  const { app, win, dock } = await launch()
  win.isFullScreen.mockReturnValue(true)
  emitCancelable(win, "close")
  expect(win.setFullScreen).toHaveBeenCalledExactlyOnceWith(false)
  expect(win.hide).not.toHaveBeenCalled()
  expect(dock.hide).not.toHaveBeenCalled()
  if (reopened) app.emit("activate")
  win.emit("leave-full-screen")
  await setImmediate()
  expect(win.hide).toHaveBeenCalledTimes(reopened ? 0 : 1)
  expect(dock.hide).toHaveBeenCalledTimes(reopened ? 0 : 1)
})

it("keeps the window hidden when Quit Sofia interrupts a pending restore", async () => {
  const { app, win, dock, trayItem } = await launch()
  emitCancelable(win, "close")
  const dockShown = Promise.withResolvers<void>()
  dock.show.mockReturnValueOnce(dockShown.promise)
  const showing = trayItem("显示 Sofia").click!()
  expect(dock.show).toHaveBeenCalledOnce()
  expect(win.show).not.toHaveBeenCalled()
  trayItem("退出 Sofia").click!()
  dockShown.resolve()
  await showing
  expect(win.show).not.toHaveBeenCalled()
  expect(app.focus).not.toHaveBeenCalled()
  expect(win.focus).not.toHaveBeenCalled()
})

it("creates one transparent, initially click-through Overlay after close, restoring Stage on demand", async () => {
  const { win, windows, BrowserWindow, trayItem, invoke } = await launch()
  expect(windows).toHaveLength(1)
  emitCancelable(win, "close")
  await setImmediate()
  const overlay = windows[1]!
  expect(BrowserWindow.mock.calls[1]?.[0]).toMatchObject({
    x: 944, y: 334, width: 320, height: 490, frame: false, transparent: true, hasShadow: false,
    resizable: false, skipTaskbar: true, show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  expect(overlay.setAlwaysOnTop).toHaveBeenCalledWith(true, "floating")
  expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, expect.objectContaining({ visibleOnFullScreen: true }))
  expect(overlay.setIgnoreMouseEvents).toHaveBeenCalledExactlyOnceWith(true, { forward: true })
  expect(overlay.loadFile).toHaveBeenCalledWith(expect.any(String), { query: { mode: "overlay", url: "ws://localhost" } })
  expect(overlay.showInactive).toHaveBeenCalledOnce()
  expect(trayItem("桌宠模式").checked).toBe(true)
  await trayItem("桌宠模式").click!()
  expect(overlay.hide).toHaveBeenCalledOnce()
  expect(win.focus).toHaveBeenCalledOnce()
  await invoke("set-presence-mode", "overlay")
  expect(windows).toHaveLength(2)
  expect(overlay.showInactive).toHaveBeenCalledTimes(2)
})

it("uses the close preference, keeps the last visible mode on hide and shares avatar state with both windows", async () => {
  const { home, invoke, win, windows, handlers, trayItem } = await launch(true, { autoStart: true, closeToOverlay: false })
  emitCancelable(win, "close")
  expect(invoke("get-presence")).toMatchObject({ mode: "hidden", closeToOverlay: false })
  expect(windows).toHaveLength(1)
  expect(trayItem("隐藏形象").enabled).toBe(false)
  await trayItem("桌宠模式").click!()
  const frame = { senderFrame: windows[1]!.webContents.mainFrame }
  await handlers.get("launcher:update-avatar-state")!(frame, { blush: true, emotion: "happy", posture: "peek" })
  await trayItem("专注勿扰").click!()
  await trayItem("隐藏形象").click!()
  expect(trayItem("专注勿扰").checked).toBe(true)
  expect(handlers.get("launcher:get-presence")!(frame)).toMatchObject({
    mode: "hidden", dnd: true, emotion: "happy", posture: "peek", blush: true,
  })
  expect(win.webContents.send.mock.lastCall).toEqual(windows[1]!.webContents.send.mock.lastCall)
  const persisted = () => JSON.parse(readFileSync(join(home, "preferences.json"), "utf8"))
  expect(persisted()).toEqual({ autoStart: true, closeToOverlay: false, dnd: true, lastVisibleMode: "overlay",
    launchMode: "stage", avatarId: "builtin", shortcut: "CommandOrControl+Shift+S", overlayScale: "md", followPointer: true })
  await invoke("set-auto-start", false)
  expect(persisted().dnd).toBe(true)
  expect(() => handlers.get("launcher:get-presence")!({ senderFrame: {} })).toThrow("Launcher unavailable")
})

it("reports the screen-wide cursor to the Overlay only while it is shown and following is on", async () => {
  const { invoke, home, screen, windows } = await launch()
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  onTestFinished(() => { vi.useRealTimers() })
  vi.advanceTimersByTime(200)
  expect(screen.getCursorScreenPoint).not.toHaveBeenCalled()
  await invoke("set-presence-mode", "overlay")
  const overlay = windows[1]!
  const points = () => overlay.webContents.send.mock.calls.filter(([channel]) => channel === "launcher:cursor").map(([, point]) => point)
  const { x, y } = overlay.getBounds()
  vi.advanceTimersByTime(200)
  expect(points()).toEqual([{ x: 1300 - x, y: 200 - y }])
  screen.getCursorScreenPoint.mockReturnValue({ x: -400, y: 50 })
  vi.advanceTimersByTime(40)
  expect(points()).toHaveLength(2)
  expect(points()[1]).toEqual({ x: -400 - x, y: 50 - y })
  await invoke("update-avatar-state", { followPointer: false })
  expect(JSON.parse(readFileSync(join(home, "preferences.json"), "utf8"))).toMatchObject({ followPointer: false })
  expect(vi.getTimerCount()).toBe(0)
  await invoke("update-avatar-state", { followPointer: true })
  vi.advanceTimersByTime(40)
  expect(points()).toHaveLength(3)
  await invoke("set-presence-mode", "hidden")
  expect(vi.getTimerCount()).toBe(0)
})

it("follows the native cursor freely without clamping, scales and resets position", async () => {
  const { drag, invoke, ipcMain, windows, home } = await launch()
  await invoke("set-presence-mode", "overlay")
  const overlay = windows[1]!
  const frame = { senderFrame: overlay.webContents.mainFrame }
  ipcMain.emit("launcher:overlay-hit", { senderFrame: {} }, true)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenCalledTimes(1)
  ipcMain.emit("launcher:overlay-hit", frame, true)
  expect(overlay.setIgnoreMouseEvents.mock.lastCall).toEqual([false, { forward: true }])
  drag("start", 1100, 805)
  drag("move", 160, 625, { screenX: 700, screenY: 540 })
  expect(overlay.getBounds()).toMatchObject({ x: 4, y: 154 })
  expect(invoke("get-presence")).toMatchObject({ snappedEdge: null })
  drag("end", 160, 625)
  expect(invoke("get-presence")).toMatchObject({ snappedEdge: "left" })
  const state = JSON.parse(readFileSync(join(home, "window-state.json"), "utf8"))
  expect(state.overlay).toEqual({ x: 4, y: 154, width: 320, height: 490, snappedEdge: "left" })
  expect(state.width).toBe(900)
  await invoke("update-avatar-state", { overlayScale: "lg" })
  expect(overlay.getBounds()).toMatchObject({ x: 4, y: 154, width: 380, height: 560 })
  // Allows placing above the top of the screen without clamping.
  drag("start", 200, 400)
  drag("end", 200, 120)
  expect(overlay.getBounds()).toMatchObject({ x: 4, y: -126 })
  await invoke("reset-overlay-position")
  expect(overlay.getBounds()).toMatchObject({ x: 884, y: 264 })
  expect(invoke("get-presence")).toMatchObject({ snappedEdge: null })
})

it("crosses the screen boundary freely and keeps the exact drop position across displays", async () => {
  const { drag, home, windows } = await launch(true, { launchMode: "overlay" })
  const overlay = windows[1]!
  const saved = () => JSON.parse(readFileSync(join(home, "window-state.json"), "utf8")).overlay
  drag("start", 1224, 790)
  drag("move", 1285, 752)
  expect(overlay.getBounds()).toMatchObject({ x: 1005, y: 296 })
  expect(saved()).toMatchObject({ x: 944, y: 334 })
  drag("end", 1300, 749)
  expect(overlay.getBounds()).toMatchObject({ x: 1020, y: 293 })
  expect(saved()).toMatchObject({ x: 1020, y: 293 })
})

it("clamps the Overlay back onto the primary display when its display is removed", async () => {
  const { drag, home, screen, windows } = await launch(true, { launchMode: "overlay" })
  const overlay = windows[1]!
  drag("start", 1100, 805)
  drag("end", 1756, 580)
  expect(overlay.getBounds()).toMatchObject({ x: 1600, y: 109 })
  screen.getAllDisplays.mockReturnValue([primaryDisplay])
  screen.emit("display-removed", {}, secondDisplay)
  expect(overlay.getBounds()).toEqual({ x: 960, y: 109, width: 320, height: 490 })
  const state = JSON.parse(readFileSync(join(home, "window-state.json"), "utf8"))
  expect(state.overlay).toMatchObject(overlay.getBounds())
})

it("restores saved Overlay and main bounds, ignoring an unavailable display", async () => {
  const { win, windows, invoke } = await launch(true, { launchMode: "last", lastVisibleMode: "overlay", overlayScale: "sm" }, {
    x: -5000, y: -3950, width: 940, height: 700,
    overlay: { x: 8750, y: -5000, width: 260, height: 370, snappedEdge: "right" },
  })
  expect(win.getNormalBounds()).toEqual({ x: 0, y: 24, width: 940, height: 700 })
  expect(windows[1]!.getBounds()).toEqual({ x: 1020, y: 24, width: 260, height: 420 })
  expect(invoke("get-presence")).toMatchObject({ mode: "overlay", snappedEdge: null })
})

it("opens the launch mode the Owner chose, and closing to Overlay does not count as a choice", async () => {
  const persisted = (home: string) => JSON.parse(readFileSync(join(home, "preferences.json"), "utf8"))
  const first = await launch(true, { lastVisibleMode: "overlay" })
  expect(first.invoke("get-presence")).toMatchObject({ mode: "stage", launchMode: "stage" })
  emitCancelable(first.win, "close")
  await setImmediate()
  expect(first.invoke("get-presence")).toMatchObject({ mode: "overlay" })
  expect(persisted(first.home).lastVisibleMode).toBe("overlay")
  await first.invoke("set-presence-mode", "stage")
  emitCancelable(first.win, "close")
  await setImmediate()
  expect(persisted(first.home).lastVisibleMode).toBe("stage")
  await first.invoke("update-avatar-state", { launchMode: "overlay" })
  expect(persisted(first.home).launchMode).toBe("overlay")
  await expect(first.invoke("update-avatar-state", { launchMode: "tray" })).rejects.toThrow("无效的启动模式")
})

it("starts as the Overlay when the launch mode says so, whatever was shown last", async () => {
  const { invoke, windows } = await launch(true, { launchMode: "overlay", lastVisibleMode: "stage" })
  expect(invoke("get-presence")).toMatchObject({ mode: "overlay" })
  expect(windows[1]!.showInactive).toHaveBeenCalled()
})

it("routes the global shortcut by mode and retains a working registration on conflicts", async () => {
  const { win, windows, invoke, globalShortcut } = await launch()
  const [initial, press] = globalShortcut.register.mock.calls[0]!
  expect(initial).toBe("CommandOrControl+Shift+S")
  win.isFocused.mockReturnValueOnce(false)
  await press()
  expect(win.focus).toHaveBeenCalledOnce()
  await press()
  expect(invoke("get-presence")).toMatchObject({ mode: "overlay" })
  await press()
  expect(windows[1]!.focus).toHaveBeenCalledOnce()
  expect(windows[1]!.webContents.send.mock.lastCall).toEqual(["launcher:quick-reply"])
  await invoke("set-presence-mode", "hidden")
  await press()
  expect(invoke("get-presence")).toMatchObject({ mode: "overlay" })
  globalShortcut.register.mockReturnValueOnce(false)
  await expect(invoke("update-avatar-state", { shortcut: "Ctrl+K" })).rejects.toThrow()
  expect(invoke("get-presence")).toMatchObject({ shortcut: initial })
  await invoke("update-avatar-state", { shortcut: "Alt+S" })
  expect(globalShortcut.unregister).toHaveBeenCalledWith(initial)
  await invoke("update-avatar-state", { shortcut: "" })
  expect(globalShortcut.unregister).toHaveBeenCalledWith("Alt+S")
})

it("imports a selected VRM, updates both the list and selected model, and leaves cancellation intact", async () => {
  const { home, invoke, dialog } = await launch()
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await invoke("import-avatar")).toBeNull()
  writeFileSync(join(home, "星 衣.vrm"), "avatar")
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [join(home, "星 衣.vrm")] })
  const modelUrl = "sofia-asset://avatars/" + encodeURIComponent("星 衣.vrm")
  const result = await invoke("import-avatar")
  expect(result).toMatchObject({ id: "file:星 衣.vrm", avatars: [{ id: "builtin" }, { label: "星 衣", modelUrl }] })
  expect(invoke("get-presence")).toMatchObject({ avatarId: "file:星 衣.vrm", modelUrl })
  expect(JSON.parse(readFileSync(join(home, "preferences.json"), "utf8")).avatarId).toBe("file:星 衣.vrm")
  expect(readFileSync(join(home, "avatars", "星 衣.vrm"), "utf8")).toBe("avatar")
  await expect(invoke("update-avatar-state", { avatarId: "dir:missing" })).rejects.toThrow()
})

it("restores a hidden window from the non-macOS tray and quits both windows when Stage closes", async () => {
  const { win, daemon, invoke, windows, trayItem } = await launch(true, {}, {}, "win32")
  await invoke("set-presence-mode", "overlay")
  await trayItem("隐藏形象").click!()
  expect(invoke("get-presence")).toMatchObject({ mode: "hidden" })
  await trayItem("显示 Sofia").click!()
  expect(win.show).toHaveBeenCalledOnce()
  expect(windows[1]!.hide).toHaveBeenCalled()
  emitCancelable(win, "close")
  expect(windows[1]!.destroy).toHaveBeenCalledOnce()
  expect(daemon.stop).toHaveBeenCalledOnce()
})
