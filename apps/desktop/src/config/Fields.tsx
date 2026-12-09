import { useState, type ReactNode } from "react"
import { Input, NumberInput } from "@sofia/panel/react"
import { Plus, Trash2 } from "lucide-react"

export function Section({ title, note, action, children }: { title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel cfg-panel">
    <header className="cfg-heading"><div><h2>{title}</h2>{note && <p>{note}</p>}</div>{action}</header>
    {children}
  </section>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="cfg-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function NumberField({ label, hint, value, placeholder, unit, onChange, step = 1, min = 0 }: {
  label: string; hint?: string; unit?: string; value?: number | null; placeholder?: string; onChange: (value: number | undefined) => void; step?: number | "any"; min?: number
}) {
  return <Field label={label} hint={hint}><NumberInput unit={unit} min={min} step={step} value={value ?? ""} placeholder={placeholder}
    onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.valueAsNumber)} /></Field>
}

export function Remove({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <button className="icon-btn cfg-remove" aria-label={label} title={label} onClick={onClick} disabled={disabled}><Trash2 size={15} /></button>
}

export function AddName({ label, placeholder, onAdd, unavailable }: {
  label: string; placeholder: string; onAdd: (name: string) => void; unavailable?: (name: string) => boolean
}) {
  const [name, setName] = useState("")
  const clean = name.trim()
  return <form className="cfg-inline-form" onSubmit={(event) => {
    event.preventDefault()
    if (!clean || unavailable?.(clean)) return
    onAdd(clean)
    setName("")
  }}>
    <Input aria-label={placeholder} placeholder={placeholder} value={name} onChange={(event) => setName(event.target.value)} />
    <button className="btn" disabled={!clean || unavailable?.(clean)}><Plus size={15} />{label}</button>
  </form>
}
