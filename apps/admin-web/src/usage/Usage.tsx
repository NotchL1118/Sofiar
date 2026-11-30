import { useEffect, useState, type CSSProperties } from "react"
import { Activity, ArrowUpRight, BarChart3, Boxes, CircleDollarSign, Cpu, Info, Layers3, TriangleAlert } from "lucide-react"
import type { UsageBucket, UsageRange, UsageReport, UsageSummary } from "@sofia/ext-usage"
import { api } from "../api"
import { SegmentedControl } from "../ui/controls"
import "./usage.css"

const ranges = [
  { value: "today", label: "今日" }, { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" }, { value: "all", label: "全部" },
] as const
const metrics = [
  { value: "cost", label: "费用" }, { value: "tokens", label: "Token 结构" },
  { value: "cache", label: "缓存命中率" }, { value: "requests", label: "请求数" },
] as const
type Metric = typeof metrics[number]["value"]
const tokenParts = [
  { key: "cacheReadTokens", label: "缓存读取" }, { key: "inputTokens", label: "输入" },
  { key: "cacheWriteTokens", label: "缓存写入" }, { key: "outputTokens", label: "输出" },
] as const
const number = new Intl.NumberFormat("zh-CN")
const shortNumber = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 })
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 })
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 })
const usd = (value: number) => value > 0 && value < 0.000001 ? "<$0.000001" : dollars.format(value)
const rate = (value: number | null) => value === null ? "—" : percent.format(value)

function Summary({ summary: s }: { summary: UsageSummary }) {
  return <div className="summary-grid usage-summary">
    <article className="stat-card">
      <h2 className="card-label"><span className="stat-icon"><Activity size={16} /></span>总请求数</h2>
      <div className="stat-value">{number.format(s.requests)}</div>
      <div className="card-foot"><span>成功 {number.format(s.requests - s.failed)}</span><span className={s.failed ? "usage-failure" : ""}>失败 {number.format(s.failed)}</span></div>
    </article>
    <article className="stat-card">
      <h2 className="card-label"><span className="stat-icon"><CircleDollarSign size={16} /></span>估算总费用 (USD)</h2>
      <div className="stat-value usage-cost">{usd(s.costUsd)}</div>
      {s.unpriced > 0 && <div className="card-foot usage-warning"><TriangleAlert size={13} />另含 {number.format(s.unpriced)} 次自定义模型未配置单价</div>}
    </article>
    <article className="stat-card">
      <h2 className="card-label"><span className="stat-icon"><Layers3 size={16} /></span>总 Token 消耗</h2>
      <div className="stat-value">{number.format(s.totalTokens)}<span className="badge usage-rate">缓存命中率 {rate(s.cacheHitRate)}</span></div>
      <div className="card-foot">
        <span>入 {number.format(s.inputTokens)}</span><span>出 {number.format(s.outputTokens)}</span>
        <span>缓读 {number.format(s.cacheReadTokens)}</span><span>缓写 {number.format(s.cacheWriteTokens)}</span>
      </div>
    </article>
  </div>
}

function metricValue(bucket: UsageBucket, metric: Metric) {
  switch (metric) {
    case "tokens": return tokenParts.reduce((sum, part) => sum + bucket[part.key], 0)
    case "cache": return bucket.cacheHitRate ?? 0
    case "cost": return bucket.costUsd
    case "requests": return bucket.requests
  }
}

function axisLabel(value: number, metric: Metric) {
  if (metric === "cache") return rate(value)
  if (metric === "cost") return usd(value)
  return shortNumber.format(value)
}

function bucketDetails(bucket: UsageBucket, metric: Metric): [string, string][] {
  switch (metric) {
    case "tokens": return [
      ["总 Token", number.format(bucket.totalTokens)],
      ...tokenParts.map(({ key, label }): [string, string] => [label, number.format(bucket[key])]),
    ]
    case "requests": return [["请求数", number.format(bucket.requests)], ["失败", number.format(bucket.failed)]]
    case "cost": return [["费用", `$${bucket.costUsd}`]]
    case "cache": return [
      ["缓存命中率", rate(bucket.cacheHitRate)], ["缓存读取", number.format(bucket.cacheReadTokens)],
      ["输入总量", number.format(bucket.inputTokens + bucket.cacheReadTokens + bucket.cacheWriteTokens)],
    ]
  }
}

