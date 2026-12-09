import { useState } from "react"
import { Plus } from "lucide-react"
import { Combobox } from "@sofia/panel/react"
import { NumberField, Remove, Section } from "./Fields"
import { providerChoices, providerModels, type Catalog, updateField, without, type Budget, type EditorProps, type Kernel as KernelConfig, type ProviderSecret } from "./model"

export default function Kernel({ config, onChange, catalog, providerSecrets }: EditorProps & { catalog: Catalog; providerSecrets?: Record<string, ProviderSecret> }) {
  const [adding, setAdding] = useState(false)
  const kernel = config.kernel ?? {}
  const compaction = kernel.compaction ?? {}
  const overrides = compaction.modelOverrides ?? {}
  const set = (next: KernelConfig) => onChange({ ...config, kernel: next })
  const setOverrides = (modelOverrides: Record<string, Budget>) => set({ ...kernel, compaction: { ...compaction, modelOverrides } })
  const setBudget = (key: string, field: keyof Budget, value: number | undefined) => setOverrides({ ...overrides, [key]: updateField(overrides[key] ?? {}, field, value) })
  return <div className="cfg-stack">
    <Section title="运行与钩子限制" note="控制单次触发的最大执行轮次与扩展超时时间，留空使用默认值。">
      <div className="cfg-inset cfg-grid cfg-thirds">
        <NumberField label="单次运行最大轮次 (maxTurnsPerRun)" hint="单次触发中模型最多连续思考或调用工具的次数" unit="轮" placeholder="不限制" value={kernel.maxTurnsPerRun} min={1} onChange={(value) => set({ ...kernel, maxTurnsPerRun: value ?? null })} />
        <NumberField label="扩展钩子超时 (hookTimeoutMs)" unit="ms" placeholder="10000" value={kernel.hookTimeoutMs} onChange={(n) => set(updateField(kernel, "hookTimeoutMs", n))} />
        <NumberField label="压缩钩子超时 (compactHookTimeoutMs)" unit="ms" placeholder="120000" value={kernel.compactHookTimeoutMs} onChange={(n) => set(updateField(kernel, "compactHookTimeoutMs", n))} />
      </div>
    </Section>
    <Section title="LLM 请求重试"><div className="cfg-inset cfg-grid">
      <NumberField label="最大重试次数 (retry.maxRetries)" unit="次" placeholder="3" value={kernel.retry?.maxRetries} onChange={(n) => set({ ...kernel, retry: updateField(kernel.retry ?? {}, "maxRetries", n) })} />
      <NumberField label="初始重试间隔 (retry.baseDelayMs)" unit="ms" placeholder="1000" value={kernel.retry?.baseDelayMs} onChange={(n) => set({ ...kernel, retry: updateField(kernel.retry ?? {}, "baseDelayMs", n) })} />
    </div></Section>
    <Section title="上下文压缩预算" note="上下文接近上限时，系统会整理早期对话；以下参数决定预留给新回复与近期对话的空间。">
      <div className="cfg-inset cfg-grid">
        <NumberField label="预留回复空间 (reserveTokens)" unit="tokens" placeholder="16384" value={compaction.reserveTokens} onChange={(n) => set({ ...kernel, compaction: updateField(compaction, "reserveTokens", n) })} />
        <NumberField label="保留近期上下文 (keepRecentTokens)" unit="tokens" placeholder="20000" value={compaction.keepRecentTokens} onChange={(n) => set({ ...kernel, compaction: updateField(compaction, "keepRecentTokens", n) })} />
      </div>
      <div className="cfg-inset cfg-stack cfg-border-top">
        <div className="cfg-subheading"><h3>按模型覆盖预算</h3><button className="btn" onClick={() => setAdding(!adding)} aria-expanded={adding}><Plus size={15} />添加模型预算</button></div>
        {adding && <BudgetPicker config={config} catalog={catalog} providerSecrets={providerSecrets} overrides={overrides} onAdd={key => {
          setOverrides({ ...overrides, [key]: {} })
          setAdding(false)
        }} />}
        {Object.entries(overrides).map(([key, budget]) => <div className="cfg-budget-row" key={key}>
          <div className="cfg-subheading"><strong className="mono">{key}</strong><Remove label={"移除预算 " + key} onClick={() => setOverrides(without(overrides, key))} /></div>
          <div className="cfg-grid"><NumberField label="预留回复空间 (reserveTokens)" unit="tokens" value={budget.reserveTokens} placeholder="继承全局预算" onChange={(n) => setBudget(key, "reserveTokens", n)} />
            <NumberField label="保留近期上下文 (keepRecentTokens)" unit="tokens" value={budget.keepRecentTokens} placeholder="继承全局预算" onChange={(n) => setBudget(key, "keepRecentTokens", n)} /></div>
        </div>)}
      </div>
    </Section>
  </div>
}

function BudgetPicker({ config, catalog, providerSecrets, overrides, onAdd }: {
  config: EditorProps["config"]; catalog: Catalog; providerSecrets?: Record<string, ProviderSecret>; overrides: Record<string, Budget>; onAdd: (key: string) => void
}) {
  const [key, setKey] = useState("")
  const models = providerChoices(config, config.model?.provider, providerSecrets, catalog).flatMap(provider =>
    providerModels(config, catalog, provider).map(model => ({ ...model, id: provider + "/" + model.id })))
  return <div className="cfg-inline-form"><Combobox label="预算模型" placeholder="选择或输入 provider/modelId"
    value={key} items={models} onChange={setKey} />
    <button className="btn" disabled={!/^[^/]+\/.+/.test(key) || Object.hasOwn(overrides, key)} onClick={() => onAdd(key)}>添加预算</button></div>
}
