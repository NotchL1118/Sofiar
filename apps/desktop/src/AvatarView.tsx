import { useEffect, useEffectEvent, useRef, type RefObject } from "react"
import { createVrmAvatar, type AvatarViewState, type VrmAvatar } from "./avatar/vrm-avatar"
import type { AvatarCapabilities, AvatarCue, AvatarTouch } from "./protocol"

export type AvatarHandle = Pick<VrmAvatar, "hitTest" | "pointAt" | "applyDragVelocity">

export interface AvatarViewProps {
  mode: "stage" | "overlay"
  modelUrl: string
  view: AvatarViewState
  initialCue: Pick<AvatarCue, "emotion" | "blush" | "posture">
  lastCue: { cue: AvatarCue, key: number } | null
  onReady: (capabilities: AvatarCapabilities) => void
  onTouch: (touch: AvatarTouch) => void
  onPoseIdle: () => void
  handleRef?: RefObject<AvatarHandle | null>
}

export function AvatarView({ mode, modelUrl, view, initialCue, lastCue, onReady, onTouch, onPoseIdle, handleRef }: AvatarViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const avatar = useRef<VrmAvatar | null>(null)
  const touched = useEffectEvent(onTouch)
  const poseIdle = useEffectEvent(onPoseIdle)
  const mount = useEffectEvent(() => createVrmAvatar(host.current!, {
    modelUrl, mode, view, initialCue, onReady, onTouch: touched, onPoseIdle: poseIdle,
    motionsBaseUrl: window.sofiaLauncher ? "sofia-asset://builtin/motions/" : "./assets/avatar/motions/",
  }))
  const syncView = useEffectEvent(() => avatar.current!.setView(view))

  useEffect(() => {
    const vrm = mount()
    avatar.current = vrm
    if (handleRef) handleRef.current = vrm
    return () => {
      avatar.current = null
      if (handleRef) handleRef.current = null
      vrm.dispose()
    }
  }, [modelUrl, mode, handleRef])
  useEffect(() => { syncView() }, [view.visible, view.runState, view.speaking, view.theme, view.stageSide, view.framing, view.snappedEdge, view.followPointer])
  useEffect(() => {
    if (lastCue) avatar.current!.applyCue(lastCue.cue)
  }, [lastCue])
  return <div id="avatar" ref={host} role="group" aria-label="Sofia 的形象" />
}
