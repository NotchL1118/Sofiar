import type { SofiaEvent } from "@sofia/core"

export interface PanelDef {
  routes?: Record<RouteKey, RouteHandler>
  page?: { entry: string; title: string; icon?: string }
}

/** GET /api/panels 返回的页面，资源地址带入口版本。 */
export interface PanelInfo {
  name: string
  title: string
  icon?: string
  entry: string
  css?: string
}

export type RouteKey = `${"GET" | "POST" | "PUT" | "DELETE"} /${string}`
export type RouteHandler = (req: PanelRequest) => unknown | Promise<unknown>
export interface PanelRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
}

export interface PanelPage {
  mount(el: HTMLElement, ctx: PanelContext): () => void
}

export interface PanelContext {
  api<T = any>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T>
  events: { subscribe(fn: (e: SofiaEvent) => void): () => void }
  notify(message: string, error?: boolean): void
  connection: { readonly connected: boolean; subscribe(fn: (connected: boolean) => void): () => void }
}

declare module "@sofia/core" {
  interface Contributions { panel: PanelDef }
}
