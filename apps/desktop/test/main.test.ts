import { EventEmitter } from "node:events"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createRequire, Module } from "node:module"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { setImmediate } from "node:timers/promises"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"

const require = createRequire(import.meta.url)

interface MenuItem {
  label?: string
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

async function launch(trayAvailable = true) {
  const home = mkdtempSync(join(tmpdir(), "sofia-desktop-main-"))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  vi.stubEnv("SOFIA_HOME", home)
  vi.stubEnv("SOFIA_DESKTOP_SMOKE", undefined)
  vi.stubEnv("SOFIA_DESKTOP_DEV_URL", undefined)
  const daemon = {
    boot: vi.fn(), onChange: vi.fn(), stop: vi.fn(async () => {}),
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
    getPath: () => home, whenReady: () => Promise.resolve(), dock, focus: vi.fn(), exit: vi.fn(),
    quit: vi.fn(() => {
      if (!emitCancelable(app, "before-quit").mock.calls.length) app.emit("will-quit")
    }),
  })
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getNormalBounds: () => ({ x: 5, y: 8, width: 900, height: 650 }),
    isMinimized: vi.fn(() => false), restore: vi.fn(), show: vi.fn(), hide: vi.fn(), focus: vi.fn(),
    isFullScreen: vi.fn(() => false), setFullScreen: vi.fn(), setMenuBarVisibility: vi.fn(),
    loadFile: vi.fn(), webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn(), send: vi.fn() }),
  })
  const tray = { destroy: vi.fn(), setToolTip: vi.fn(), setContextMenu: vi.fn<(menu: MenuItem[]) => void>() }
  const powerMonitor = new EventEmitter()
  const appIcon = { isEmpty: () => false }
  const Menu = { buildFromTemplate: (items: MenuItem[]) => items, setApplicationMenu: vi.fn<(menu: MenuItem[]) => void>() }
  const electron = {
    app, powerMonitor, Menu,
    BrowserWindow: vi.fn(function () { return win }),
    Tray: vi.fn(function () { return tray }),
    nativeImage: { createFromPath: (file: string) => basename(file) === "icon.png" ? appIcon : { isEmpty: () => !trayAvailable } },
    ipcMain: { handle: vi.fn(), on: vi.fn() }, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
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
  const platform = process.platform
  Object.defineProperty(process, "platform", { value: "darwin" })
  try {
    require(mainId)
  } finally {
    Object.defineProperty(process, "platform", { value: platform })
  }
  await setImmediate()
  expect(app.exit).not.toHaveBeenCalled()
  return {
    app, appIcon, appMenu: Menu.setApplicationMenu.mock.lastCall![0], daemon, dock, home, powerMonitor, tray, win,
    trayItem: (label: string) => menuItem(tray.setContextMenu.mock.lastCall![0], label),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it("saves the window bounds and hides the window and Dock on close", async () => {
  const { win, dock, home, daemon } = await launch()
  expect(emitCancelable(win, "close")).toHaveBeenCalledOnce()
  expect(JSON.parse(readFileSync(join(home, "window-state.json"), "utf8"))).toEqual(win.getNormalBounds())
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
  const { app, appMenu, daemon, powerMonitor, tray, trayItem } = await launch()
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
  expect(daemon.stop).toHaveBeenCalledOnce()
  expect(willQuit).not.toHaveBeenCalled()
  stopped.resolve()
  await setImmediate()
  expect(willQuit).toHaveBeenCalledOnce()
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
