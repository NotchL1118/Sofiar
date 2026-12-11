import { bundledLibrary, libraryFromFiles, type MotionLibrary } from "./library"
import { createPlayer } from "./player"

// These captions also define the reading order of the built-in collection.
// New files use their own name and appear after the captioned motions.
const captions = new Map(Object.entries({
  idle: "自然站立", think: "思考", drowsy: "打瞌睡", peek: "探头",
  wave: "挥手", sigh: "叹气", flinch: "受惊", nod: "点头",
  shake_head: "摇头", tilt_head: "歪头", headpat_enjoy: "被摸头", shy_fidget: "害羞合手", cheer: "欢呼",
}))
const order = new Map([...captions.keys()].map((name, index) => [name, index]))
const fps = 30
const expressionGroups = [
  ["情绪", { neutral: "平静", happy: "开心", angry: "生气", sad: "难过", relaxed: "放松", surprised: "惊讶",
    shy: "害羞", sleepy: "困倦", smug: "得意" }],
  ["眼部", { blink: "闭眼", blinkLeft: "闭左眼", blinkRight: "闭右眼", smugWink: "得意 wink",
    lookUp: "向上看", lookDown: "向下看", lookLeft: "向左看", lookRight: "向右看" }],
  ["口型", { aa: "啊（A）", ih: "咿（I）", ou: "呜（U）", ee: "诶（E）", oh: "哦（O）" }],
] as const

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

const modelHost = element("model")
const status = element("status")
const list = element("motions")
const title = element("motion-title")
const filename = element("filename")
const frame = element("frame")
const time = element("time")
const seek = element<HTMLInputElement>("seek")
const play = element<HTMLButtonElement>("play")
const previousFrame = element<HTMLButtonElement>("prev-frame")
const nextFrame = element<HTMLButtonElement>("next-frame")
const loop = element<HTMLButtonElement>("loop")
const speed = element<HTMLSelectElement>("speed")
const previous = element<HTMLButtonElement>("previous")
const next = element<HTMLButtonElement>("next")
const folder = element<HTMLInputElement>("folder")
const expression = element("expression")
const strength = element<HTMLInputElement>("expression-strength")
const percent = element<HTMLOutputElement>("expression-percent")
const blush = element<HTMLInputElement>("blush")

let player: Awaited<ReturnType<typeof createPlayer>> | undefined
let motions: MotionLibrary["motions"] = []
let index = 0
let duration = 0
let playing = false
let looping = false
let libraryRevision = 0
let motionRevision = 0
let animationFrame = 0

function message(value: string, error = false) {
  status.textContent = value
  status.dataset.error = String(error)
}

function showTime(seconds: number, loaded = true) {
  const current = Math.max(0, Math.min(seconds, duration))
  const lastFrame = Math.ceil(duration * fps - 0.0001)
  const currentFrame = Math.min(lastFrame, Math.round(current * fps))
  seek.value = String(current)
  seek.style.setProperty("--progress", (duration ? current / duration * 100 : 0) + "%")
  const counter = loaded ? `第 ${currentFrame + 1} / ${lastFrame + 1} 帧` : ""
  if (counter !== frame.textContent) frame.textContent = counter
  time.textContent = `${current.toFixed(2)} / ${duration.toFixed(2)} s`
  seek.setAttribute("aria-valuetext", `${current.toFixed(2)} 秒，${counter}`)
}

function updateClock() {
  animationFrame = 0
  if (!player || !playing) return
  const seconds = player.getTime()
  showTime(seconds)
  if (!looping && seconds >= duration - 0.00001) setPlaying(false)
  else animationFrame = requestAnimationFrame(updateClock)
}

function setPlaying(value: boolean) {
  playing = value
  player?.setPlaying(value)
  play.dataset.playing = String(value)
  play.querySelector("span")!.textContent = value ? "暂停" : "播放"
  if (value && !animationFrame) animationFrame = requestAnimationFrame(updateClock)
  if (!value) {
    cancelAnimationFrame(animationFrame)
    animationFrame = 0
  }
}

