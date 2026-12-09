import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react"
import { PanelLeft, PanelRight } from "lucide-react"
import { avatar } from "./avatar/placeholder"
import { clampStageWidth, MAX_STAGE_WIDTH, MIN_STAGE_WIDTH } from "./preferences"

interface StageProps {
  runState: "idle" | "thinking" | "speaking"
  expression?: string
  motion?: { name: string; key: number | string }
  resolvedTheme: "light" | "dark"
  stageSide: "left" | "right"
  stageWidth: number
  onSaveWidth: (width: number) => void
  onSwitchSide: () => void
  onReady: () => void
}

export function Stage({ runState, expression, motion, resolvedTheme, stageSide, stageWidth, onSaveWidth, onSwitchSide, onReady }: StageProps) {
  const container = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)
  const ready = useEffectEvent(onReady)
  useEffect(() => {
    let disposed = false
    void Promise.resolve(avatar.mount(container.current!)).then(() => {
      if (disposed) return
      setMounted(true)
      ready()
    })
    return () => {
      disposed = true
      avatar.unmount?.()
    }
  }, [])

  useEffect(() => {
    if (!mounted) return
    const host = container.current!
    let size = host.getBoundingClientRect()
    avatar.resize?.(size.width, size.height)
    const observer = new ResizeObserver(entries => {
      const next = entries[0]!.contentRect
      if (next.width === size.width && next.height === size.height) return
      size = next
      avatar.resize?.(size.width, size.height)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [mounted])

  useEffect(() => { if (mounted) avatar.setTheme?.(resolvedTheme) }, [mounted, resolvedTheme])
  useEffect(() => { if (mounted) avatar.setSpeaking(runState === "speaking") }, [mounted, runState])
  useEffect(() => {
    if (mounted && expression) avatar.setExpression(expression)
  }, [mounted, expression])
  useEffect(() => {
    if (mounted && motion) avatar.playMotion(motion.name)
  }, [mounted, motion])

  const SideIcon = stageSide === "left" ? PanelRight : PanelLeft
  const switchLabel = stageSide === "left" ? "将舞台移至右侧" : "将舞台移至左侧"
  const stage = useRef<HTMLElement>(null)
  const start = useRef({ x: 0, width: 0 })
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const width = dragWidth ?? stageWidth
  const direction = stageSide === "left" ? 1 : -1
  const widthAt = (x: number) => clampStageWidth(start.current.width + direction * (x - start.current.x))

  return (
    <aside id="stage" className="stage" aria-label="Sofia 的形象" ref={stage} style={{ "--stage-width": `${width}px` } as CSSProperties}>
      <div className="stage-top">
        <span className="stage-mark">Sofia</span>
        <button type="button" className="icon-button stage-switch" title={switchLabel} aria-label={switchLabel} onClick={onSwitchSide}>
          <SideIcon />
        </button>
      </div>
      <div id="avatar" role="status" ref={container} />
      <div className="stage-divider" role="separator" tabIndex={0} aria-label="舞台宽度" aria-controls="stage"
        aria-orientation="vertical" aria-valuemin={MIN_STAGE_WIDTH} aria-valuemax={MAX_STAGE_WIDTH} aria-valuenow={width}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return
          start.current = { x: event.clientX, width: stage.current!.getBoundingClientRect().width }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) setDragWidth(widthAt(event.clientX))
        }}
        onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId) && event.clientX !== start.current.x) onSaveWidth(widthAt(event.clientX))
        }}
        onLostPointerCapture={() => setDragWidth(null)}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          const step = event.key === "ArrowRight" ? 10 : -10
          onSaveWidth(stage.current!.getBoundingClientRect().width + step * direction)
        }} />
    </aside>
  )
}
