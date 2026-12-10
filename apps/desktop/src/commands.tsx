import { useState, type ChangeEvent, type KeyboardEvent } from "react"

const commands = [{ name: "/new", description: "开启新会话" }]

export function useCommandHints(draft: string, setDraft: (value: string) => void) {
  const [selected, select] = useState(0)
  const matches = draft.startsWith("/") ? commands.filter(command => command.name.startsWith(draft)) : []
  const current = matches[selected]
  function complete(name: string) {
    setDraft(name)
    select(-1)
  }
  function onKeyDown(event: KeyboardEvent) {
    if (!current || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false
    switch (event.key) {
      case "ArrowDown": select((selected + 1) % matches.length); break
      case "ArrowUp": select((selected - 1 + matches.length) % matches.length); break
      case "Escape": select(-1); break
      case "Tab":
      case "Enter":
        if (event.key === "Enter" && current.name === draft) return false
        complete(current.name)
        break
      default: return false
    }
    event.preventDefault()
    return true
  }
  const inputProps = {
    value: draft,
    "aria-autocomplete": "list" as const,
    "aria-controls": current && "command-hints",
    "aria-activedescendant": current && `command-hint-${selected}`,
    onChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
      setDraft(event.target.value)
      select(0)
    },
  }
  const list = current && <div className="command-hints" id="command-hints" role="listbox" aria-label="命令提示">
    {matches.map(({ name, description }, i) => <button type="button" role="option" tabIndex={-1} key={name}
      id={`command-hint-${i}`} aria-selected={i === selected} onMouseDown={event => event.preventDefault()}
      onClick={() => complete(name)}>{name} · {description}</button>)}
  </div>
  return { inputProps, onKeyDown, list }
}