function setLoop(value: boolean) {
  looping = value
  loop.setAttribute("aria-pressed", String(value))
  player?.setLoop(value)
}

function enablePlayback(value: boolean) {
  for (const control of [play, seek, previousFrame, nextFrame, loop, speed]) control.disabled = !value
}

function selectedExpression() {
  return expression.querySelector<HTMLInputElement>("input:checked")?.value || null
}

function applyExpression() {
  const selected = selectedExpression()
  element("strength-control").hidden = !selected
  percent.value = strength.value + "%"
  strength.setAttribute("aria-valuetext", percent.value)
  player?.setExpression(selected, Number(strength.value) / 100, blush.checked)
}

function showExpressions(names: readonly string[]) {
  const previous = selectedExpression()
  const available = new Set(names)
  const supportsBlush = available.delete("blush")
  element("blush-control").hidden = !supportsBlush
  if (!supportsBlush) blush.checked = false
  const selected = previous && available.has(previous) ? previous : ""
  if (!selected) strength.value = "100"
  expression.hidden = available.size === 0
  element("expression-row").hidden = expression.hidden && !supportsBlush

  function choice(name: string, caption: string) {
    const label = document.createElement("label")
    label.className = "expression-chip"
    const radio = document.createElement("input")
    radio.type = "radio"
    radio.name = "expression"
    radio.value = name
    radio.checked = name === selected
    const text = document.createElement("span")
    text.textContent = caption
    label.append(radio, text)
    return label
  }

  function addGroup(title: string, entries: [string, string][]) {
    if (!entries.length) return
    const group = document.createElement("div")
    group.className = "expression-group"
    group.setAttribute("role", "group")
    group.setAttribute("aria-label", title)
    const heading = document.createElement("h3")
    heading.className = "expression-group-name"
    heading.textContent = title
    const buttons = document.createElement("div")
    buttons.className = "expression-buttons"
    for (const [name, caption] of entries) buttons.append(choice(name, caption))
    group.append(heading, buttons)
    expression.append(group)
  }

  expression.replaceChildren(choice("", "跟随动作"))
  for (const [title, captions] of expressionGroups) {
    addGroup(title, Object.entries(captions).filter(([name]) => available.delete(name)))
  }
  addGroup("自定义", Array.from(available, name => [name, name]))
  applyExpression()
}

function renderList() {
  list.replaceChildren()
  for (const [i, motion] of motions.entries()) {
    const button = document.createElement("button")
    button.className = "motion-item"
    button.title = motion.name + ".vrma"
    const name = document.createElement("strong")
    name.textContent = captions.get(motion.name) ?? motion.name
    button.append(name)
    if (captions.has(motion.name)) {
      const key = document.createElement("small")
      key.textContent = motion.name
      button.append(key)
    }
    button.addEventListener("click", () => {
      void selectMotion(i)
      if (window.matchMedia("(max-width: 650px)").matches) title.scrollIntoView({ block: "start" })
    })
    list.append(button)
  }
  element("count").textContent = motions.length + " 项"
  previous.disabled = next.disabled = motions.length < 2
}

