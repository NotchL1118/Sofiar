import { useEffect, useEffectEvent, useRef } from "react"
import { avatar } from "./avatar/placeholder"

interface StageProps {
  connected: boolean
  runState: "idle" | "thinking" | "speaking"
  expression?: string
  motion?: { name: string; key: number | string }
  onReady: () => void
}

const subtitles = {
  idle: "安静陪伴中",
  thinking: "正在思考…",
  speaking: "正在回应你…",
}

export function Stage({ connected, runState, expression, motion, onReady }: StageProps) {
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
    <aside className="stage" aria-label="Sofia 的形象">
      <div className="stage-chrome">
        <span id="status" className={connected ? "on" : ""}><i />{connected ? "在线" : "未连接"}</span>
      </div>
      <div className="stage-body">
        <div id="avatar" ref={container} />
        <div className="stage-signature">
          <div className="stage-name">Sofia</div>
          <p><span aria-hidden="true" />{connected ? subtitles[runState] : "未连接"}</p>
        </div>
      </div>
    </aside>
  )
}
