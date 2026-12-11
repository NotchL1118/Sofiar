import { WebGLRenderer } from "three"
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js"
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm"
import { VRMAnimationLoaderPlugin, type VRMAnimation } from "@pixiv/three-vrm-animation"
import type { AvatarCapabilities, AvatarCue, AvatarTouch, TouchZone } from "../protocol"
import { GESTURES, POSTURES, SELECTABLE_POSTURES } from "./motion"
import { EMOTIONS } from "./pose"
import { createAvatarRuntime, type AvatarViewState } from "./runtime"
import { watchTouch } from "./touch"

export type { AvatarViewState } from "./runtime"

interface AvatarOptions {
  mode: "stage" | "overlay"
  view: AvatarViewState
  initialCue?: AvatarCue
  modelUrl: string
  motionsBaseUrl?: string
  onTouch(touch: AvatarTouch): void
  onPoseIdle(): void
  onReady(capabilities: AvatarCapabilities): void
}
export interface VrmAvatar {
  applyCue(cue: AvatarCue): void
  setView(view: AvatarViewState): void
  hitTest(clientX: number, clientY: number): TouchZone | null
  /** Lets her look at a point in client coordinates, which may lie outside the window. */
  pointAt(clientX: number, clientY: number): void
  applyDragVelocity(vx: number, vy: number): void
  dispose(): void
}

async function loadMotions(base: string, signal: AbortSignal) {
  const loader = new GLTFLoader().register(parser => new VRMAnimationLoaderPlugin(parser))
  return Promise.all([...new Set([...POSTURES, ...GESTURES])].map(async name => {
    const gltf = await loadFile(loader, base + name + ".vrma", signal)
    const animation = gltf.userData.vrmAnimations?.[0] as VRMAnimation | undefined
    if (!animation) throw new Error("VRMA 文件缺少动作")
    return [name, animation] as const
  }))
}

async function loadFile(loader: GLTFLoader, path: string, signal: AbortSignal) {
  const url = new URL(path, document.baseURI)
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return loader.parseAsync(await response.arrayBuffer(), new URL(".", url).href)
}

export function createVrmAvatar(host: HTMLElement, options: AvatarOptions): VrmAvatar {
  const runtime = createAvatarRuntime(options)
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  let visible = options.view.visible
  let renderer: WebGLRenderer | undefined
  let observer: ResizeObserver | undefined
  let width = 0
  let height = 0
  let frame = 0
  let lastFrame = 0
  let nextFrame = 0

  function canDraw() {
    return runtime.mounted && !signal.aborted && !document.hidden && visible && width > 0 && height > 0
  }
  function tick(now: number) {
    frame = 0
    if (!canDraw()) return
    frame = requestAnimationFrame(tick)
    if (lastFrame && now + .75 < nextFrame) return
    const interval = 1000 / (runtime.wantsHighFrameRate ? 60 : 24)
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .05) : 1 / 60
    nextFrame = Math.max(nextFrame + interval, now + 1)
    lastFrame = now
    runtime.step(dt)
    renderer!.render(runtime.scene, runtime.camera)
  }
  function schedule() {
    if (canDraw()) {
      if (!frame) frame = requestAnimationFrame(tick)
    } else {
      if (frame) cancelAnimationFrame(frame)
      frame = lastFrame = nextFrame = 0
    }
  }
  function resize() {
    const rect = host.getBoundingClientRect()
    width = Math.round(rect.width)
    height = Math.round(rect.height)
    if (renderer && width && height) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(width, height, false)
      runtime.setAspect(width / height)
    }
    schedule()
  }
  document.addEventListener("visibilitychange", schedule, { signal })

  function toNdc(x: number, y: number) {
    if (!canDraw()) return
    const rect = host.getBoundingClientRect()
    if (rect.width && rect.height) return [(x - rect.left) * 2 / rect.width - 1, 1 - (y - rect.top) * 2 / rect.height] as const
  }
  function hitTest(x: number, y: number) {
    const ndc = toNdc(x, y)
    return ndc ? runtime.hitTest(...ndc) : null
  }
  const stopTouch = watchTouch(host, hitTest, runtime.reactToTouch, options.onTouch)
  function pointAt(x: number, y: number) {
    const ndc = toNdc(x, y)
    if (ndc) runtime.setPointer(...ndc)
  }
  // The Overlay gets the pointer from the main process, which sees the whole screen.
  if (options.mode === "stage") {
    document.addEventListener("pointermove", e => pointAt(e.clientX, e.clientY), { signal })
    document.addEventListener("mouseleave", runtime.clearPointer, { signal })
  }

  function releaseRenderer() {
    if (!renderer) return
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
    renderer = undefined
  }
  function fallback(message: string, capabilities: AvatarCapabilities) {
    releaseRenderer()
    const element = document.createElement("div")
    element.className = "avatar-fallback"
    element.textContent = message
    host.replaceChildren(element)
    options.onReady(capabilities)
  }
  async function start() {
    if (signal.aborted) return
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true })
    } catch {
      fallback("当前设备无法显示 3D 形象", { emotions: [...EMOTIONS], postures: [...SELECTABLE_POSTURES], gestures: [...GESTURES] })
      return
    }
    observer = new ResizeObserver(resize)
    observer.observe(host)
    renderer.setClearColor(0, 0)
    renderer.domElement.setAttribute("role", "img")
    renderer.domElement.setAttribute("aria-label", "Sofia 的 3D 形象")
    host.replaceChildren(renderer.domElement)
    resize()
    const loader = new GLTFLoader().register(parser => new VRMLoaderPlugin(parser))
    let loaded: GLTF | undefined
    let capabilities: AvatarCapabilities
    try {
      const [gltf, motions] = await Promise.allSettled([
        loadFile(loader, options.modelUrl, signal),
        loadMotions(options.motionsBaseUrl ?? "./assets/avatar/motions/", signal),
      ])
      if (gltf.status === "rejected") throw gltf.reason
      loaded = gltf.value
      if (signal.aborted) return
      if (motions.status === "rejected") throw motions.reason
      const vrm = loaded.userData.vrm as VRM | undefined
      if (!vrm?.humanoid) throw new Error("缺少 VRM 人形骨骼")
      capabilities = runtime.mount(vrm, motions.value)
      loaded = undefined
    } catch {
      if (!signal.aborted) fallback("无法加载形象或动作，请在外观设置中检查所选 VRM 文件。", { emotions: [], postures: [], gestures: [] })
      return
    } finally {
      if (loaded) VRMUtils.deepDispose(loaded.scene)
    }
    schedule()
    options.onReady(capabilities)
  }
  queueMicrotask(() => { void start() })

  return {
    applyCue: runtime.applyCue,
    setView(view) {
      visible = view.visible
      runtime.setView(view)
      schedule()
    },
    hitTest,
    pointAt,
    applyDragVelocity: runtime.applyDragVelocity,
    dispose() {
      if (signal.aborted) return
      lifecycle.abort()
      schedule()
      observer?.disconnect()
      stopTouch()
      runtime.dispose()
      releaseRenderer()
      host.replaceChildren()
    },
  }
}
