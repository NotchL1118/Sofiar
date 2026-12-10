import type { AvatarCue } from "./cue.ts"

export interface DesktopPacing {
  enabled?: boolean
  baseMs?: number
  perCharMs?: number
  maxMs?: number
}

export const defaultPacing = { enabled: true, baseMs: 100, perCharMs: 12, maxMs: 500 }

export interface SentBubble {
  text: string
  at: number
}

interface Batch {
  items: { text: string; cue?: AvatarCue }[]
  next: number
  send: (message: SentBubble) => void
  sent: SentBubble[]
  finish: (sent: SentBubble[]) => void
}

/** 回复和工具留言共用一个 FIFO，定时器只负责下一条，工具只记录实际发出的部分。 */
export function createBubbleQueue(
  pacing: DesktopPacing | undefined,
  online: () => boolean,
  updateStatus: () => void,
  sendCue: (cue: AvatarCue) => void,
) {
  const { enabled, baseMs, perCharMs, maxMs } = { ...defaultPacing, ...pacing }
  const batches: Batch[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  function drain(pause: boolean, paced = enabled && online()): void {
    while (batches.length) {
      const batch = batches[0]!
      const { text, cue } = batch.items[batch.next]!
      if (text && pause && paced) {
        const delay = Math.min(maxMs, Math.max(baseMs, baseMs + text.length * perCharMs))
        if (delay > 0) {
          timer = setTimeout(() => {
            timer = undefined
            drain(false)
          }, delay * (0.85 + Math.random() * 0.3))
          break
        }
      }
      if (cue) sendCue(cue)
      if (text) {
        const message = { text, at: Date.now() }
        batch.send(message)
        batch.sent.push(message)
        pause = true
      }
      batch.next++
      if (batch.next === batch.items.length) {
        batches.shift()
        batch.finish(batch.sent)
      }
    }
    updateStatus()
  }

  return {
    get pending() { return batches.length > 0 },
    enqueue(items: Batch["items"], send: Batch["send"], continuation = false): Promise<SentBubble[]> {
      if (!items.length) return Promise.resolve([])
      return new Promise((finish) => {
        batches.push({ items, next: 0, send, sent: [], finish })
        if (batches.length === 1) drain(continuation)
      })
    },
    flush() {
      clearTimeout(timer)
      timer = undefined
      drain(false, false)
    },
    clear() {
      clearTimeout(timer)
      timer = undefined
      for (const batch of batches.splice(0)) batch.finish(batch.sent)
      updateStatus()
    },
  }
}
