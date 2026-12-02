import { useEffect, useEffectEvent, useRef } from "react"
import { avatar } from "./avatar/placeholder"

interface StageProps {
  runState: "idle" | "thinking" | "speaking"
  expression?: string
  motion?: { name: string; key: number | string }
  onReady: () => void
}

export function Stage({ runState, expression, motion, onReady }: StageProps) {
  const container = useRef<HTMLDivElement>(null)
  const ready = useEffectEvent(onReady)
  useEffect(() => {
    if (!container.current) return
    let mounted = true
    void Promise.resolve(avatar.mount(container.current)).then(() => {
      if (mounted) ready()
    })
    return () => {
      mounted = false
      avatar.unmount?.()
    }
  }, [])

  useEffect(() => avatar.setSpeaking(runState === "speaking"), [runState])
  useEffect(() => {
    if (expression) avatar.setExpression(expression)
  }, [expression])
  useEffect(() => {
    if (motion) avatar.playMotion(motion.name)
  }, [motion])

  return (
    <aside id="stage" className="stage" aria-label="Sofia 的形象">
      <div className="stage-top"><span className="stage-mark">Sofia</span></div>
      <div id="avatar" role="status" ref={container} />
    </aside>
  )
}
