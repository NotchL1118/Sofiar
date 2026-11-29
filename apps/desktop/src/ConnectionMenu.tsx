import { useState } from "react"
import * as Popover from "@radix-ui/react-popover"
import { Cable, RotateCw, Unplug, X } from "lucide-react"
import { defaultUrl, localEndpoint } from "./preferences"
import type { Connection } from "./useDesktop"

const labels = { online: "在线", offline: "未连接", reconnecting: "重连中" }
interface Props {
  url: string
  connection: Connection
  apply: (url: string, restore: boolean) => void
}
export function ConnectionMenu({ url, connection, apply }: Props) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState(url)
  const [error, setError] = useState("")
  const Icon = connection === "online" ? Cable : Unplug
  function reconnect() {
    const next = localEndpoint(input)
    if (!next) {
      setError("请输入本机 WebSocket 地址，例如 ws://127.0.0.1:47822。")
      return
    }
    setOpen(false)
    apply(next, false)
  }
  return <Popover.Root open={open} onOpenChange={value => { setInput(url); setError(""); setOpen(value) }}>
    <Popover.Trigger asChild>
      <button type="button" className="icon-button connection-trigger" title={`连接设置 · ${labels[connection]}`} aria-label={`连接设置，${labels[connection]}`}><Icon size={18} /></button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="connection-popover" aria-label="连接设置" align="end" sideOffset={10} collisionPadding={12}>
        <div className="popover-heading"><h2>连接设置</h2><Popover.Close asChild><button className="icon-button" aria-label="关闭连接设置"><X size={16} /></button></Popover.Close></div>
        <div className="endpoint"><span className={`connection-state ${connection}`}><i />{labels[connection]}</span><code>{url}</code></div>
        <form onSubmit={event => { event.preventDefault(); reconnect() }}>
          <label htmlFor="ws-url">WebSocket 地址</label>
          <input id="ws-url" spellCheck={false} autoComplete="off" value={input} onChange={e => { setInput(e.target.value); setError("") }} />
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="popover-actions">
            <button className="text-button" type="button" onClick={() => { setOpen(false); apply(defaultUrl, true) }}>恢复默认</button>
            <button className="action-button" type="submit"><RotateCw size={14} />立即重连</button>
          </div>
        </form>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
