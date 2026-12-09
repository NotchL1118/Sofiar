const { contextBridge, ipcRenderer } = require("electron")

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

contextBridge.exposeInMainWorld("sofiaLauncher", {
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
