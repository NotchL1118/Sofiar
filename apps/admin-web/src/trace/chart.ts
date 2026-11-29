export interface TraceRow {
  seq: number
  at: number
  kind: string
  run_id: string | null
  turn: number | null
  room: string | null
  ext: string | null
  ms: number | null
  data: Record<string, unknown> | null
}

export const lanes = [
  { name: "Queue / 调度", color: "#408b79", kinds: ["signal_received", "signal_dropped", "bucket_ready", "run_scheduled", "steered"] },
  { name: "Run / Turn", color: "#697dc7", kinds: ["run_start", "run_end", "turn_start", "turn_end", "agent_start", "agent_end", "section_patch", "tools_patch", "compaction"] },
  { name: "LLM 请求", color: "#a47ac1", kinds: ["llm_request", "llm_retry"] },
  { name: "工具", color: "#bf8a46", kinds: ["tool_execution_start", "tool_execution_end"] },
  { name: "扩展 hook", color: "#5c99ac", kinds: ["hook", "ext_error"] },
  { name: "Delivery", color: "#c07c92", kinds: ["delivery"] },
]
const laneFor = new Map(lanes.flatMap((lane, index) => lane.kinds.map(kind => [kind, index] as const)))
export const plottedKinds = [...laneFor.keys()].join(",")

export function traceMarks(rows: TraceRow[]) {
  const turnStarts = new Map<string, number>()
  return rows.flatMap(row => {
    const lane = laneFor.get(row.kind)
    if (lane === undefined) return []
    let start = row.ms !== null && row.ms > 0 ? row.at - row.ms : row.at
    const turnId = JSON.stringify([row.run_id, row.turn])
    if (row.kind === "turn_start") turnStarts.set(turnId, row.at)
    if (row.kind === "turn_end") {
      start = turnStarts.get(turnId) ?? start
      turnStarts.delete(turnId)
    }
    const data = row.data
    const error = Boolean(data?.error || data?.isError || data?.ok === false || row.kind === "ext_error" || (row.kind === "run_end" && data?.status !== "ok"))
    return [{ row, lane, start, error }]
  })
}

export function recentRuns(rows: TraceRow[]) {
  const runs = new Map<string, { id: string; at: number; room: string | null; status: string }>()
  for (const row of rows) {
    if (!row.run_id) continue
    const prior = runs.get(row.run_id)
    runs.set(row.run_id, {
      id: row.run_id,
      at: prior?.at ?? row.at - (row.ms ?? 0),
      room: row.room ?? prior?.room ?? null,
      status: typeof row.data?.status === "string" ? row.data.status : prior?.status ?? "进行中",
    })
  }
  return [...runs.values()].sort((a, b) => b.at - a.at)
}
