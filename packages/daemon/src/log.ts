import { appendFileSync, mkdirSync, renameSync, statSync, writeSync } from "node:fs"
import { join } from "node:path"
import { isSilence, type LogLevel, type SofiaEvent } from "@sofia/core"

type Level = Exclude<LogLevel, "debug">

export function redactLog(message: string): string {
  return message.replace(/\s+/g, " ").trim()
    .replace(/(\w+:\/\/)[^/\s?#]+@/g, "$1[已隐藏凭证]@")
    .replace(/(\bBearer\s+)\S+/gi, "$1[已隐藏凭证]")
    .replace(/((?:authorization|cookies?)["']?\s*[:=]).*/i, "$1[已隐藏凭证]")
    .replace(/((?:api[-_ ]?key|secret|token|password)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s&,;]+)/gi, "$1[已隐藏凭证]")
}

export function createDaemonLog(home: string, terminal: boolean) {
  mkdirSync(home, { recursive: true })
  const file = join(home, "daemon.log")
  let silent = false
  function write(module: string, message: string, level: Level = "info", at = Date.now()): void {
    const local = new Date(at - new Date(at).getTimezoneOffset() * 60_000)
    const timestamp = local.toISOString().slice(0, 23).replace("T", " ")
    const severity = level === "info" ? "" : level.toUpperCase() + " "
    const line = `${timestamp} [${redactLog(module)}] ${severity}${redactLog(message)}\n`
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= 1_048_576) renameSync(file, file + ".1")
    appendFileSync(file, line, { mode: 0o600 })
    if (!terminal || level !== "info") writeSync(2, line)
  }

  function onEvent(e: SofiaEvent): void {
    const log = (module: string, message: string, level?: Level) => write(module, message, level, e.at)
    switch (e.type) {
      case "signal_received":
      case "signal_dropped":
      case "steered": {
        const source = e.signal.source
        const from = source.kind === "room" ? `${source.room.id} · ${source.sender.name}` : `internal:${source.from}`
        return log("signal", `${e.type} ${from}${e.type === "signal_dropped" ? " by " + e.by : ""}`)
      }
      case "run_start":
        silent = true
        return log("run", `run_start ${e.run.id.slice(0, 8)} focusRoom=${e.run.focusRoom?.id ?? "none"} signals=${e.signals}`)
      case "message_end":
        // Delivery can complete after run_end. Observe final speech without logging the text.
        if (e.message.role === "assistant") {
          const text = e.message.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n").trim()
          if (text && !isSilence(text)) silent = false
        }
        return
      case "run_end":
        return log("run", `run_end ${e.run.id.slice(0, 8)} ${e.status} ${e.at - e.run.startedAt} ms${silent && e.status === "ok" ? " silenced" : ""}${e.error ? " · " + e.error : ""}`, e.status === "error" ? "error" : "info")
      case "llm_request":
        return log("llm", `llm_request ${e.ext ?? "main"} ${e.provider ? e.provider + "/" : ""}${e.model} · ${e.tokens} tok${e.ms === undefined ? "" : ` · ${e.ms} ms`}`)
      case "llm_retry":
        return log("llm", `llm_retry attempt=${e.attempt} delayMs=${e.delayMs} · ${e.error}`, "warn")
      case "tool_execution_start":
        return log("tool", `${e.toolName} started`)
      case "tool_execution_end":
        if (!e.isError && e.toolName.endsWith("_send")) silent = false
        return log("tool", `${e.toolName} ${e.isError ? "failed" : "completed"}`, e.isError ? "error" : "info")
      case "delivery":
        silent = false
        return log("delivery", `${e.room} ${e.ok ? "delivered" : "failed"}${e.error ? " · " + e.error : ""}`, e.ok ? "info" : "error")
      case "compaction":
        if (e.error === "nothing to compact") return
        return log("compaction", `${e.reason} · ${e.ok ? `${e.tokensBefore} → ${e.tokensAfter} tok` : e.error}`, e.ok ? "info" : "warn")
      case "log":
        if (e.level !== "debug") log(e.ext, e.message, e.level)
        return
      case "ext_error":
        return log(e.ext, e.error, "error")
      case "hook":
        if (e.error || e.outcome) log(e.ext, `hook ${e.event} · ${e.error ?? e.outcome}`, e.error ? "warn" : "info")
    }
  }
  return { write, onEvent }
}
