import { useCallback, useEffect, useState } from "react"
import { cueToPresencePatch } from "./avatar/runtime"
import { defaultUrl } from "./preferences"
import type { AvatarCapabilities } from "./protocol"
import { useDesktop } from "./useDesktop"
import { useLauncher, usePresence, type AvatarPatch } from "./useLauncher"

type LoadedAvatar = { url: string, capabilities: AvatarCapabilities }

export function sessionCapabilities({ active, running, modelUrl, loaded }: {
  active: boolean
  running: boolean
  modelUrl: string | undefined
  loaded: LoadedAvatar | null
}) {
  return active && running && loaded && loaded.url === modelUrl ? loaded.capabilities : null
}

/** A renderer owns the chat connection for as long as it owns the visible Avatar. */
export function useAvatarSession(viewMode: "stage" | "overlay") {
  const launcher = useLauncher()
  const snapshot = usePresence()
  const [browserState, setBrowserState] = useState<AvatarPatch>({})
  const presence = snapshot && (window.sofiaLauncher ? snapshot : { ...snapshot, ...browserState })
  const active = presence?.mode === viewMode
  const modelUrl = presence?.modelUrl
  const [loaded, setLoaded] = useState<LoadedAvatar | null>(null)
  const onReady = useCallback((capabilities: AvatarCapabilities) => {
    if (modelUrl) setLoaded({ url: modelUrl, capabilities })
  }, [modelUrl])
  useEffect(() => {
    setLoaded(current => active && current?.url === modelUrl ? current : null)
  }, [active, modelUrl])

  const url = launcher?.desktopUrl ?? defaultUrl
  const running = !window.sofiaLauncher || launcher?.status === "running" || launcher?.status === "starting"
  const capabilities = sessionCapabilities({ active, running, modelUrl, loaded })

  function updatePresence(patch: AvatarPatch | null) {
    if (!patch) return
    if (launcher) void launcher.updateAvatarState(patch).catch(err => desktop.reportError(err.message))
    else setBrowserState(previous => ({ ...previous, ...patch }))
  }
  const desktop = useDesktop(url, capabilities, presence, cue => updatePresence(cueToPresencePatch(cue, capabilities)))
  return { launcher, presence, active, desktop, url, onReady, onPoseIdle: () => updatePresence({ emotion: "neutral", blush: false, posture: "idle" }) }
}
