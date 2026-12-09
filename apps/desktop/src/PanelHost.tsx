import { useEffect, useRef, useState } from "react"
import type { PanelContext, PanelInfo, PanelPage } from "@sofia/panel"
import { api } from "./api"

type Props = Pick<PanelContext, "events" | "connection" | "notify"> & { panel: PanelInfo; httpUrl: string }

export default function PanelHost({ panel: { name, entry, css }, httpUrl, events, connection, notify }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<"loading" | "ready" | Error>("loading")

  useEffect(() => {
    const el = host.current!
    let disposed = false
    let link: HTMLLinkElement | undefined
    let unmount: (() => void) | undefined
    const ctx: PanelContext = {
      events, connection, notify,
      api: (path, { method, body, signal } = {}) => api(httpUrl, `/api/ext/${name}${path.startsWith("/") ? path : "/" + path}`, {
        method, signal,
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      }),
    }
    setStatus("loading")
    async function load() {
      try {
        const style = css && new Promise<void>((resolve, reject) => {
          link = document.createElement("link")
          link.rel = "stylesheet"
          link.crossOrigin = "anonymous"
          link.href = new URL(css, httpUrl).href
          link.onload = () => resolve()
          link.onerror = () => reject(new Error("无法加载页面样式"))
          document.head.append(link)
        })
        const [module] = await Promise.all([import(/* @vite-ignore */ new URL(entry, httpUrl).href), style])
        if (disposed) return
        const page: PanelPage | undefined = module.default
        if (typeof page?.mount !== "function") throw new Error("页面模块缺少 mount 函数")
        unmount = page.mount(el, ctx)
        if (typeof unmount !== "function") throw new Error("页面未返回卸载函数")
        setStatus("ready")
      } catch (err) {
        if (disposed) return
        link?.remove()
        el.replaceChildren()
        setStatus(err instanceof Error ? err : new Error(String(err)))
      }
    }
    void load()
    return () => {
      disposed = true
      try {
        if (typeof unmount === "function") unmount()
      } catch (err) {
        notify(`卸载扩展页面失败 · ${err instanceof Error ? err.message : String(err)}`, true)
      } finally {
        link?.remove()
        el.replaceChildren()
      }
    }
  }, [name, entry, css, httpUrl, events, connection, notify])

  return <>
    {status === "loading" && <p className="empty-state" role="status">正在加载扩展页面…</p>}
    {status instanceof Error && <p className="error-box" role="alert">加载扩展页面失败 · {status.message}</p>}
    <div ref={host} />
  </>
}
