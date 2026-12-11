const { contextBridge, ipcRenderer } = require("electron")

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

// did-finish-load can precede the first React effect in a newly opened Overlay.
let quickReplyPending = false
const quickReplyListeners = new Set()
ipcRenderer.on("launcher:quick-reply", () => {
  quickReplyPending = quickReplyListeners.size === 0
  for (const listener of quickReplyListeners) listener()
})

contextBridge.exposeInMainWorld("sofiaLauncher", {
  getPresence: () => ipcRenderer.invoke("launcher:get-presence"),
  onPresence: (callback) => subscribe("launcher:presence", callback),
  getGlance: () => ipcRenderer.invoke("launcher:get-glance"),
  setGlanceSettings: (patch) => ipcRenderer.invoke("launcher:set-glance-settings", patch),
  onGlanceState: (callback) => subscribe("launcher:glance-state", callback),
  onGlance: (callback) => subscribe("launcher:glance", callback),
  listRunningApps: () => ipcRenderer.invoke("launcher:list-running-apps"),
  openScreenPermission: () => ipcRenderer.invoke("launcher:open-screen-permission"),
  previewGlance: () => ipcRenderer.invoke("launcher:preview-glance"),
  glanceNow: () => ipcRenderer.invoke("launcher:glance-now"),
  setPresenceMode: (mode) => ipcRenderer.invoke("launcher:set-presence-mode", mode),
  updateAvatarState: (patch) => ipcRenderer.invoke("launcher:update-avatar-state", patch),
  resetOverlayPosition: () => ipcRenderer.invoke("launcher:reset-overlay-position"),
  setOverlayHit: (hit) => ipcRenderer.send("launcher:overlay-hit", hit),
  dragOverlay: (payload) => ipcRenderer.send("launcher:drag-overlay", payload),
  onCursor: (callback) => subscribe("launcher:cursor", callback),
  onQuickReply: callback => {
    quickReplyListeners.add(callback)
    if (quickReplyPending) { quickReplyPending = false; callback() }
    return () => { quickReplyListeners.delete(callback) }
  },
  listAvatars: () => ipcRenderer.invoke("launcher:list-avatars"),
  importAvatar: () => ipcRenderer.invoke("launcher:import-avatar"),
  getState: () => ipcRenderer.invoke("launcher:get-state"),
  onState: (callback) => subscribe("launcher:state", callback),
  onLogs: (callback) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = event => callback(event.data)
    ipcRenderer.postMessage("launcher:logs", null, [port2])
    return () => port1.close()
  },
  onOpenSettings: (callback) => subscribe("launcher:open-settings", callback),
  startDaemon: () => ipcRenderer.invoke("launcher:start-daemon"),
  stopDaemon: () => ipcRenderer.invoke("launcher:stop-daemon"),
  restartDaemon: () => ipcRenderer.invoke("launcher:restart-daemon"),
  setAutoStart: (enabled) => ipcRenderer.invoke("launcher:set-auto-start", enabled),
  openHomeDir: () => ipcRenderer.invoke("launcher:open-home-dir"),
  readConfig: () => ipcRenderer.invoke("launcher:read-config"),
  writeConfig: (config) => ipcRenderer.invoke("launcher:write-config", config),
  getCatalog: () => ipcRenderer.invoke("launcher:get-catalog"),
  getExtensions: () => ipcRenderer.invoke("launcher:get-extensions"),
  readSecrets: () => ipcRenderer.invoke("launcher:read-secrets"),
  writeSecrets: (body) => ipcRenderer.invoke("launcher:write-secrets", body),
})
