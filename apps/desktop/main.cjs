// Electron 只负责窗口生命周期。聊天和形象都在隔离的网页里运行。
const { app, BrowserWindow, nativeImage, screen, shell } = require("electron")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const url = process.env.SOFIA_DESKTOP_URL || "ws://127.0.0.1:47822"
const smoke = process.env.SOFIA_DESKTOP_SMOKE === "1"
const isMac = process.platform === "darwin"
let win
let appIcon
let isQuitting = false

if (smoke) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sofia-desktop-smoke-"))
  app.setPath("userData", profile)
  app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }))
}
const statePath = path.join(app.getPath("userData"), "window-state.json")

function loadAppIcon() {
  try {
    const image = nativeImage.createFromPath(path.join(__dirname, "assets", "icon.png"))
    if (!image.isEmpty()) return image
  } catch {
    // 图标不可读时，窗口沿用系统默认图标。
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
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event) => event.preventDefault())
  win.on("close", (event) => {
    saveBounds()
    if (isMac && !smoke && !isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on("closed", () => { win = undefined })

  if (process.env.SOFIA_DESKTOP_DEV_URL) {
    const devUrl = new URL(process.env.SOFIA_DESKTOP_DEV_URL)
    devUrl.searchParams.set("url", url)
    return win.loadURL(devUrl.toString())
  }
  return win.loadFile(path.join(__dirname, "dist", "index.html"), { query: { url } })
}

app.on("before-quit", () => { isQuitting = true })
if (!smoke) {
  app.on("activate", () => {
    if (win && !win.isDestroyed()) win.show()
    else if (app.isReady()) void createWindow()
  })
}
app.on("window-all-closed", () => { if (!isMac || smoke) app.quit() })

app.whenReady().then(async () => {
  appIcon = loadAppIcon()
  if (isMac && appIcon) app.dock?.setIcon(appIcon)
  await createWindow()
  if (smoke) {
    setTimeout(async () => {
      try {
        const state = await win.webContents.executeJavaScript(`({
          avatar: Boolean(document.querySelector("#avatar")?.childElementCount),
          status: Boolean(document.querySelector(".connection-trigger")),
          connected: Boolean(document.querySelector('.connection-trigger[data-connection="online"]'))
        })`)
        console.log("[desktop smoke]", JSON.stringify(state))
        app.exit(state.avatar && state.status ? 0 : 1)
      } catch {
        app.exit(1)
      }
    }, Number(process.env.SOFIA_DESKTOP_SMOKE_MS || 4000))
  }
}).catch(() => {
  console.error("Sofia 桌面窗口加载失败")
  app.exit(1)
})
