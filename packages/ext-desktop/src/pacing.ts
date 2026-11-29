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
  texts: string[]
  send: (message: SentBubble) => void
  sent: SentBubble[]
  finish: (sent: SentBubble[]) => void
}

/** 回复和工具留言共用一个 FIFO，定时器只负责下一条，工具只记录实际发出的部分。 */
export function createBubbleQueue(
  pacing: DesktopPacing | undefined,
  online: () => boolean,
  updateStatus: () => void,
) {
  const { enabled, baseMs, perCharMs, maxMs } = { ...defaultPacing, ...pacing }
  const batches: Batch[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  function drain(pause: boolean): void {
    while (batches.length) {
      const batch = batches[0]!
      const text = batch.texts[batch.sent.length]!
      if (pause && enabled && online()) {
        const delay = Math.min(maxMs, Math.max(baseMs, baseMs + text.length * perCharMs))
        if (delay > 0) {
          timer = setTimeout(() => {
            timer = undefined
            drain(false)
          }, delay * (0.85 + Math.random() * 0.3))
          break
        }
      }
      const message = { text, at: Date.now() }
      batch.send(message)
      batch.sent.push(message)
      if (batch.sent.length === batch.texts.length) {
        batches.shift()
        batch.finish(batch.sent)
      }
      pause = true
    }
    updateStatus()
  }

  return {
    get pending() { return batches.length > 0 },
    enqueue(texts: string[], send: Batch["send"], continuation = false): Promise<SentBubble[]> {
      if (!texts.length) return Promise.resolve([])
      return new Promise((finish) => {
        batches.push({ texts, send, sent: [], finish })
        if (batches.length === 1) drain(continuation)
      })
    },
    offline() {
      clearTimeout(timer)
      timer = undefined
      drain(false)
    },
    clear() {
      clearTimeout(timer)
      timer = undefined
      for (const batch of batches.splice(0)) batch.finish(batch.sent)
      updateStatus()
    },
  }
}
