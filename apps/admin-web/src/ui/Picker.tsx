import { useId, useRef, useState } from "react"
import * as Popover from "@radix-ui/react-popover"
import { Check, ChevronsUpDown, Search } from "lucide-react"
import type { Model } from "../config/model"
import { Input } from "./controls"

interface Choice { id: string; name?: string; contextWindow?: number; reasoning?: boolean }
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
function Badges({ item }: { item?: Choice }) {
  return <>{!!item?.contextWindow && <span className="badge">{compact.format(item.contextWindow)}</span>}{item?.reasoning && <span className="badge">推理</span>}</>
}

export function Combobox({ label, value, items, onChange, placeholder, custom = true }: {
  label: string; value: string; items: Choice[]; onChange: (id: string) => void; placeholder: string; custom?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const list = useId()
  const term = query.trim()
  const matches = items.filter(item => [item.id, item.name].some(text => text?.toLowerCase().includes(term.toLowerCase())))
  const arbitrary = custom && term && !items.some(item => item.id === term)
  const choices = arbitrary ? [...matches, { id: term, name: "使用输入的值" }] : matches
  function choose(id: string) { onChange(id); setOpen(false) }
  function move(index: number) {
    if (!choices.length) return
    const next = (index + choices.length) % choices.length
    setActive(next)
    document.getElementById(list + "-" + next)?.scrollIntoView({ block: "nearest" })
  }
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(""); setActive(0) }}>
    <Popover.Trigger className="ui-trigger" aria-label={label}>
      <span className="truncate">{value || placeholder}</span><Badges item={items.find(item => item.id === value)} /><ChevronsUpDown size={15} className="ml-auto shrink-0" />
    </Popover.Trigger>
    <Popover.Portal><Popover.Content className="ui-menu ui-picker" sideOffset={5} collisionPadding={10}
      onOpenAutoFocus={e => { e.preventDefault(); search.current?.focus() }}>
      <div className="ui-search"><Search size={15} /><Input ref={search} role="combobox" aria-label={label + "搜索"} aria-expanded aria-autocomplete="list"
        aria-controls={list} aria-activedescendant={choices[active] ? list + "-" + active : undefined} placeholder={placeholder}
        value={query} onChange={e => { setQuery(e.target.value); setActive(0) }} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(active + (e.key === "ArrowDown" ? 1 : -1)) }
          if (e.key === "Enter" && choices[active]) { e.preventDefault(); choose(choices[active].id) }
        }} /></div>
      <div id={list} role="listbox" aria-label={label} className="ui-results">{choices.map((item, i) =>
        <button key={item.id} type="button" id={list + "-" + i} role="option" aria-selected={value === item.id} data-active={i === active} tabIndex={-1}
          className="ui-option" onMouseMove={() => setActive(i)} onClick={() => choose(item.id)}>
          <span className="min-w-0 grow"><strong>{item.id}</strong>{item.name && item.id !== item.name && <small>{item.name}</small>}</span>
          <Badges item={item} />{value === item.id && <Check size={15} />}
        </button>)}{!choices.length && <p className="empty-state">没有匹配项</p>}</div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>
}

export function ModelPicker({ value, models, onChange }: { value: string; models: Model[]; onChange: (id: string) => void }) {
  return <Combobox label="模型" placeholder="搜索或输入模型 ID" value={value} items={models} onChange={onChange} />
}