function UsageChart({ series, metric }: { series: UsageBucket[]; metric: Metric }) {
  const [active, setActive] = useState<{ key: string; x: number }>()
  if (series.length === 0) return <p className="empty-state">此时段暂无请求</p>

  const peak = series.reduce((max, bucket) => Math.max(max, metricValue(bucket, metric)), 0)
  let ceiling = peak || 1
  if (metric === "cache") ceiling = 1
  if (metric === "requests" || metric === "tokens") ceiling = Math.max(2, Math.ceil(peak / 2) * 2)
  // Keep the first and last period visible on both wide and narrow plots.
  const lastIndex = series.length - 1
  const divisions = Math.min(6, lastIndex)
  const labels = new Set(Array.from({ length: divisions + 1 }, (_, i) => Math.round(i * lastIndex / (divisions || 1))))
  const majorLabels = [0, Math.round(lastIndex / 2), lastIndex]
  const current = active && series.find(({ key }) => key === active.key)
  const show = (key: string, column: HTMLElement) => {
    const bounds = column.closest(".usage-plot")!.getBoundingClientRect()
    const rect = column.getBoundingClientRect()
    setActive({ key, x: rect.left + rect.width / 2 - bounds.left })
  }
  return <div className="usage-chart">
    <div className="usage-axis mono" aria-hidden="true">{[ceiling, ceiling / 2, 0].map((v) => <span key={v}>{axisLabel(v, metric)}</span>)}</div>
    <div className="usage-plot">
      <div className="usage-plot-scroll" onScroll={() => setActive(undefined)}>
        <div className="usage-plot-inner" style={{ minWidth: `${series.length * 10}px`, "--buckets": series.length } as CSSProperties}>
          <div className="usage-columns" onPointerLeave={() => setActive(undefined)}>
            {series.map((bucket) => {
              const details = bucketDetails(bucket, metric)
              return <button key={bucket.key} type="button" className="usage-column"
                aria-label={`${bucket.key}，${details.map(([label, value]) => label + " " + value).join("，")}`}
                onPointerEnter={(e) => show(bucket.key, e.currentTarget)} onFocus={(e) => show(bucket.key, e.currentTarget)}
                onClick={(e) => show(bucket.key, e.currentTarget)} onBlur={() => setActive(undefined)}
                onKeyDown={(e) => { if (e.key === "Escape") setActive(undefined) }}>
                {metric === "tokens" ? tokenParts.map(({ key }) => <span key={key} className={key} style={{ height: `${bucket[key] / ceiling * 100}%` }} />)
                  : <span className="usage-bar" style={{ height: `${metricValue(bucket, metric) / ceiling * 100}%` }} />}
              </button>
            })}
          </div>
          <div className="usage-dates mono" aria-hidden="true">
            {series.map((bucket, index) => <span key={bucket.key} className={majorLabels.includes(index) ? undefined : "usage-minor-label"}>
              {labels.has(index) && bucket.label}
            </span>)}
          </div>
        </div>
      </div>
      {active && current && <div className="usage-tooltip" aria-hidden="true" style={{ "--bucket-x": `${active.x}px` } as CSSProperties}>
        <strong>{current.key.replace("T", " ")}</strong>
        {bucketDetails(current, metric).map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}
      </div>}
    </div>
  </div>
}

function Trend({ series }: { series: UsageBucket[] }) {
  const [metric, setMetric] = useState<Metric>("cost")
  return <section className="panel usage-trend">
    <header className="panel-header"><h2><BarChart3 size={17} className="accent-text" />趋势变化</h2>
      <SegmentedControl<Metric> label="趋势指标" options={metrics} value={metric} onChange={setMetric} />
    </header>
    {metric === "tokens" && <div className="usage-legend">{tokenParts.map(({ key, label }) => <span key={key}><i className={key} />{label}</span>)}</div>}
    <UsageChart key={metric} series={series} metric={metric} />
  </section>
}

