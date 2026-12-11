import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  AlertCircle,
  Check,
  Clock,
  Copy,
  Cpu,
  Gauge,
  Layers,
  ListFilter,
  RefreshCw,
  Search,
  Sparkles,
  Wrench,
  X,
} from "lucide-react"
import type { PanelContext } from "@sofia/panel"
import { Input, SegmentedControl, Select } from "@sofia/panel/react"
import {
  TRACKS,
  buildTrajectory,
  formatCost,
  formatDuration,
  formatModel,
  formatThinking,
  formatTokens,
  groupRunsByDay,
  matchesStepQuery,
  recentRuns,
  type RunStats,
  type RunSummary,
  type RunTiming,
  type RunTrajectory,
  type TrackId,
  type TraceRow,
  type TrajectoryStep,
} from "./trajectory"

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
})

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
})

function formatTimestamp(ms: number): string {
  const millis = String(new Date(ms).getMilliseconds()).padStart(3, "0")
  return `${dateTime.format(ms)}.${millis}`
}

function RunItem({ run, day, active, onSelect }: {
  run: RunSummary
  day: string
  active: boolean
  onSelect: (id: string) => void
}) {
  const isErr = run.status !== "ok" && run.status !== "进行中"
  const time = clock.format(run.at)
  return (
    <button
      type="button"
      className={`trace-run-item${active ? " trace-active" : ""}`}
      aria-current={active ? "true" : undefined}
      onClick={() => onSelect(run.id)}
    >
      <div className="trace-run-top">
        <span className={`dot ${isErr ? "red" : run.status === "ok" ? "green" : ""}`} />
        <strong className="mono">{run.id.slice(-8)}</strong>
        <span className="trace-run-ms mono">{formatDuration(run.ms)}</span>
      </div>
      <div className="trace-run-meta">
        <span className="trace-run-room">{run.room ?? "internal"}</span>
        <time className="mono" dateTime={new Date(run.at).toISOString()} title={`${day} ${time}`}>{time}</time>
      </div>
    </button>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }
  return (
    <button type="button" className="icon-btn trace-copy-btn" aria-label="复制内容" title="复制" onClick={copy}>
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  )
}

function CodeBlock({ value, empty = "无数据" }: { value: unknown; empty?: string }) {
  if (value === undefined || value === null || value === "") {
    return <p className="trace-muted-note">{empty}</p>
  }
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
  return (
    <div className="trace-code-wrap">
      <CopyButton text={text} />
      <pre className="trace-code">{text}</pre>
    </div>
  )
}

const traceRowLimit = 20_000