async function selectMotion(target: number) {
  if (!player || !motions.length) return
  const revision = ++motionRevision
  const selectedPlayer = player
  index = (target + motions.length) % motions.length
  const motion = motions[index]!
  title.textContent = captions.get(motion.name) ?? motion.name
  filename.textContent = motion.name + ".vrma"
  for (const [i, button] of [...list.children].entries()) {
    if (i === index) button.setAttribute("aria-current", "true")
    else button.removeAttribute("aria-current")
  }
  // Scroll inside the desktop list without moving the stage off screen on mobile.
  const row = list.children[index] as HTMLElement
  if (list.scrollHeight > list.clientHeight) {
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (offset < 0) list.scrollTop += offset
    else if (offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset + row.offsetHeight - list.clientHeight
  }
  setPlaying(false)
  duration = 0
  seek.max = "0"
  showTime(0, false)
  enablePlayback(false)
  message("正在加载动作…")
  try {
    const bytes = await motion.read()
    if (revision !== motionRevision) return
    const clip = await selectedPlayer.load(bytes)
    if (revision !== motionRevision) return
    duration = clip.duration
    seek.max = String(duration)
    setLoop(clip.loop)
    selectedPlayer.setSpeed(Number(speed.value))
    selectedPlayer.setTime(0)
    showTime(0)
    enablePlayback(duration > 0)
    message("")
    setPlaying(duration > 0)
  } catch (error) {
    if (revision === motionRevision) message(`无法播放 ${motion.name}.vrma。${error instanceof Error ? error.message : ""}`, true)
  }
}

async function openLibrary(library: MotionLibrary, source: string) {
  const revision = ++libraryRevision
  const surface = document.createElement("div")
  surface.className = "model-surface"
  surface.style.visibility = "hidden"
  modelHost.append(surface)
  message("正在加载模型…")
  try {
    const model = await library.model()
    if (revision !== libraryRevision) { surface.remove(); return }
    const newPlayer = await createPlayer(surface, model)
    if (revision !== libraryRevision) { newPlayer.dispose(); surface.remove(); return }
    ++motionRevision
    setPlaying(false)
    player?.dispose()
    player = newPlayer
    showExpressions(newPlayer.expressionNames)
    modelHost.replaceChildren(surface)
    surface.style.visibility = ""
    motions = [...library.motions].sort((a, b) => (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity)
      || a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
    element("source").textContent = source
    renderList()
    if (motions.length) await selectMotion(0)
    else {
      title.textContent = "动作预览"
      filename.textContent = ""
      duration = 0
      showTime(0, false)
      enablePlayback(false)
      message("这个目录没有 .vrma 动作文件。")
    }
  } catch (error) {
    surface.remove()
    if (revision === libraryRevision) message(`无法打开模型。${error instanceof Error ? error.message : ""}`, true)
  }
}

function togglePlayback() {
  if (!player || play.disabled) return
  if (!playing && player.getTime() >= duration - 0.00001) player.setTime(0)
  setPlaying(!playing)
}

function scrub(seconds: number) {
  if (!player || seek.disabled) return
  setPlaying(false)
  player.setTime(Math.max(0, Math.min(seconds, duration)))
  showTime(player.getTime())
}

function stepFrame(direction: number) {
  if (player) scrub((Math.round(player.getTime() * fps) + direction) / fps)
}

play.addEventListener("click", togglePlayback)
seek.addEventListener("input", () => scrub(Number(seek.value)))
previousFrame.addEventListener("click", () => stepFrame(-1))
nextFrame.addEventListener("click", () => stepFrame(1))
loop.addEventListener("click", () => setLoop(!looping))
speed.addEventListener("change", () => player?.setSpeed(Number(speed.value)))
expression.addEventListener("change", applyExpression)
strength.addEventListener("input", applyExpression)
blush.addEventListener("change", applyExpression)
previous.addEventListener("click", () => { void selectMotion(index - 1) })
next.addEventListener("click", () => { void selectMotion(index + 1) })
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  button.addEventListener("click", () => player?.setView(button.dataset.view as "front" | "side" | "back" | "face"))
}
element("open-folder").addEventListener("click", () => folder.click())
folder.addEventListener("change", () => {
  const files = Array.from(folder.files ?? [])
  folder.value = ""
  if (!files.length) return
  try {
    const library = libraryFromFiles(files)
    const root = files[0]!.webkitRelativePath.split("/")[0]
    void openLibrary(library, root || "本地资源目录")
  } catch (error) {
    message(error instanceof Error ? error.message : "无法读取动作目录。", true)
  }
})
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable=true]")) return
  if (event.code === "Space") {
    if (event.target instanceof HTMLButtonElement) return
    togglePlayback()
  } else if (event.key === "ArrowLeft") void selectMotion(index - 1)
  else if (event.key === "ArrowRight") void selectMotion(index + 1)
  else if (event.code === "Comma") stepFrame(-1)
  else if (event.code === "Period") stepFrame(1)
  else return
  event.preventDefault()
})
void openLibrary(bundledLibrary, "内置资源")
