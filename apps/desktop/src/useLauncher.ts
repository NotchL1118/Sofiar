import { useEffect, useState } from "react"
import type { ExtensionInfo, SofiaConfig } from "../../../packages/core/src/types"
import type { getCatalog } from "../../../packages/ext-desktop/src/catalog"
import type { listSecrets } from "../../../packages/ext-desktop/src/home-files"
import type { AvatarPresence, PresenceMode } from "./protocol"

export interface AvatarChoice {
  id: string
  label: string
  modelUrl: string
}

export interface GlanceApp {
  bundleId: string
  app: string
}

export interface GlanceSettings {
  enabled: boolean
  intervalMinutes: number
  blockedApps: GlanceApp[]
}

export interface GlancePreview {
  at: number
  source: "auto" | "owner" | "tool"
  blocked?: false
  app: string
  title: string
  image: string
}

export type GlanceEvent = GlancePreview | { at: number; source: "owner"; blocked: true; app: string }

export interface GlanceState {
  settings: GlanceSettings
  permission: "granted" | "denied" | "not-determined" | "restricted" | "unknown"
  helper: boolean
  connected: boolean
  lastGlance?: GlancePreview
}

export interface DesktopPresence extends AvatarPresence {
  avatarId: string
  modelUrl: string
  overlayScale: "sm" | "md" | "lg"
  closeToOverlay: boolean
  launchMode: "stage" | "overlay" | "last"
  shortcut: string
  followPointer: boolean
  snappedEdge: "left" | "right" | "bottom" | null
}

export type AvatarPatch = Partial<Pick<DesktopPresence,
  "emotion" | "blush" | "posture" | "dnd" | "avatarId" | "overlayScale" | "closeToOverlay" | "launchMode" | "shortcut" | "followPointer">>

export interface OverlayDrag {
  phase: "start" | "move" | "end"
  screenX: number
  screenY: number
}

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
  getPresence(): Promise<DesktopPresence>
  onPresence(callback: (presence: DesktopPresence) => void): () => void
  getGlance(): Promise<GlanceState>
  setGlanceSettings(patch: Partial<GlanceSettings>): Promise<GlanceState>
  onGlanceState(callback: (state: GlanceState) => void): () => void
  onGlance(callback: (event: GlanceEvent) => void): () => void
  listRunningApps(): Promise<GlanceApp[]>
  openScreenPermission(): Promise<void>
  previewGlance(): Promise<GlanceEvent>
  glanceNow(): Promise<GlanceEvent>
  setPresenceMode(mode: PresenceMode): Promise<void>
  updateAvatarState(patch: AvatarPatch): Promise<void>
  resetOverlayPosition(): Promise<void>
  setOverlayHit(hit: boolean): void
  dragOverlay(drag: OverlayDrag): void
  /** The pointer anywhere on the screen, relative to the Overlay window. */
  onCursor(callback: (point: { x: number; y: number }) => void): () => void
  onQuickReply(callback: () => void): () => void
  listAvatars(): Promise<AvatarChoice[]>
  importAvatar(): Promise<{ avatars: AvatarChoice[]; id: string } | null>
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

const browserPresence: DesktopPresence = {
  mode: "stage", emotion: "neutral", posture: "idle", blush: false, dnd: false,
  avatarId: "builtin", modelUrl: "./assets/avatar/model.vrm", overlayScale: "md",
  closeToOverlay: true, launchMode: "stage", shortcut: "", followPointer: true, snappedEdge: null,
}

export function usePresence(): DesktopPresence | null {
  const [presence, setPresence] = useState<DesktopPresence | null>(() => window.sofiaLauncher ? null : browserPresence)
  useEffect(() => {
    const api = window.sofiaLauncher
    if (!api) return
    let awaitingSnapshot = true
    const unsubscribe = api.onPresence(next => {
      awaitingSnapshot = false
      setPresence(next)
    })
    void api.getPresence().then(next => {
      if (awaitingSnapshot) setPresence(next)
    })
    return () => { awaitingSnapshot = false; unsubscribe() }
  }, [])
  return presence
}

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
