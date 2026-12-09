import type { SofiaLauncherAPI } from "./useLauncher"

declare global {
  interface Window {
    sofiaLauncher?: SofiaLauncherAPI
  }
}

export type { Launcher, LauncherState, SofiaLauncherAPI } from "./useLauncher"
