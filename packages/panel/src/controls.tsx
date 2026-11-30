import { useRef, type ComponentPropsWithRef, type InputHTMLAttributes, type ReactNode } from "react"
import * as Dropdown from "@radix-ui/react-select"
import * as Toggle from "@radix-ui/react-switch"
import * as Modal from "@radix-ui/react-dialog"
import { Check, ChevronDown, ChevronUp, X } from "lucide-react"

export interface Option<T extends string = string> { value: T; label: ReactNode; description?: string; badge?: string }
export const optionsFrom = (values: string[]): Option[] => values.map(value => ({ value, label: value }))

export function Select({ label, value, options, onChange, placeholder = "请选择" }: {
  label: string; value: string; options: Option[]; onChange: (value: string) => void; placeholder?: string
}) {
  // Radix reserves the empty string for a placeholder. Indexed item values also support an explicit “all” option.
  const selected = options.findIndex(item => item.value === value)
  return <Dropdown.Root disabled={!options.length} value={selected < 0 ? "" : String(selected)} onValueChange={index => {
    const item = options[Number(index)]
    if (item) onChange(item.value)
  }}>
    <Dropdown.Trigger className="ui-trigger" aria-label={label}><Dropdown.Value placeholder={placeholder} /><Dropdown.Icon><ChevronDown size={15} /></Dropdown.Icon></Dropdown.Trigger>
    <Dropdown.Portal><Dropdown.Content className="ui-menu ui-select" position="popper" sideOffset={5} collisionPadding={10}>
      <Dropdown.ScrollUpButton className="ui-scroll"><ChevronUp size={14} /></Dropdown.ScrollUpButton>
      <Dropdown.Viewport className="ui-viewport">{options.map((item, index) => <Dropdown.Item className="ui-option" value={String(index)} key={item.value}>
        <div className="ui-option-body"><Dropdown.ItemText>{item.label}</Dropdown.ItemText>{item.description && <small>{item.description}</small>}</div>
        {item.badge && <span className="badge">{item.badge}</span>}<Dropdown.ItemIndicator className="ui-trailing"><Check size={15} /></Dropdown.ItemIndicator>
      </Dropdown.Item>)}</Dropdown.Viewport><Dropdown.ScrollDownButton className="ui-scroll"><ChevronDown size={14} /></Dropdown.ScrollDownButton>
    </Dropdown.Content></Dropdown.Portal>
  </Dropdown.Root>
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <Toggle.Root className="ui-switch" aria-label={label} checked={checked} onCheckedChange={onChange}><Toggle.Thumb className="ui-thumb" /></Toggle.Root>
}

export function SegmentedControl<T extends string>({ label, value, options, onChange, className = "" }: {
  label: string; value: T; options: readonly Option<T>[]; onChange: (value: T) => void; className?: string
}) {
  return <div role="group" aria-label={label} className={`ui-segments ${className}`}>{options.map(item =>
    <button key={item.value} type="button" aria-pressed={item.value === value} onClick={() => onChange(item.value)}>{item.label}</button>)}</div>
}

export function Input({ className = "", ...props }: ComponentPropsWithRef<"input">) {
  return <input className={`ui-input ${className}`} {...props} />
}
export function NumberInput({ unit, ...props }: InputHTMLAttributes<HTMLInputElement> & { unit?: string }) {
  return <span className="ui-number"><Input type="number" {...props} />{unit && <span>{unit}</span>}</span>
}

export function Dialog({ title, description, close, busy, children }: {
  title: string; description?: string; close: () => void; busy?: boolean; children: ReactNode
}) {
  const opener = useRef(document.activeElement)
  return <Modal.Root open onOpenChange={open => { if (!open && !busy) close() }}>
    <Modal.Portal><Modal.Overlay className="ui-overlay" /><Modal.Content className="ui-dialog" onCloseAutoFocus={event => {
        if (opener.current instanceof HTMLElement && opener.current.isConnected) {
          event.preventDefault()
          opener.current.focus()
        }
      }}
      {...(!description && { "aria-describedby": undefined })}>
      <div className="ui-dialog-head"><Modal.Title>{title}</Modal.Title><Modal.Close className="icon-btn" disabled={busy} aria-label="关闭"><X size={15} /></Modal.Close></div>
      {description && <Modal.Description className="muted">{description}</Modal.Description>}{children}
    </Modal.Content></Modal.Portal>
  </Modal.Root>
}
