import { useEffect, useState } from "react"
import type { ExtensionInfo, SofiaConfig } from "../../../packages/core/src/types"
import type { getCatalog } from "../../../packages/ext-desktop/src/catalog"
import type { listSecrets } from "../../../packages/ext-desktop/src/home-files"

export interface LauncherState {
  home: string
  isDefaultHome: boolean
  desktopUrl: string
  httpUrl: string
  hasModel: boolean
  autoStart: boolean
  configError: string | null
  mode: "managed" | "attached"
  status: "stopped" | "starting" | "running" | "stopping" | "error"
  pid: number | null
  error: string | null
  logs: string[]
}

export interface SofiaLauncherAPI {
  getState(): Promise<LauncherState>
  onState(callback: (state: LauncherState) => void): () => void
  onLogs(callback: (lines: string[]) => void): () => void
  onOpenSettings(callback: () => void): () => void
  startDaemon(): Promise<void>
  stopDaemon(): Promise<void>
  restartDaemon(): Promise<void>
  setAutoStart(enabled: boolean): Promise<void>
  openHomeDir(): Promise<void>
  readConfig(): Promise<SofiaConfig>
  writeConfig(config: SofiaConfig): Promise<{ ok: true }>
  getCatalog(): ReturnType<typeof getCatalog>
  getExtensions(): Promise<ExtensionInfo[]>
  readSecrets(): ReturnType<typeof listSecrets>
  writeSecrets(body: {
    providers?: Record<string, string>
    set?: Record<string, string>
    remove?: string[]
    renameProvider?: { from: string; to: string }
  }): Promise<{ ok: true }>
}

export type Launcher = LauncherState & SofiaLauncherAPI

export function useLauncher(): Launcher | null {
  const [launcher, setLauncher] = useState<Launcher | null>(null)

  useEffect(() => {
    const api = window.sofiaLauncher
    if (!api) return
    const update = (state: LauncherState) => {
      setLauncher({ ...state, ...api })
    }
    let awaitingSnapshot = true
    const unsubscribe = api.onState(state => {
      awaitingSnapshot = false
      update(state)
    })
    void api.getState().then(state => {
      if (awaitingSnapshot) update(state)
    })
    return () => {
      awaitingSnapshot = false
      unsubscribe()
    }
  }, [])

  return launcher
}
