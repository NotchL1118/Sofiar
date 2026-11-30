import { Component, type FC, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import type { PanelContext, PanelPage } from "./index"

export * from "./controls"
export * from "./Picker"

class PageBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) }
  }

  render() {
    if (this.state.error === null) return this.props.children
    return <p className="error-box" role="alert">渲染扩展页面失败 · {this.state.error}</p>
  }
}

export function reactPage(Page: FC<{ ctx: PanelContext }>): PanelPage {
  return {
    mount(el, ctx) {
      const root = createRoot(el)
      root.render(<PageBoundary><Page ctx={ctx} /></PageBoundary>)
      return () => root.unmount()
    },
  }
}
