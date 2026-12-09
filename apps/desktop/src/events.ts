import type { SofiaEvent } from "@sofia/core"

export function eventIsError(e: SofiaEvent): boolean {
  if ("error" in e && e.error) return true
  switch (e.type) {
    case "run_end": return e.status !== "ok"
    case "compaction":
    case "delivery": return !e.ok
    case "log": return e.level === "error"
    case "llm_request": return e.stopReason === "error" || e.stopReason === "aborted"
    case "message_end":
    case "turn_end": return e.message.role === "toolResult" ? e.message.isError :
      e.message.role === "assistant" && ["error", "aborted"].includes(e.message.stopReason)
    case "tool_execution_end": return e.isError
    case "ext_error": return true
    default: return false
  }
}

export function eventSummary(e: SofiaEvent): string {
  switch (e.type) {
    case "log": return `${e.ext} · ${e.message}`
    case "hook": return `${e.ext}.${e.event} · ${e.error ?? e.ms + " ms"}`
    case "ext_error": return `${e.ext} · ${e.error}`
    case "run_start": return `${e.run.focusRoom?.label ?? "无 Focus Room"} · ${e.signals} 条 Signal`
    case "run_end": return e.error ?? e.status
    case "run_scheduled": return `${e.chosen} · ${e.reason}`
    case "steered":
    case "signal_received":
    case "signal_dropped": return e.signal.source.kind === "room" ? `${e.signal.source.sender.name} · ${e.signal.source.room.label}` : e.signal.source.from
    case "bucket_ready": return e.bucket
    case "llm_request": return `${e.ext ?? "主对话模型"} · ${e.model} · ${e.tokens} tok`
    case "llm_retry": return `第 ${e.attempt} 次重试 · ${e.error}`
    case "tool_execution_start": return e.toolName
    case "tool_execution_end": return `${e.toolName} · ${e.isError ? "失败" : "完成"}`
    case "delivery": return `${e.room} · ${e.ok ? "已投递" : e.error ?? "失败"}`
    case "compaction": return `${e.reason} · ${e.ok ? e.tokensBefore + " → " + e.tokensAfter + " tok" : e.error ?? "未执行"}`
    case "section_patch": return e.sections.join(", ")
    case "tools_patch": return [...e.added.map((t) => "+" + t), ...e.removed.map((t) => "−" + t)].join(", ")
    case "message_start":
    case "message_end": return e.message.role
    default: return [e.runId && `Run ${e.runId}`, e.turn && `Turn ${e.turn}`].filter(Boolean).join(" · ") || "—"
  }
}
