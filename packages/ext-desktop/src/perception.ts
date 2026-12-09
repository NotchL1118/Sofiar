import type { Signal } from "@sofia/core"
import type { AvatarPresence, TouchKind, TouchZone } from "./cue.ts"

interface Touch {
  zone: TouchZone
  kind: TouchKind
  count: number
  at: number
}

const modes = { stage: "舞台（Stage）", overlay: "角落驻留（Overlay）", hidden: "已隐藏（Hidden）" }
const zones = { head: "头顶", face: "脸颊", torso: "躯干", hands: "手" }
const kinds = { tap: "轻点", stroke: "抚摸" }

export class DesktopPerception {
  readonly presence: AvatarPresence = { mode: "stage", posture: "idle", emotion: "neutral", blush: false, dnd: false }
  private touchBuffer: Touch[] = []

  private prune(at: number): void {
    this.touchBuffer = this.touchBuffer.filter(t => at - t.at <= 300_000)
  }

  record(touch: Touch): number {
    this.prune(touch.at)
    this.touchBuffer.push(touch)
    return this.touchBuffer.reduce((count, t) => touch.at - t.at <= 15_000 ? count + t.count : count, 0)
  }

  describe(at: number, drain = false): string {
    this.prune(at)
    // 在描述时合并连续触碰，保留每一帧的时间，避免把较早的触碰算进唤醒窗口。
    const groups: Touch[] = []
    for (const touch of this.touchBuffer) {
      const last = groups.at(-1)
      if (last && last.zone === touch.zone && last.kind === touch.kind) last.count += touch.count
      else groups.push({ ...touch })
    }
    if (drain) this.touchBuffer.length = 0
    const touches = groups.map(t => `${kinds[t.kind]}${zones[t.zone]}×${t.count}`).join("、")
    const { mode, posture, emotion, blush, dnd } = this.presence
    return `${modes[mode]}${dnd ? "｜勿扰已开启" : ""}｜姿态：${posture}｜表情：${emotion}${blush ? "（脸红）" : ""}`
      + (touches ? `；近期触碰：${touches}` : "")
  }
}

export function appendState(content: Signal["content"], note: string): Signal["content"] {
  const lastText = content.findLast(block => block.type === "text")
  if (!lastText) return [...content, { type: "text", text: note }]
  return content.with(content.lastIndexOf(lastText), { ...lastText, text: `${lastText.text}\n${note}` })
}
