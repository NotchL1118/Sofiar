import {
  AmbientLight, AnimationMixer, DirectionalLight, LoadingManager, MathUtils, PerspectiveCamera,
  Scene, Vector3, WebGLRenderer, type AnimationAction,
} from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm"
import { createVRMAnimationClip, VRMAnimationLoaderPlugin, VRMLookAtQuaternionProxy, type VRMAnimation } from "@pixiv/three-vrm-animation"
import { previewExpressions } from "./expressions"

export interface Player {
  readonly expressionNames: readonly string[]
  setExpression(name: string | null, strength: number, blush: boolean): void
  load(bytes: ArrayBuffer): Promise<{ duration: number, loop: boolean }>
  setTime(seconds: number): void
  getTime(): number
  setPlaying(value: boolean): void
  setLoop(value: boolean): void
  setSpeed(value: number): void
  setView(view: "front" | "side" | "back" | "face"): void
  dispose(): void
}

export async function createPlayer(host: HTMLElement, model: ArrayBuffer): Promise<Player> {
  const manager = new LoadingManager()
  manager.setURLModifier(url => {
    if (url.startsWith("blob:") || url.startsWith("data:")) return url
    throw new Error("请使用已内嵌贴图和骨骼数据的 VRM 文件")
  })
  const loader = new GLTFLoader(manager).register(parser => new VRMLoaderPlugin(parser))
  const gltf = await loader.parseAsync(model, "")
  const loaded = gltf.userData.vrm as VRM | undefined
  if (!loaded?.humanoid) {
    VRMUtils.deepDispose(gltf.scene)
    throw new Error("模型缺少 VRM 人形骨骼")
  }
  const vrm = loaded
  const expressions = previewExpressions(vrm.expressionManager)
  VRMUtils.rotateVRM0(vrm)
  // Skinned meshes keep the bounds of their first pose, so a raised cuff would be culled as off screen.
  vrm.scene.traverse(object => { object.frustumCulled = false })
  const head = vrm.humanoid.getRawBoneNode("head")?.getWorldPosition(new Vector3())
  if (!head || !(head.y > 0)) {
    VRMUtils.deepDispose(gltf.scene)
    throw new Error("无法确定模型的头部高度")
  }
  if (vrm.lookAt) {
    const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt)
    proxy.name = "VRMLookAtQuaternionProxy"
    vrm.scene.add(proxy)
  }

  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ alpha: true, antialias: true })
  } catch {
    VRMUtils.deepDispose(gltf.scene)
    throw new Error("浏览器无法启动 WebGL，请启用图形加速后重新打开")
  }
  renderer.setClearColor(0, 0)
  const canvas = renderer.domElement
  canvas.setAttribute("aria-label", "Sofia 三维动作预览")
  canvas.setAttribute("role", "img")
  canvas.style.cssText = "display:block;width:100%;height:100%"
  host.append(canvas)
  const scene = new Scene()
  const key = new DirectionalLight(0xfff1df, 1.95)
  const rim = new DirectionalLight(0xdae8fc, .65)
  key.position.set(-2.5, 4, 4)
  rim.position.set(2, 3, -2)
  scene.add(vrm.scene, new AmbientLight(0xfff5eb, 1.2), key, rim)
  const camera = new PerspectiveCamera(24, 1, .01, 100)
  const controls = new OrbitControls(camera, canvas)
  const height = head.y
  controls.minDistance = height * .2
  controls.maxDistance = height * 10
  controls.target.set(head.x, height * .60, 0)
  camera.position.copy(controls.target).z += 1
  let fitDistance = 1
  const bodyTarget = new Vector3()
  let bodyZoom = 1, faceView = false
  function draw() { renderer.render(scene, camera) }

  function resize() {
    const width = host.clientWidth, viewportHeight = host.clientHeight
    if (!width || !viewportHeight) return
    camera.aspect = width / viewportHeight
    camera.updateProjectionMatrix()
    const span = height * Math.max(1.35, .86 / camera.aspect)
    const fit = span / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)))
    camera.position.sub(controls.target).multiplyScalar(fit / fitDistance).add(controls.target)
    fitDistance = fit
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(width, viewportHeight, false)
    controls.update()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()
  controls.addEventListener("change", draw)

  const motions = new GLTFLoader(manager).register(parser => new VRMAnimationLoaderPlugin(parser))
  const mixer = new AnimationMixer(vrm.scene)
  let action: AnimationAction | undefined
  let duration = 0, time = 0, speed = 1
  let loop = false, playing = false, disposed = false
  let revision = 0, raf = 0, lastFrame = 0
  function resetClock() { lastFrame = performance.now() }
  document.addEventListener("visibilitychange", resetClock)

  function pause() {
    playing = false
    cancelAnimationFrame(raf)
  }

  function poseAt(seconds: number, delta: number) {
    if (!action) return
    time = MathUtils.clamp(seconds, 0, duration)
    // Evaluate the exact key, including the final one; the playback clock handles wrapping.
    action.time = time
    mixer.update(0)
    vrm.update(delta)
    expressions.applyOverride()
    if (delta === 0) vrm.springBoneManager?.reset()
    draw()
  }

  function tick(now: number) {
    if (!playing || disposed) return
    const delta = Math.max(0, (now - lastFrame) / 1000) * speed
    lastFrame = now
    const next = time === duration && loop ? delta % duration : Math.min(time + delta, duration)
    poseAt(next, Math.min(delta, .05))
    if (time === duration && !loop) pause()
    else raf = requestAnimationFrame(tick)
  }

  function clearAction() {
    if (!action) return
    action.stop()
    mixer.uncacheClip(action.getClip())
    action = undefined
  }

  return {
    expressionNames: expressions.names,
    setExpression(name, strength, blush) {
      expressions.set(name, strength, blush)
      draw()
    },
    async load(bytes) {
      const selection = ++revision
      pause()
      const animationFile = await motions.parseAsync(bytes, "")
      try {
        if (selection !== revision || disposed) throw new DOMException("已切换动作", "AbortError")
        const motion = animationFile.userData.vrmAnimations?.[0] as VRMAnimation | undefined
        if (!motion) throw new Error("文件缺少 VRMA 动作")
        const clip = createVRMAnimationClip(motion, vrm)
        if (!clip.tracks.length || clip.duration < 0 || !Number.isFinite(clip.duration)) throw new Error("动作缺少可播放的关键帧")
        clearAction()
        action = mixer.clipAction(clip)
        action.paused = true
        action.play()
        duration = clip.duration
        loop = animationFile.parser.json.animations?.[0]?.extras?.loop === true
        poseAt(0, 0)
        return { duration, loop }
      } finally {
        VRMUtils.deepDispose(animationFile.scene)
      }
    },
    getTime: () => time,
    setTime(seconds) {
      if (Number.isFinite(seconds)) poseAt(seconds, 0)
      resetClock()
    },
    setPlaying(value) {
      if (!value) return pause()
      if (!action || duration === 0 || disposed || playing) return
      if (time >= duration) poseAt(0, 0)
      playing = true
      resetClock()
      raf = requestAnimationFrame(tick)
    },
    setLoop(value) { loop = value },
    setSpeed(value) { if (Number.isFinite(value) && value > 0) speed = value },
    setView(view) {
      let distance = camera.position.distanceTo(controls.target)
      if (view === "face") {
        if (!faceView) {
          bodyTarget.copy(controls.target)
          bodyZoom = distance / fitDistance
        }
        faceView = true
        const left = vrm.humanoid.getRawBoneNode("leftEye"), right = vrm.humanoid.getRawBoneNode("rightEye")
        if (left && right) {
          left.getWorldPosition(controls.target).lerp(right.getWorldPosition(new Vector3()), .5)
        } else {
          vrm.humanoid.getRawBoneNode("head")!.getWorldPosition(controls.target)
          controls.target.y += height * .06
        }
        const span = height * Math.max(.37, .32 / camera.aspect)
        distance = span / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)))
      } else if (faceView) {
        faceView = false
        controls.target.copy(bodyTarget)
        distance = fitDistance * bodyZoom
      }
      camera.position.copy(controls.target)
      if (view === "side") camera.position.x += distance
      else camera.position.z += view === "back" ? -distance : distance
      controls.update()
    },
    dispose() {
      if (disposed) return
      disposed = true
      ++revision
      pause()
      document.removeEventListener("visibilitychange", resetClock)
      observer.disconnect()
      controls.removeEventListener("change", draw)
      controls.dispose()
      clearAction()
      mixer.uncacheRoot(vrm.scene)
      VRMUtils.deepDispose(vrm.scene)
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
