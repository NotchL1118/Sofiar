export interface SofiaAvatar {
  readonly expressions: string[]
  readonly motions: string[]
  mount(container: HTMLElement): void | Promise<void>
  unmount?(): void
  setExpression(name: string): void
  playMotion(name: string): void
  setSpeaking(on: boolean): void
}

declare global {
  interface Window {
    SofiaAvatar: SofiaAvatar
  }
}