function formatShare(ms: number, runMs: number | null): string {
  if (runMs == null || runMs <= 0) return "—"
  const percent = (ms / runMs) * 100
  return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`
}

type Selection = { track: TrackId } | { step: string } | null

function Minimap({
  trajectory, steps, selection, durationMode, capped, onSelectStep, onSelectTrack,
}: {
  trajectory: RunTrajectory
  steps: TrajectoryStep[]
  selection: Selection
  durationMode: boolean
  capped: boolean
  onSelectStep: (id: string) => void
  onSelectTrack: (track: TrackId) => void
}) {
  const { timing } = trajectory
  const { start, end, origin } = useMemo(() => {
    let start = timing.startAt ?? Infinity
    let end = timing.startAt == null ? -Infinity : timing.startAt + (timing.durationMs ?? 0)
    for (const step of trajectory.steps) {
      start = Math.min(start, step.at - (step.ms ?? 0))
      end = Math.max(end, step.at)
    }
    if (!Number.isFinite(start)) start = end = 0
    return { start, end, origin: timing.startAt ?? start }
  }, [trajectory, timing])

  function tick(time: number) {
    const offset = Math.round(time - origin)
    if (offset === 0) return "0"
    return `${offset < 0 ? "−" : ""}${formatDuration(Math.abs(offset))}`
  }

  const span = Math.max(1, end - start)
  const largestMs = Math.max(...TRACKS.map(({ id }) => timing.tracks[id].totalMs))
  return (
    <div className={`trace-minimap${durationMode ? " trace-has-timing" : ""}`} role="region" aria-label="轨迹迷你时间轨">
      {durationMode && (
        <>
          <div className="trace-minimap-head">
            <span>四轨时间线{capped && " · 统计最近 20,000 条记录"}</span>
            <span>Run 总耗时 <strong className="mono">{formatDuration(timing.durationMs)}</strong></span>
          </div>
          <div className="trace-minimap-row">
            <span />
            <div className="trace-minimap-axis mono" aria-hidden="true">
              <span>{tick(start)}</span>
              <span>{end > start && tick((start + end) / 2)}</span>
              <span>{end > start && tick(end)}</span>
            </div>
            <div className="trace-minimap-stats trace-minimap-stats-head" title="累计每次实测耗时，次数仅含已计时步骤。并行或嵌套执行时，占比合计可能超过 100%。">
              <span>累计耗时</span><span>次数</span><span>占比</span>
            </div>
          </div>
        </>
      )}
      {TRACKS.map((track) => {
        const { totalMs, timedCount, stepCount } = timing.tracks[track.id]
        const leading = totalMs > 0 && totalMs === largestMs
        const trackSelected = selection != null && "track" in selection && selection.track === track.id
        const share = formatShare(totalMs, timing.durationMs)
        return (
          <div key={track.id} data-track={track.id} className={`trace-minimap-row${durationMode && leading ? " trace-is-leading" : ""}`}>
            <span className="trace-minimap-label">{track.label}</span>
            <div className="trace-minimap-lane">
              {steps.map((step, idx) => {
                if (step.track !== track.id) return null
                const isSelected = selection != null && "step" in selection && step.id === selection.step
                const isPoint = durationMode && !step.ms
                const left = durationMode ? ((step.at - (step.ms ?? 0) - start) / span) * 100 : (idx / steps.length) * 100
                const width = durationMode ? ((step.ms ?? 0) / span) * 100 : 100 / steps.length
                const label = `${step.badge}${step.turn ? ` · Turn ${step.turn}` : ""} · ${step.title}${step.ms != null ? ` (${formatDuration(step.ms)})` : ""}`
                return (
                  <button
                    key={step.id}
                    type="button"
                    className={`trace-minimap-bar trace-kind-${step.kind}${step.error ? " trace-is-error" : ""}${isPoint ? " trace-is-point" : ""}${isSelected || trackSelected ? " trace-is-selected" : ""}`}
                    style={isPoint
                      ? { left: `clamp(0px, calc(${left}% - 4px), calc(100% - 8px))` }
                      : { left: `min(${left}%, calc(100% - 4px))`, width: durationMode ? `${width}%` : `calc(${width}% - 2px)` }}
                    title={label}
                    aria-label={label}
                    aria-pressed={isSelected}
                    onClick={() => onSelectStep(step.id)}
                  />
                )
              })}
            </div>
            {durationMode && (timedCount > 0 ? (
              <button type="button" className="trace-minimap-stats mono" aria-pressed={trackSelected}
                aria-label={`${track.label}，累计 ${formatDuration(totalMs)}，${timedCount} 次，占比 ${share}，查看明细`}
                onClick={() => onSelectTrack(track.id)}>
                <strong>{formatDuration(totalMs)}</strong><span>{timedCount}</span><span>{share}</span>
              </button>
            ) : (
              <span className="trace-minimap-stats trace-is-empty">{stepCount ? "仅时间点" : "无步骤"}</span>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function TrackInspector({ track, timing, steps, onSelect, onClose }: {
  track: (typeof TRACKS)[number]
  timing: RunTiming
  steps: TrajectoryStep[]
  onSelect: (step: TrajectoryStep) => void
  onClose: () => void
}) {
  const { totalMs, timedCount } = timing.tracks[track.id]
  return (
    <aside className="trace-inspector" aria-label={`${track.label}耗时明细`}>
      <header className="trace-inspector-head">
        <strong>{track.label} · 环节合计</strong>
        <button type="button" className="icon-btn" aria-label="关闭详情面板" onClick={onClose}><X size={15} /></button>
      </header>
      <div className="trace-inspector-body trace-section-stack">
        <dl className="trace-kv">
          <div><dt>累计耗时</dt><dd className="mono">{formatDuration(totalMs)}</dd></div>
          <div><dt>已计时次数</dt><dd className="mono">{timedCount}</dd></div>
          <div><dt>占整轮</dt><dd className="mono">{formatShare(totalMs, timing.durationMs)}</dd></div>
        </dl>
        <div className="trace-block">
          <h3>环节内的步骤</h3>
          {steps.filter((step) => step.track === track.id).map((step) => (
            <button type="button" className="trace-row" key={step.id} onClick={() => onSelect(step)}>
              <span className={`trace-badge trace-kind-${step.kind}`}>{step.badge}</span>
              <span className="trace-row-title">{step.title}</span>
              <span className="trace-row-ms mono">{step.ms == null ? "时间点" : formatDuration(step.ms)}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}

type DetailTab = "overview" | "content" | "args" | "result" | "timing" | "raw"

function tabsForStep(step: TrajectoryStep): { id: DetailTab; label: string }[] {
  if (step.kind === "tool") {
    return [
      { id: "overview", label: "概述" },
      { id: "args", label: "参数" },
      { id: "result", label: "结果" },
      { id: "timing", label: "计时" },
      { id: "raw", label: "原始 JSON" },
    ]
  }
  if (step.kind === "assistant" || step.kind === "ext_llm") {
    return [
      { id: "overview", label: "概述" },
      { id: "content", label: "思考与回复" },
      { id: "raw", label: "原始 JSON" },
    ]
  }
  return [
    { id: "overview", label: "概述" },
    { id: "content", label: "内容" },
    { id: "raw", label: "原始 JSON" },
  ]
}

function StepInspector({ step, onClose }: { step: TrajectoryStep; onClose: () => void }) {
  const tabs = useMemo(() => tabsForStep(step), [step.kind])
  const [tab, setTab] = useState<DetailTab>("overview")

  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab("overview")
  }, [tabs, tab])

  const cacheHit =
    step.usage && step.usage.input + step.usage.cacheRead + step.usage.cacheWrite > 0 && step.usage.cacheRead > 0
      ? Math.round((step.usage.cacheRead / (step.usage.input + step.usage.cacheRead + step.usage.cacheWrite)) * 100)
      : null

  const contextPct =
    step.usage && step.contextWindow && step.contextWindow > 0
      ? Math.min(100, ((step.usage.input + step.usage.cacheRead + step.usage.cacheWrite) / step.contextWindow) * 100)
      : null

  const tokPerSec =
    step.usage && step.usage.output > 0 && step.ms != null && step.ms > 0
      ? Math.round(step.usage.output / (step.ms / 1000))
      : null

  return (
    <aside className="trace-inspector" aria-label="执行详情检查器">
      <header className="trace-inspector-head">
        <div className="trace-inspector-title">
          <span className={`trace-badge trace-kind-${step.kind}${step.error ? " trace-is-error" : ""}`}>{step.badge}</span>
          <span className="trace-inspector-pos mono">
            {step.turn != null ? `Turn ${step.turn}` : "Run 级"} · #{step.seq}
          </span>
        </div>
        <button type="button" className="icon-btn" aria-label="关闭详情面板" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      <div className="trace-inspector-tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "trace-active" : ""}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="trace-inspector-body">
        {tab === "overview" && (
          <div className="trace-section-stack">
            <dl className="trace-kv">
              <div>
                <dt>状态</dt>
                <dd className={step.error ? "trace-text-danger" : "trace-text-ok"}>
                  {step.error ? "异常 / 失败" : "已完成"}
                </dd>
              </div>
              {step.toolName && (
                <div>
                  <dt>工具名称</dt>
                  <dd className="mono">{step.toolName}</dd>
                </div>
              )}
              {(step.model || step.provider) && (
                <div>
                  <dt>模型</dt>
                  <dd className="mono">{formatModel(step.provider, step.model, step.responseModel)}</dd>
                </div>
              )}
              {step.api && (
                <div>
                  <dt>API</dt>
                  <dd className="mono">{step.api}</dd>
                </div>
              )}
              {(step.thinkingLevel || step.providerThinkingLevel) && (
                <div>
                  <dt>思考等级</dt>
                  <dd className="mono">{formatThinking(step.thinkingLevel, step.providerThinkingLevel)}</dd>
                </div>
              )}
              {step.ext && (
                <div>
                  <dt>来源扩展</dt>
                  <dd className="mono">{step.ext}</dd>
                </div>
              )}
              {step.stopReason && (
                <div>
                  <dt>结束原因</dt>
                  <dd className="mono">{step.stopReason}</dd>
                </div>
              )}
              {step.hookEvent && (
                <div>
                  <dt>Hook 事件</dt>
                  <dd className="mono">{step.hookEvent}</dd>
                </div>
              )}
              {step.hookOutcome && (
                <div>
                  <dt>Hook 干预</dt>
                  <dd className="mono">{step.hookOutcome}</dd>
                </div>
              )}
              {step.sender && (
                <div>
                  <dt>发送者</dt>
                  <dd>{step.sender}</dd>
                </div>
              )}
              {step.room && (
                <div>
                  <dt>Room</dt>
                  <dd className="mono">{step.room}</dd>
                </div>
              )}
              <div>
                <dt>开始时间</dt>
                <dd className="mono">{formatTimestamp(step.startAt)}</dd>
              </div>
              {step.ms != null && (
                <div>
                  <dt>耗时</dt>
                  <dd className="mono">{formatDuration(step.ms)}</dd>
                </div>
              )}
            </dl>

            {step.errorMessage && (
              <div className="trace-error-banner">
                <AlertCircle size={15} />
                <span>{step.errorMessage}</span>
              </div>
            )}

            {step.usage && (
              <div className="trace-block">
                <h3>Token 与性能</h3>
                <dl className="trace-kv trace-kv-grid">
                  <div>
                    <dt>总 Token</dt>
                    <dd className="mono">{step.usage.total.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>输入 / 输出</dt>
                    <dd className="mono">
                      {step.usage.input.toLocaleString()} / {step.usage.output.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt>缓存读 / 写</dt>
                    <dd className="mono">
                      {step.usage.cacheRead.toLocaleString()} / {step.usage.cacheWrite.toLocaleString()}
                    </dd>
                  </div>
                  {cacheHit !== null && (
                    <div>
                      <dt>缓存命中率</dt>
                      <dd className="mono">{cacheHit}%</dd>
                    </div>
                  )}
                  {tokPerSec !== null && (
                    <div>
                      <dt>输出速率</dt>
                      <dd className="mono">{tokPerSec} tok/s</dd>
                    </div>
                  )}
                  {contextPct !== null && (
                    <div>
                      <dt>上下文占比</dt>
                      <dd className="mono">
                        {contextPct.toFixed(1)}% ({formatTokens(step.contextWindow!)})
                      </dd>
                    </div>
                  )}
                  {step.usage.cost > 0 && (
                    <div>
                      <dt>预估费用</dt>
                      <dd className="mono">{formatCost(step.usage.cost)}</dd>
                    </div>
                  )}
                </dl>
              </div>
            )}

            {step.kind === "tool" && (
              <>
                <div className="trace-block">
                  <h3>参数</h3>
                  <CodeBlock value={step.args} empty="未记录参数（可在 Trace 扩展设置中开启参数记录）" />
                </div>
                <div className="trace-block">
                  <h3>结果</h3>
                  <CodeBlock value={step.result} empty="暂无结果" />
                </div>
              </>
            )}

            {(step.kind === "assistant" || step.kind === "ext_llm") && (
              <>
                {step.thinking && (
                  <div className="trace-block">
                    <h3>思考过程</h3>
                    <CodeBlock value={step.thinking} />
                  </div>
                )}
                {step.text && (
                  <div className="trace-block">
                    <h3>回复正文</h3>
                    <CodeBlock value={step.text} />
                  </div>
                )}
                {step.toolCalls && step.toolCalls.length > 0 && (
                  <div className="trace-block">
                    <h3>发起的工具调用 ({step.toolCalls.length})</h3>
                    <div className="trace-toolcall-list">
                      {step.toolCalls.map((c, i) => (
                        <div key={c.id ?? i} className="trace-toolcall-chip mono">
                          <Wrench size={12} />
                          <span>{c.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {step.kind === "signal" && step.text && (
              <div className="trace-block">
                <h3>Signal 内容</h3>
                <CodeBlock value={step.text} />
              </div>
            )}

            {step.kind === "recall" && step.recallItems && (
              <div className="trace-block">
                <h3>召回条目 ({step.recallItems.length})</h3>
                <ul className="trace-recall-list">
                  {step.recallItems.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {step.kind === "system" && step.sections && (
              <div className="trace-block">
                <h3>Section 更新</h3>
                {Object.entries(step.sections).map(([name, body]) => (
                  <details key={name} className="trace-section-fold">
                    <summary className="mono">{name}</summary>
                    <CodeBlock value={body} />
                  </details>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "args" && (
          <div className="trace-block">
            <h3>工具调用参数</h3>
            <CodeBlock value={step.args} empty="未记录参数（可在 Trace 扩展设置中开启参数记录）" />
          </div>
        )}

        {tab === "result" && (
          <div className="trace-block">
            <h3>工具返回结果</h3>
            <CodeBlock value={step.result} empty="未记录结果" />
          </div>
        )}

        {tab === "timing" && (
          <dl className="trace-kv">
            <div>
              <dt>开始时间</dt>
              <dd className="mono">{formatTimestamp(step.startAt)}</dd>
            </div>
            <div>
              <dt>结束时间</dt>
              <dd className="mono">{formatTimestamp(step.at)}</dd>
            </div>
            <div>
              <dt>总耗时</dt>
              <dd className="mono">{formatDuration(step.ms)}</dd>
            </div>
            {step.toolCallId && (
              <div>
                <dt>Tool Call ID</dt>
                <dd className="mono">{step.toolCallId}</dd>
              </div>
            )}
          </dl>
        )}

        {tab === "content" && (
          <div className="trace-section-stack">
            {step.thinking && (
              <div className="trace-block">
                <h3>思考过程</h3>
                <CodeBlock value={step.thinking} />
              </div>
            )}
            {step.text && (
              <div className="trace-block">
                <h3>正文</h3>
                <CodeBlock value={step.text} />
              </div>
            )}
            {step.toolCalls && step.toolCalls.length > 0 && (
              <div className="trace-block">
                <h3>工具调用列表</h3>
                <CodeBlock value={step.toolCalls} />
              </div>
            )}
            {step.recallItems && step.recallItems.length > 0 && (
              <div className="trace-block">
                <h3>召回内容</h3>
                <CodeBlock value={step.recallItems.join("\n\n---\n\n")} />
              </div>
            )}
            {step.sections && (
              <div className="trace-block">
                <h3>Sections</h3>
                <CodeBlock value={step.sections} />
              </div>
            )}
            {!step.thinking && !step.text && !step.toolCalls?.length && !step.recallItems?.length && !step.sections && (
              <CodeBlock value={step.raw.length === 1 ? step.raw[0]!.data : step.raw.map((r) => r.data)} />
            )}
          </div>
        )}

        {tab === "raw" && (
          <div className="trace-block">
            <h3>原始 Trace 事件 ({step.raw.length})</h3>
            <CodeBlock value={step.raw.length === 1 ? step.raw[0] : step.raw} />
          </div>
        )}
      </div>
    </aside>
  )
}

function StatusBar({ stats }: { stats: RunStats }) {
  return (
    <footer className="trace-statusbar mono" aria-label="Run 统计摘要">
      <span>
        <Layers size={13} />
        {stats.turns} Turn · {stats.llmCalls} 模型{stats.extLlmCalls > 0 ? ` (含 ${stats.extLlmCalls} 扩展)` : ""} · {stats.toolCalls} 工具
      </span>
      {stats.durationMs != null && (
        <span>
          <Clock size={13} />
          {formatDuration(stats.durationMs)}
        </span>
      )}
      {stats.tokPerSec != null && (
        <span>
          <Gauge size={13} />
          {stats.tokPerSec} tok/s
        </span>
      )}
      {stats.totalTokens > 0 && (
        <span>
          <Cpu size={13} />
          {formatTokens(stats.totalTokens)} tok
        </span>
      )}
      {stats.cacheHitRate != null && (
        <span>
          <Sparkles size={13} />
          缓存命中 {stats.cacheHitRate}%
        </span>
      )}
      {stats.contextPercent != null && (
        <span>
          <Activity size={13} />
          上下文 {stats.contextPercent.toFixed(1)}%
        </span>
      )}
      {stats.totalCost > 0 && <span>{formatCost(stats.totalCost)}</span>}
      {stats.errorCount > 0 && <span className="trace-text-danger">{stats.errorCount} 异常</span>}
    </footer>
  )
}

export default function Trace({ ctx }: { ctx: PanelContext }) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [roomFilter, setRoomFilter] = useState("")
  const [revision, setRevision] = useState(0)
  const [runsLoading, setRunsLoading] = useState(true)
  const [runsError, setRunsError] = useState("")

  const [rows, setRows] = useState<TraceRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const [mode, setMode] = useState<"duration" | "order">("duration")
  const [showHooks, setShowHooks] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [query, setQuery] = useState("")
  const [selection, setSelection] = useState<Selection>(null)
  const selectedStepId = selection && "step" in selection ? selection.step : null
  const selectedTrack = selection && "track" in selection ? TRACKS.find((track) => track.id === selection.track) : null

  const runListRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    setRunsLoading(true)
    setRunsError("")
    ctx.api<TraceRow[]>("/events?kinds=run_start,run_end&limit=300", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return
        const list = recentRuns(data)
        setRuns(list)
        setSelectedRunId((prev) => prev ?? list.at(-1)?.id ?? null)
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setRunsError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setRunsLoading(false)
      })
    return () => controller.abort()
  }, [ctx, revision])

  useEffect(() => {
    if (!selectedRunId) {
      setRows(null)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError("")
    setSelection(null)
    ctx.api<TraceRow[]>(`/events?runId=${encodeURIComponent(selectedRunId)}&limit=${traceRowLimit}`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setRows(data)
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [ctx, selectedRunId, revision])

  const rooms = useMemo(
    () => [...new Set(runs.map((r) => r.room).filter((x): x is string => Boolean(x)))].sort(),
    [runs],
  )

  const filteredRuns = useMemo(
    () => (roomFilter ? runs.filter((r) => r.room === roomFilter) : runs),
    [runs, roomFilter],
  )
  const runDays = useMemo(() => groupRunsByDay(filteredRuns), [filteredRuns])

  const trajectory = useMemo(() => (rows ? buildTrajectory(rows) : null), [rows])

  const visibleSteps = useMemo(() => {
    if (!trajectory) return []
    return trajectory.steps.filter((step) => {
      if (step.kind === "hook" && step.secondary && !showHooks) return false
      if (step.kind === "queue" && step.secondary && !showQueue) return false
      return matchesStepQuery(step, query)
    })
  }, [trajectory, showHooks, showQueue, query])

  const selectedStep = useMemo(
    () => visibleSteps.find((s) => s.id === selectedStepId) ?? null,
    [visibleSteps, selectedStepId],
  )

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? null,
    [runs, selectedRunId],
  )
  const listedRunId = selectedRun && (!roomFilter || selectedRun.room === roomFilter) ? selectedRun.id : null

  useLayoutEffect(() => {
    const list = runListRef.current
    const item = list?.querySelector<HTMLButtonElement>('[aria-current="true"]')
    if (!list || !item) return
    const bounds = list.getBoundingClientRect()
    const row = item.getBoundingClientRect()
    const header = item.parentElement?.querySelector("h3")
    const visibleTop = bounds.top + (header?.offsetHeight ?? 0)
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom
    else if (row.top < visibleTop) list.scrollTop += row.top - visibleTop
  }, [listedRunId, roomFilter])

  function selectRoom(room: string) {
    setRoomFilter(room)
    if (room && selectedRun?.room !== room) {
      setSelectedRunId(runs.findLast((run) => run.room === room)?.id ?? null)
    }
  }

  const selectStep = (id: string, scroll = false) => {
    setSelection({ step: id })
    if (scroll) {
      window.requestAnimationFrame(() => {
        const el = listRef.current?.querySelector(`[data-step-id="${CSS.escape(id)}"]`)
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" })
      })
    }
  }

  function revealTrackStep(step: TrajectoryStep) {
    if (step.kind === "hook" && step.secondary) setShowHooks(true)
    if (step.kind === "queue" && step.secondary) setShowQueue(true)
    if (!matchesStepQuery(step, query)) setQuery("")
    selectStep(step.id, true)
  }

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (!visibleSteps.length) return
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      const idx = visibleSteps.findIndex((s) => s.id === selectedStepId)
      const next =
        idx < 0
          ? 0
          : Math.max(0, Math.min(visibleSteps.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))
      selectStep(visibleSteps[next]!.id, true)
    } else if (e.key === "Escape") {
      setSelection(null)
    }
  }

  return (
    <section className="trace-page">
      <div className="page-head">
        <div>
          <h1>Trace 轨迹</h1>
          <p className="page-caption muted">按每次运行展开查看模型请求、思考过程、工具调用与耗时明细。</p>
        </div>
        <div className="trace-head-actions">
          <button type="button" className="btn" disabled={runsLoading || loading} onClick={() => setRevision((n) => n + 1)}>
            <RefreshCw size={14} />
            刷新
          </button>
        </div>
      </div>

      {runsError && <div role="alert" className="error-box">读取 Run 列表失败：{runsError}</div>}

      <div className="trace-shell panel">
        <aside className="trace-runs" aria-label="最近 Run 列表">
          <div className="trace-runs-head">
            <span className="trace-runs-title">最近 Run ({filteredRuns.length})</span>
            {rooms.length > 0 && (
              <div className="trace-room-filter">
                <Select
                  label="筛选 Room"
                  value={roomFilter}
                  onChange={selectRoom}
                  options={[{ value: "", label: "全部 Room" }, ...rooms.map((r) => ({ value: r, label: r }))]}
                />
              </div>
            )}
          </div>
          <div className="trace-runs-list" ref={runListRef}>
            {runsLoading && !runs.length ? (
              <p className="trace-empty muted">正在读取 Run…</p>
            ) : !filteredRuns.length ? (
              <p className="trace-empty muted">暂无 Trace 记录。</p>
            ) : (
              runDays.map(({ day, runs }) => (
                <section className="trace-run-day" key={day}>
                  <h3 className="trace-run-date mono"><time dateTime={day}>{day}</time></h3>
                  {runs.map((run) => (
                    <RunItem key={run.id} run={run} day={day} active={run.id === selectedRunId} onSelect={setSelectedRunId} />
                  ))}
                </section>
              ))
            )}
          </div>
        </aside>

        <div className="trace-main">
          <div className="trace-toolbar">
            <div className="trace-toggles">
              <SegmentedControl label="轨迹视图" value={mode}
                options={[{ value: "duration", label: "按耗时" }, { value: "order", label: "按顺序" }]}
                onChange={next => {
                  setMode(next)
                  if (next !== mode && selectedTrack) setSelection(null)
                }}
              />
              <button
                type="button"
                className={`trace-toggle${showHooks ? " trace-active" : ""}`}
                aria-pressed={showHooks}
                onClick={() => setShowHooks((v) => !v)}
              >
                <ListFilter size={13} />
                显示 Hook{trajectory?.hookCount ? ` (${trajectory.hookCount})` : ""}
              </button>
              <button
                type="button"
                className={`trace-toggle${showQueue ? " trace-active" : ""}`}
                aria-pressed={showQueue}
                onClick={() => setShowQueue((v) => !v)}
              >
                显示调度事件{trajectory?.queueCount ? ` (${trajectory.queueCount})` : ""}
              </button>
              {selectedRun && (
                <span className="trace-run-pill mono" title={selectedRun.id}>
                  Run {selectedRun.id.slice(-8)} · {selectedRun.room ?? "internal"}
                </span>
              )}
            </div>
            <label className="trace-search">
              <Search size={14} />
              <Input
                aria-label="搜索轨迹"
                placeholder="搜索工具、文本、模型、扩展…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" aria-label="清除搜索" onClick={() => setQuery("")}>
                  <X size={13} />
                </button>
              )}
            </label>
          </div>

          {error ? (
            <div className="trace-empty trace-text-danger" role="alert">
              读取轨迹失败：{error}
            </div>
          ) : loading ? (
            <div className="trace-empty muted" role="status">
              正在加载轨迹…
            </div>
          ) : !trajectory ? (
            <div className="trace-empty muted">从左侧选择一个 Run 查看执行轨迹。</div>
          ) : (
            <>
              <Minimap
                steps={visibleSteps}
                trajectory={trajectory}
                selection={selection}
                durationMode={mode === "duration"}
                capped={rows?.length === traceRowLimit}
                onSelectStep={(id) => selectStep(id, true)}
                onSelectTrack={(track) => setSelection({ track })}
              />

              <div className={`trace-split${selectedStep || selectedTrack ? " trace-has-inspector" : ""}`}>
                <div
                  className="trace-list"
                  ref={listRef}
                  tabIndex={0}
                  role="listbox"
                  aria-label="轨迹步骤列表"
                  onKeyDown={handleListKeyDown}
                >
                  {!visibleSteps.length ? (
                    <p className="trace-empty muted">当前筛选条件下没有匹配的轨迹步骤。</p>
                  ) : (
                    visibleSteps.map((step, i) => {
                      const prev = visibleSteps[i - 1]
                      const showTurnTag = step.turn != null && step.turn !== prev?.turn
                      const active = step.id === selectedStepId
                      return (
                        <div key={step.id} data-step-id={step.id}>
                          {showTurnTag && (
                            <div className="trace-turn-divider">
                              <span className="mono">Turn {step.turn}</span>
                            </div>
                          )}
                          <button
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={`trace-row${active || selectedTrack?.id === step.track ? " trace-active" : ""}${step.error ? " trace-is-error" : ""}`}
                            onClick={() => selectStep(step.id)}
                          >
                            <span className={`trace-badge trace-kind-${step.kind}${step.error ? " trace-is-error" : ""}`}>
                              {step.badge}
                            </span>
                            <span className="trace-row-main">
                              <span className="trace-row-title">{step.title}</span>
                              {step.subtitle && (
                                <span className={`trace-row-sub${step.error ? " trace-text-danger" : ""}`}>
                                  → {step.subtitle}
                                </span>
                              )}
                            </span>
                            <span className="trace-row-ms mono">{step.ms != null ? formatDuration(step.ms) : ""}</span>
                          </button>
                        </div>
                      )
                    })
                  )}
                </div>

                {selectedTrack && (
                  <TrackInspector track={selectedTrack} timing={trajectory.timing} steps={trajectory.steps}
                    onSelect={revealTrackStep} onClose={() => setSelection(null)} />
                )}
                {selectedStep && (
                  <StepInspector step={selectedStep} onClose={() => setSelection(null)} />
                )}
              </div>

              <StatusBar stats={trajectory.stats} />
            </>
          )}
        </div>
      </div>
    </section>
  )
}
