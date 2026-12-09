import { useId, type ComponentPropsWithRef, type RefObject } from "react"
import * as Popover from "@radix-ui/react-popover"
import { SegmentedControl } from "@sofia/panel/react"
import { Check, History, Palette, PanelsTopLeft, Settings, UserRound } from "lucide-react"
import avatarIcon from "../assets/icon.png"
import { stageLayouts, stageScenes, type useStageLayout } from "./preferences"

type StagePreferences = ReturnType<typeof useStageLayout>

function ToolButton({ tip, disabled, children, ...props }: ComponentPropsWithRef<"button"> & { tip: string }) {
  const id = useId()
  return <span className="tool-tip" tabIndex={disabled ? 0 : undefined} aria-describedby={disabled ? id : undefined}>
    <button type="button" {...props} disabled={disabled} aria-describedby={id}>{children}</button>
    <span className="tool-tip-text" role="tooltip" id={id}>{tip}</span>
  </span>
}

function StageAppearance({ layout }: { layout: StagePreferences }) {
  return <Popover.Root>
    <Popover.Trigger asChild>
      <ToolButton className="icon-button" tip="场景" aria-label="场景"><Palette /></ToolButton>
    </Popover.Trigger>
    <Popover.Portal><Popover.Content className="stage-popover" aria-label="舞台外观" align="end" sideOffset={8} collisionPadding={12}>
      <h2>舞台外观</h2>
      <div className="stage-option"><span>布局</span>
        <SegmentedControl label="布局" value={layout.stageLayout} onChange={layout.setStageLayout} options={stageLayouts} />
      </div>
      <div className="stage-option"><span>场景</span>
        <div className="scene-options" role="group" aria-label="场景">
          {stageScenes.map(scene => <button type="button" key={scene.value} aria-pressed={scene.value === layout.stageScene}
            onClick={() => layout.setStageScene(scene.value)}>
            {scene.label}{scene.value === layout.stageScene && <Check size={14} aria-hidden="true" />}
          </button>)}
        </div>
      </div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>
}

interface WindowBarProps {
  layout: StagePreferences
  statusText: string
  devHome?: string
  historyOpen: boolean
  historyButton: RefObject<HTMLButtonElement | null>
  toggleHistory: () => void
  openOverlay?: () => void
  settingsButton: RefObject<HTMLButtonElement | null>
  openSettings: () => void
}

export function WindowBar({ layout, statusText, devHome, historyOpen, historyButton, toggleHistory, openOverlay, settingsButton, openSettings }: WindowBarProps) {
  const { collapsed, narrow } = layout
  const stageTip = narrow ? "窗口太窄，舞台已自动隐藏" : collapsed ? "显示舞台" : "隐藏舞台"
  return <header className="window-bar">
    {collapsed && <div className="avatar-chip"><img src={avatarIcon} alt="" /><strong>Sofia</strong><span className="stage-status" role="status">{statusText}</span></div>}
    {devHome && <span className="dev-badge" title={`当前使用独立数据目录：${devHome}`}>DEV</span>}
    {!collapsed && layout.stageLayout === "theater" &&
      <button type="button" className="history-toggle" ref={historyButton} aria-controls="chat-pane" aria-expanded={historyOpen}
        onClick={toggleHistory}><History size={15} />对话记录</button>}
    <ToolButton className="stage-toggle" tip={stageTip} aria-pressed={!collapsed} aria-controls="stage"
      disabled={narrow} onClick={layout.toggle}><UserRound size={15} />舞台<i className="stage-knob" /></ToolButton>
    <div className="window-tools">
      <StageAppearance layout={layout} />
      {openOverlay && <ToolButton className="icon-button" tip="桌宠模式" aria-label="桌宠模式" onClick={openOverlay}><PanelsTopLeft /></ToolButton>}
      <ToolButton ref={settingsButton} className="icon-button settings-trigger" tip="设置 (⌘,)" aria-label="打开设置"
        onClick={() => openSettings()}><Settings /></ToolButton>
    </div>
  </header>
}
