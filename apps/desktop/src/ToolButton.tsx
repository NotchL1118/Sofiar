import { useId, type ComponentPropsWithRef } from "react"

export function ToolButton({ tip, disabled, children, ...props }: ComponentPropsWithRef<"button"> & { tip: string }) {
  const id = useId()
  return <span className="tool-tip" tabIndex={disabled ? 0 : undefined} aria-describedby={disabled ? id : undefined}>
    <button type="button" {...props} disabled={disabled} aria-describedby={id}>{children}</button>
    <span className="tool-tip-text" role="tooltip" id={id}>{tip}</span>
  </span>
}