function Breakdown({ report }: { report: UsageReport }) {
  const useCost = report.summary.costUsd > 0
  const total = useCost ? report.summary.costUsd : report.summary.totalTokens
  return <div className="usage-breakdown">
    <section className="panel">
      <header className="panel-header"><h2><Cpu size={17} className="accent-text" />按模型汇总</h2></header>
      {report.byModel.length ? <div className="usage-table-scroll"><table aria-label="按模型汇总">
        <thead><tr><th>模型 / 供应商</th><th>请求数</th><th>Token</th><th>缓存命中率</th><th>费用</th></tr></thead>
        <tbody>{report.byModel.map((m) => <tr key={JSON.stringify([m.provider, m.model])}>
          <th scope="row"><code>{m.model}</code><small>{m.provider || "未知供应商"}</small></th>
          <td>{number.format(m.requests)}{m.failed > 0 && <small className="usage-failure">失败 {number.format(m.failed)}</small>}</td>
          <td>{number.format(m.totalTokens)}</td><td>{rate(m.cacheHitRate)}</td>
          <td>{(m.priced > 0 || m.costUsd > 0) && usd(m.costUsd)}{m.unpriced > 0 && <small><span className="badge usage-warning">{m.priced > 0 ? "部分未计价" : "未计价"}</span></small>}</td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-state">此时段暂无模型用量</p>}
    </section>
    <section className="panel">
      <header className="panel-header"><h2><Boxes size={17} className="accent-text" />按来源汇总</h2></header>
      {report.bySource.length ? <div className="usage-table-scroll"><table aria-label="按来源汇总">
        <thead><tr><th>来源</th><th>请求数</th><th>Token</th><th>费用</th><th>{useCost ? "费用" : "Token"}占比</th></tr></thead>
        <tbody>{report.bySource.map((s) => {
          const share = total ? (useCost ? s.costUsd : s.totalTokens) / total : 0
          return <tr key={s.source}>
            <th scope="row">{s.source === "main" ? "主对话 (Turn)" : <code>{s.source}</code>}</th>
            <td>{number.format(s.requests)}</td><td>{number.format(s.totalTokens)}</td><td>{usd(s.costUsd)}</td>
            <td>{rate(share)}<div className="usage-share" aria-hidden="true"><i style={{ width: `${share * 100}%` }} /></div></td>
          </tr>
        })}</tbody>
      </table></div> : <p className="empty-state">此时段暂无来源用量</p>}
    </section>
  </div>
}

export default function Usage({ usageVersion, onExtensions }: { usageVersion: number; onExtensions: () => void }) {
  const [range, setRange] = useState<UsageRange>("7d")
  const [debouncedVersion, setDebouncedVersion] = useState(usageVersion)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<UsageReport>()
  const [error, setError] = useState("")

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedVersion(usageVersion), 300)
    return () => window.clearTimeout(timer)
  }, [usageVersion])

  useEffect(() => {
    const controller = new AbortController()
    const path = `/api/usage?range=${range}&tzOffsetMin=${new Date().getTimezoneOffset()}`
    setError("")
    api<UsageReport>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setResult(data)
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "连接失败")
    })
    return () => controller.abort()
  }, [range, debouncedVersion, attempt])

  const report = result?.range === range ? result : undefined
  return <div className="usage-page">
    <div className="page-head"><div><h1>用量统计</h1><p>汇总主对话 Turn 与各 Extension 发起的 LLM 请求、Token 消耗与估算费用</p></div>
      <SegmentedControl<UsageRange> label="统计时段" options={ranges} value={range} onChange={setRange} />
    </div>
    {error && <div className="error-box usage-notice" role="alert">读取用量统计失败 · {error}<button className="btn" onClick={() => setAttempt((n) => n + 1)}>重试</button></div>}
    {!report && !error && <p className="panel empty-state" role="status">正在读取用量统计…</p>}
    {report && !report.enabled && <div className="usage-notice usage-disabled">
      <p><Info size={16} /><span><code>@sofia/ext-usage</code> 尚未启用，启用后将记录新的 LLM 请求。</span></p>
      <button className="btn" onClick={onExtensions}>前往扩展管理<ArrowUpRight size={14} /></button>
    </div>}
    {report && (report.hasDb ? <><Summary summary={report.summary} /><Trend series={report.series} /><Breakdown report={report} /></>
      : <div className="panel stream-empty usage-empty"><span className="empty-glyph"><BarChart3 size={22} /></span><strong>暂无用量记录</strong><span>首条 LLM 请求记入后，统计数据将显示在这里。</span></div>)}
  </div>
}
