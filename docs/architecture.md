# Sofia 架构设计（v1）

> 本文是实现依据。术语以根目录 [`GLOSSARY.md`](../GLOSSARY.md) 为准，关键取舍见 [`docs/adr/`](./adr/)。
> 依赖：`@earendil-works/pi-ai` 与 `@earendil-works/pi-agent-core` **1.5.x**（`@mariozechner/*` 已废弃，勿用）。

---

## 0. 目标与原则

Sofia 是一个**长期运行的个人陪伴 Agent**：一个人格、一条永不结束的 Timeline，同时活在多个 Channel（本地桌面 3D VRM 伴侣、Telegram……）里，像同一个人一样与 Owner 和其他 Contact 交流。

设计原则：

1. **如无必要，勿增实体。** 每个概念都必须有不可替代的职责。
2. **内核极简。** 内核只负责：Queue 与调度、Signal 渲染、Timeline 持久化、Agent Loop 封装、Compaction 的触发与记账、Hook 分发、按扩展收集投递。**内核没有任何"功能"**——人设、记忆、压缩策略、Channel、观测、管理界面全部是 Extension。
3. **所有扩展都通过 Extension 接入。** Channel 只是"注册了 Channel 的 Extension"。
4. **调用方定义接口形状。** 内核定义自己调用的 Hook、Channel 等接口，桌面客户端的 Panel 契约由 `@sofia/panel` 定义。
5. **稳定的放 Section，每次变的放 user 消息**（保护 prompt cache）。

---

## 1. 领域模型

```
                ┌──────────── Extension ────────────┐
                │  (Channel / persona / memory / …) │
                └──┬───────────┬───────────┬────────┘
       registerChannel   registerTool   registerSection
                   │           │            │
 平台消息 ─► Channel ─signal()─► Queue ─调度─► Run ─(Turn × N)─► Delivery ─► Channel ─► 平台
                                  ▲            │
                       internal Signal      写入
                      (heartbeat 等扩展)       ▼
                                         Timeline (timeline.db)
                                               │ 只读事件流
                                               ▼
                                         Trace (trace.db) ─► ext-trace 的 Panel
```

| 概念 | 一句话 | 归属 |
|---|---|---|
| Owner / Contact | Owner 只有一个；其他人是 Contact，按 Channel 区分 | Channel 判定 |
| Channel / Room | 接入方式 / 其中一个具体对话场所 | Extension |
| Signal | 需要她注意的一件事：Room 里的发言，或扩展产生的内部念头 | 内核定义结构 |
| Queue | Signal 等待被处理的地方（仅内存） | 内核 |
| Run / Turn | 一次连续的思考行动 / 其中一次模型回复+工具 | 内核（pi-agent-core） |
| Focus Room | Run 所关注的 Room，回复默认投递到这里；可为空 | 内核 |
| Delivery | 把回复投递到 Focus Room | 内核调用 Channel |
| Timeline | 唯一、永久、只追加的经历记录 | 内核 |
| Session | Timeline 上自 Owner 上次重新开始以来的一段，即工作上下文能看到的范围（ADR-0015） | 内核 |
| Section | 系统提示词中具名、少变的一段 | Extension 提供，内核拼装 |
| Recall | Run 开始时写入的"想起来的东西" | Extension 提供，内核写入 |
| Notice | 内核写入的旁白（Run 失败/中断） | 内核 |
| Compaction | 用摘要替换最旧的工作上下文 | 触发/记账在内核，摘要策略在 Extension |
| Trace | 可选的行为观测记录 | Extension |
| Panel | Extension 为桌面客户端提供的可选页面及其接口 | Extension 提供，桌面设置加载 |
| ModelRef | 按 provider 和模型 ID 指定模型，可选思考强度 | 配置 |

**关键约束（ADR-0001）**：同一时刻至多一个 Run；所有 Room 共享同一 Timeline。

---

## 2. 进程拓扑与仓库结构

### 2.1 进程

- **daemon**：单个常驻 Node 进程（≥ 24，使用内置 `node:sqlite`；22 上仍为 experimental），包含内核与全部 Extension。
- **单实例**：daemon 在 `SOFIA_HOME/daemon-lock.db` 持有独立的 SQLite 写锁，并发启动时只有一个进程能获取它。进程退出会释放写锁。`daemon.lock` 保留 PID 格式以兼容旧版本，启动时检查并接管已退出进程的残留 PID。
- **Electron 客户端**：独立进程，经 `ext-desktop` 的同一本地端口收发聊天消息、订阅事件、调用管理接口并加载 Panel 资源。见 [ADR-0012](adr/0012-unified-desktop-client.md)。

`ext-desktop` 对 Electron 而言，就如 Telegram 服务器对 `ext-telegram`——**Channel 扩展本身就是适配层**，不再加中间层。

### 2.2 monorepo（pnpm workspace，TypeScript）

```
packages/
  core/             内核：Queue、调度、渲染、Timeline、Agent 封装、Hook、SofiaAPI 类型
  daemon/           入口：读取配置、加载扩展（jiti）、监督重启、CLI
  panel/            Panel 契约、React 适配器、共享组件与样式
  ext-persona/      人设 Section、人设设定 Panel
  ext-compaction/   官方 LLM 摘要压缩
  ext-memory-md/    默认记忆（memory.md）
  ext-trace/        trace.db 的写入与查询、Trace 轨迹 Panel
  ext-usage/        usage.db 的写入与聚合查询、用量统计 Panel
  ext-heartbeat/    定时/空闲产生 internal Signal
  ext-telegram/     Telegram Channel
  ext-web/          DeepSeek 网页搜索与读取工具
  ext-desktop/      Desktop Channel、管理 HTTP 接口、事件 WebSocket、Panel 路由与静态文件
apps/
  desktop/          Electron 聊天窗口、设置、运行概览、Timeline 与扩展 Panel
```

v1 沿用各包的公开入口，不拆独立 `sdk` 包。扩展作者从 `@sofia/core` 引用内核接口，从 `@sofia/panel` 引用 Panel 契约类型。

### 2.3 数据目录（默认 `~/.sofia/`，可用 `SOFIA_HOME` 覆盖）

```
~/.sofia/
  config.json        配置（可在桌面设置中编辑）
  secrets.json       密钥（也可用同名环境变量）
  persona.md         人设（ext-persona）
  memory.md          记忆（ext-memory-md）
  timeline.db        Timeline（内核）
  trace.db           Trace（ext-trace，可随时删除）
  usage.db           LLM 用量与费用账本（ext-usage，独立于 Trace）
  daemon-lock.db     单实例写锁
  daemon.lock        正在运行的 daemon PID
  daemon.log         服务运行日志
  daemon.log.1       上一次轮转的日志
  ext/<name>/        各扩展私有数据目录（sofia.dataDir）
```

配置与代码分离，升级应用不影响数据。

`sofia start` 向 `daemon.log` 追加带本地时间的单行日志，记录服务启停、扩展状态和运行事件摘要。聊天正文、工具参数和返回值不进入事件摘要。写入文件和终端前会隐藏 URL 中的登录信息、认证头和常见凭证字段的值。每次追加前，若文件已达到 1 MiB（1,048,576 字节），便将它改名为 `daemon.log.1`，替换上一份备份。普通启动同时将日志写到标准错误。使用 `--terminal` 交互聊天时，仅警告和错误显示在终端，文件仍保留全部日志。

**生产与测试分开**：`~/.sofia/` 是 Owner 的正式数据。Timeline 是她永久的经历，对她说过的每句话都会留在上下文里，并在 Compaction 时进入摘要与 memory.md——测试语句同样如此。因此手动测试、冒烟、实验一律使用独立的数据目录：

```
SOFIA_HOME=~/.sofia-dev pnpm sofia start --terminal
```

`~/.sofia-dev/` 拥有自己的配置、密钥、人设与 Timeline，与 `~/.sofia/` 互不影响。想让她"从零开始"：停掉 daemon，删除对应目录下的 `timeline.db`（及 `memory.md`）。只想丢掉当前工作上下文（例如改完人设）时，发送 `/new` 开启新 Session 即可（§7.5），Timeline 与 memory.md 不变。自动化测试使用临时目录。

### 2.4 与 pi-agent-core 的关系

内核使用 pi-agent-core 的 **`Agent` 类**（不直接用底层 `agentLoop` / `runAgentLoop`），全部包在内核的一个模块里，其余代码不直接接触 `Agent`：

- 直接复用：`prompt` / `continue`（启动与溢出重试）、`steer` + `steeringMode: "all"`、`abort`、监听器按序 await（保证 `message_end` 落盘完成后才继续）、`isStreaming`。
- 构造参数：`streamFn`（内核包重试，§5.4）、`convertToLlm`（Signal 渲染，§3.2）、`transformContext`（`context` hook）、`beforeToolCall` / `afterToolCall`（`tool_call` / `tool_result` hook）、`finishTurn`（Turn 上限）、`prepareNextTurnWithContext`（Turn 间压缩；`Agent` 上的 `prepareNextTurn` 只收到 signal，拿不到上下文）。
- **`agent.state.messages` 只是当前 Run 的工作副本**；事实来源是 Timeline，每个 Run 开始时重建（§5.1）。
- 不使用 followUp 队列、`reset()`。调度器保证同一时刻只有一个 Run，因此不会触发 `prompt()` 在运行中被调用时抛出的异常。

---

## 3. Signal

### 3.1 结构（内核定义，ADR-0005）

```ts
interface RoomRef {
  channel: string          // "telegram"
  id: string               // 全局唯一，约定 "<channel>:<kind>:<platformId>"，如 "telegram:group:-100123"、"desktop:direct:main"
  label: string            // "群聊·摸鱼小队"
  kind: "direct" | "group"
}

interface Signal {
  id: string
  at: number               // epoch ms
  source:
    | { kind: "room"; room: RoomRef; sender: { id: string; name: string; isOwner: boolean } }
    | { kind: "internal"; from: string /* 扩展名 */; room?: RoomRef /* 可选目标 Room */ }
  priority: "high" | "normal" | "low"
  content: (TextContent | ImageContent)[]   // pi-ai 内容块，Channel 已把平台方言转换好
  notes?: string[]                          // 「回复了 小王："…"」「@了你」等附加说明
}
```

Channel 的职责：把平台消息**规范化**为 Signal——判定 `isOwner`（只能依据平台账号 ID，绝不依据显示名）、贴纸/表情/引用转成文字说明、图片下载成 image block、打优先级。

默认优先级约定（由 Channel 实现，非内核规则）：Owner 的私聊 `high`，群聊 `normal`；internal Signal 固定 `low`。

### 3.2 渲染（内核唯一渲染器）

`convertToLlm` 将 Room Signal 渲染为以下格式。图片块原样随附。

```
[{room.label} · {YYYY-MM-DD HH:mm ±HH:mm}] {发言人}：{text}
  （{notes 逐条}）
```

Room 和 internal Signal 的时间都按 Sofia 所在的本地时区显示，末尾的偏移量取自事件发生时。例如，洛杉矶秋季回拨时，两次 `01:30` 分别显示为 `01:30 -07:00` 和 `01:30 -08:00`。内核 Section 提供 IANA 时区名（如 `America/Los_Angeles`），夏令时切换时该名称保持稳定，提示词前缀可继续复用。

内核先将 `sender.name` 中的换行替换为空格，再根据 `sender.isOwner` 渲染发言人：

- Owner 的显示名为空或恰为 `Owner` 时，发言人只显示 `[Owner]`。其他显示名后加空格和标记，如 `阿洋 [Owner]`。
- Contact 使用显示名，其中的 `[Owner]` 一律替换为 `(Owner)`。匹配时忽略大小写和方括号内两侧的空白，如 `小王 [ oWnEr ]` 会显示为 `小王 (Owner)`。

```
[私聊·阿洋 · 2026-11-10 23:40 +08:00] 阿洋 [Owner]：明天去爬山吗
[桌面 · 2026-11-10 23:41 +08:00] [Owner]：在吗
```

internal Signal 渲染为：

```
<internal from="heartbeat" at="2026-11-10 21:00 +08:00">…</internal>
```

---

## 4. 调度

### 4.1 Queue 与防抖

内核为每个"桶"维护待处理 Signal：

- room Signal 的桶 = 其 `room.id`；
- 带目标 Room 的 internal Signal 进入该 Room 的桶；
- 无目标的 internal Signal 进入共享桶 `internal`。

收到 Signal（经 `signal` hook 后）：

1. **若当前 Run 的 Focus Room 就是该 Room，且没有待开启的新 Session（§7.5）** → 立即 `agent.steer(signal)`（`steeringMode: "all"`），pi-agent-core 会在当前 Turn 的工具批次全部完成、`turn_end` 后、下一次 LLM 请求前注入。**不走防抖**。
2. 否则放入桶，重置该桶的防抖计时器（时长 = Channel 的 `debounceMs`，默认 1500；internal 桶为 0）。计时器到期 → 桶变为**就绪**。另有最长等待（Channel 的 `maxWaitMs`，默认 5000）：从桶里第一条 Signal 到达起算，到时无论是否仍有新消息都变为就绪，防止群里连续刷屏导致永不就绪。

### 4.2 选择下一个 Run

内核空闲时，从就绪桶中选：优先级最高者（桶优先级 = 其中 Signal 的最高优先级）；同级取最早 Signal 的 `at` 最早者。**一次取走该桶全部 Signal** 开启一个 Run（合并处理）。

调度决策（候选、选择理由）作为事件发到事件流，供 Trace 记录。

### 4.3 不抢占与 Turn 上限

- 运行中的 Run 不会因更高优先级的 Signal 被打断；其余桶等待。
- 可选的单个 Run Turn 上限 `maxTurnsPerRun`（**默认不限制**；用于无人看管时防止工具循环挡住其他 Room，手动停止见 §5.5），通过 `finishTurn` 返回 `{action:"end"}` 实现。配置后触顶时按失败处理：写 notice「（你在 [{room.label}] 的这次处理步骤太多，被强制停下了）」，并调用 `channel.onRunError`，与 §5.4 对齐。

### 4.4 Run 结束时的残留

`agent_end` 后若 `agent.hasQueuedMessages()`（steer 在最后一次轮询之后才到达），内核先 `peekQueuedMessages()` 取得副本，再 `clearSteeringQueue()`（它只清空、不返回），其中的 Signal 放回该 Room 桶首并立即标记就绪，再进入调度。内核不使用 followUp 队列。

---

## 5. Run 生命周期

```
选中桶 ──► 从 Timeline 重建上下文 ──► 准备本轮 Section、工具和 Recall
   ──► 连同新 Signal 检查压缩阈值 ──► 必要时压缩历史、刷新 Section 补丁
   ──► agent.prompt([system 补丁?, recall?, …signals]) ──► 初始消息依次落盘
        └─ Turn: LLM 流式 → message_end(assistant) → Delivery
                 → 工具执行(tool_call/tool_result hook) → turn_end hook
                 → steer 注入? → prepareNextTurn(compaction 检查) → 下一 Turn …
   ──► agent_end ──► run_end hook ──► 残留处理 ──► 调度下一个
```

### 5.1 Run 开始

**Timeline 写入规则**：
- **Run 进行中**，交给 loop 的消息均经 `message_end` 落盘，包括 system 补丁、Signal、Recall、Notice、assistant 和工具结果。loop 会根据本轮可用工具核对 system 消息中的工具增删。发生压缩时，由内核直接写入 `compaction` 条目和随后的全量 system 检查点（§7.3）。
- **Run 之间**，内核可直接追加条目（`notice`、Run 开始前的 `compaction` 与检查点）——因为每个 Run 开始都会从 Timeline 重建上下文。Run 进行中产生的 notice 先由内核攒着：loop 本来就要进入下一个 Turn 时，经 `prepareNextTurnWithContext` 返回的 `messages` 注入（下个 Turn 前可见，随 `message_end` 落盘）；否则在 Run 结束时直接写入 Timeline。**不用 `agent.steer()`**——steer 会让本该结束的 Run 多跑一个 Turn。
- `runs` 表由内核直接维护。

步骤：

1. 在 `runs` 表记录 `{id, focusRoom, startedAt}`。
2. 从 Timeline 重建本轮历史（§7.3），从注册表读取本轮可用工具。
3. 取本轮 Section（`reason: "run"`），将 Section 和工具声明与历史中的 system 状态比较，生成需要的补丁。触发一次 `run_start`，收集各扩展返回的 Recall。
4. 将历史、本轮 system 补丁、Recall 和新 Signal 一起估算。超过阈值时，对 Timeline 中的历史执行 Compaction。成功后基于新检查点重新计算本轮补丁，使压缩期间更新的内容生效。
5. 把最终的历史装入 `agent.state.messages`，调用 `agent.prompt([system补丁?, recall?, ...signals])`。使用第 3 步取得的 Recall 和原始 Signal，各条消息经 `message_end` 写入一次。

Focus Room：room 桶 → 该 Room；带目标的 internal → 目标 Room；`internal` 桶 → 无。

### 5.2 Delivery（ADR-0004）

挂在 pi-agent-core 的 `message_end`（assistant）上：

1. 拼接该消息全部 `text` 块（`thinking` 永不投递）。
2. `trim()` 后若为 Silence Token → 不投递。判定：去掉首尾空白与方括号、忽略大小写后等于 `NO_REPLY`（即 `[[NO_REPLY]]`、`[NO_REPLY]`、`NO_REPLY` 均可）。只在**整条文本**等于时生效。
3. 空文本不投递；无 Focus Room 不投递；`stopReason` 为 `error` / `aborted` 的消息不投递（它们不进入重建的上下文，§7.3，投递了她就不记得自己说过）。已经 `onDelta` 出去的半截文字由 Channel 在 `onRunError` 或自己的停止逻辑里收尾。
4. 触发 `deliver` hook（可改文本或取消）。
5. **不 await** 地调用 `channel.deliver(room, text)`（pi-agent-core 会 await 监听器，阻塞会卡住 Loop）。同一 Room 的投递串成一条 Promise 链，保证先说的先到。短暂失败由 Channel 在 `deliver` 内自行退避重试；`deliver` 最终 reject 视为持续失败，按 §5.4 的错误上报原则处理。
6. 流式：若 Channel 实现 `onDelta`，内核在 `message_update` 上转发文本增量（仍以 `deliver` 的最终文本为准）。**扣留规则**：只要已累积文本去掉前导空白后仍可能是 Silence Token 的前缀（如 `[`、`[[NO`），就先扣住不发；一旦不可能是，再把扣住的部分一并推出。

显式 `{channel}_send` 工具与自动投递并存，内核不做去重——由模型自己决定是否还要说话。

### 5.3 Run 结束

- 更新 `runs` 表 `{endedAt, status: "ok" | "error" | "aborted"}`（第四种 `interrupted` 只在启动恢复时标记，§7.4）。
- 触发 `run_end({ run, entries, error? })`（通知；扩展如需耗时处理应异步执行，不阻塞调度）。

### 5.4 失败

- pi-agent-core 没有 Run 级重试（provider SDK 只有默认少量重试）。内核包一层 `streamFn` 做退避重试（默认 3 次），用 pi-ai `utils/retry` 的 `isRetryableAssistantError` 判断可重试、`retryDelayMs` 计算退避。不直接用 `retryAssistantCall`：它的入参是返回完整消息的 `() => Promise<AssistantMessage>`，套在流上会丢掉增量。
- **重试只发生在尚未产生任何内容事件之前**（首个 `text_delta` / `thinking_delta` / `toolcall_start` 之前出错，如连接失败、429、5xx）。一旦已有增量推出（可能已经 `onDelta` 到 Channel），就不重试，错误透传、Run 以 `error` 结束——避免同一段话被重复推送。
- 仍失败则 Run 以 `error` 结束。
- 已消费的 Signal **不重新入队**（避免重复回复）。
- Timeline 追加 `notice`：「（你刚才因为 {原因} 没能回应 [{room.label}] 的消息）」。
- 有 Focus Room 时调用 `channel.onRunError?.(room, error)`，由 Channel 决定如何告知（Telegram 回一句、desktop 显示错误态）。internal Run 失败可在服务日志和 Trace 中查看。
- Extension hook 抛异常：记录事件、跳过该 handler，不影响 Run。
- **错误上报原则**：只把"她以为成功、实际失败"的事告诉她。工具失败由工具结果自带。扩展/hook 错误记入服务日志和 Trace。自动投递持续失败时写 notice「（你刚才发往 [{room.label}] 的消息没有发出去）」——当前 Run 还要进入下一个 Turn 则随之注入（下个 Turn 前可见），否则在 Run 结束时写入 Timeline，没有 Run 时直接写入。**不为此唤醒新 Run，也不为此催生额外的 Turn**（避免对已故障的 Channel 反复重发）。
- **hook 超时**：所有被 await 的 hook 都有超时（默认 10s，`before_compact` / `compacted` 默认 120s，`kernel.hookTimeoutMs` 可配）；超时视为无返回值，记 `hook{error:"timeout"}`。防止一个卡住的扩展卡死唯一的 Run。

### 5.5 中止

- 任何扩展均可调用 `sofia.abortRun()`。桌面客户端的聊天窗口和桌面设置的「运行概览」都提供停止按钮，Owner 也可在 Telegram 发送 `/stop`。
- 内核调用 `agent.abort()`：未执行的工具得到中止结果，最后的 assistant 消息 `stopReason: "aborted"`（重建时被过滤，§7.3）。
- `runs.status = "aborted"`；Run 结束后写 notice：「（Owner 打断了你）」。已消费的 Signal 不重新入队；Run 期间 steer 残留同样丢弃（不走 §4.4 回队）。注意：已在 Turn 之间被 loop 取走注入的 steer Signal 已落盘在 Timeline 里，只是没得到回应——这是可接受的（Owner 喊了停），下个 Run 她能在上下文里看到它们。
- 在工具执行期间中止时，之前那条正常 assistant 消息里可能留下没有结果的工具调用；pi-ai 在发送前会自动补 `No result provided` 结果，内核不额外处理。

---

## 6. 系统提示词、Section 与工具

### 6.1 机制

pi-ai 1.5 把系统提示词存为 Timeline 中的 `SystemMessage`：第一条为全量，之后每次变更都在当前位置追加一条**差异补丁**（`sections: {name: string | null}`、`toolsAdded`、`toolsRemoved`）。支持中途 system 消息的模型原位保留补丁（前缀缓存不失效）；不支持的由 pi-ai 合并到开头。

### 6.2 规则

**很少变的放 Section；每个 Run 都变的放 user 消息。**

| 放 Section | 放 user 消息 |
|---|---|
| 内核规则、人设、memory.md、各 Channel 说明与 Owner 所在的 Room 列表、桌面 Avatar 可用 Cue 维度 | Signal（含动态本体感觉 notes）、Recall、当前时间、Notice |

### 6.3 Section provider

```ts
sofia.registerSection(name, (ctx: { reason: "run" | "rebuild" }) => string | null)
```

- `reason: "run"`：每个 Run 开始时调用；`"rebuild"`：启动与 Compaction 重建上下文时调用。
- 返回 `null` 表示移除该 Section。名字须匹配 `/^[a-z][a-z0-9_:-]*$/`。
- 顺序：内核 `kernel` Section 最前，其余按扩展在 `config.json` 中的顺序、同扩展内按注册顺序。
- 内核唯一内置 Section `kernel`：说明消息格式（Room、时间、发言人的 `[Owner]` 标记）、自动投递语义与 Silence Token 用法。这是内核语义本身的一部分，不属于"功能"。

### 6.4 工具注册表

- **命名空间**：扩展注册时只写动作名（如 `send`），内核自动加前缀 `{扩展名}_`，模型看到的是全名（`telegram_send`）。全名须匹配 provider 限制 `^[a-zA-Z0-9_-]{1,64}$`，不合法则拒绝注册并记 `ext_error`。
- **冲突**：不同扩展的工具因前缀天然不重名；同一扩展重复注册同名工具 → 替换旧的。扩展名的唯一性在加载时保证（§8.1）。不支持跨扩展替换工具。
- `sofia.registerTool(tool)` 返回 `{ name: 全名, unregister() }`；扩展在 Section 中提及自己的工具时用这个全名。任何时候可注册/注销（如 ext-desktop 在客户端连上时注册 `desktop_act` 具身工具，断开时注销）。
- **只在 Run 开始时生效**：内核在 Run 开始设置 `agent.state.tools`，loop 自动把差异声明为 `toolsAdded/toolsRemoved` system 消息并经 `message_end` 落盘；Run 进行中工具集不变。
- 工具**不随 Focus Room 变化**：她在群里也能用 `telegram_send` 私聊 Owner。
- 工具类型即 pi-agent-core 的 `AgentTool`（参数为 JSON Schema，推荐 `@earendil-works/pi-schema` 构建）。
- 约定：每个 Channel 扩展注册 `send(room, text, …)` 工具（模型看到 `{扩展名}_send`），并在 `channel:{id}` Section 中列出 Owner 所在的 Room 与常用 Room。

---

## 7. Timeline 与 Compaction

### 7.1 存储（ADR-0003）

`timeline.db`，SQLite WAL，`node:sqlite`：

```sql
CREATE TABLE entries (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  id      TEXT NOT NULL UNIQUE,
  at      INTEGER NOT NULL,
  type    TEXT NOT NULL,       -- 见 7.2
  run_id  TEXT,
  room    TEXT,                -- RoomRef.id
  data    TEXT NOT NULL        -- JSON：AgentMessage 或扩展数据
);
CREATE INDEX entries_run  ON entries(run_id);
CREATE INDEX entries_room ON entries(room, at);

CREATE TABLE runs (
  id TEXT PRIMARY KEY, focus_room TEXT, started_at INTEGER NOT NULL,
  ended_at INTEGER, status TEXT          -- ok | error | aborted | interrupted
);
```

只追加；从不原地改写 `entries`。备份用 SQLite 在线备份；`sofia export` 导出 JSONL。

### 7.2 条目类型

| type | 发给 LLM | 说明 |
|---|---|---|
| `system` | 是 | 全量提示词或补丁（sections / 工具增删） |
| `signal` | 是 → user | `data` 为 Signal |
| `recall` | 是 → user | `data: { from: string; items: string[] }` |
| `assistant` | 是 | pi 原生 |
| `toolResult` | 是 | pi 原生 |
| `notice` | 是 → user | 渲染为 `<notice>…</notice>` |
| `compaction` | 摘要发出 | `{ summary, firstKeptSeq, tokensBefore }` |
| `session` | 否 | `{ reason? }`；新 Session 的起点（§7.5） |

`signal` / `recall` / `notice` 通过 pi-agent-core 的 `CustomAgentMessages` 声明合并成为自定义消息；`convertToLlm` 把它们转为 user 消息，并**合并相邻的 user 消息**（故 recall 与本次 Signal 自然合为一条，失败 Notice 与下一 Run 的 Signal 也不会出现连续 user 消息）。

Recall 渲染：

```
<recall>
你想起了这些：
- …
</recall>
```

### 7.3 Compaction（触发与记账在内核，摘要在扩展）

- **检查点**：Run 开始前、`prepareNextTurn`（Turn 之间）、上下文溢出错误后。
- **Turn 间压缩**：`compaction` 条目与全量 system 检查点都由内核直接写入，`prepareNextTurnWithContext` 返回从 Timeline 重建后的 `context`。检查点不能放进返回的 `messages`：pi-ai 只把开头那条 system 当全量，之后的一律按补丁重放，追加在末尾的"全量"会被当成补丁。Run 进行中工具集不变，检查点沿用本 Run 的工具集，与 loop 会声明的一致。该 context 只在当次 loop 有效，下个 Run 开始从 Timeline 重建（§5.1）。
- **溢出恢复**：溢出在 pi-agent-core 中是硬退出，出错的 assistant 消息已落盘。内核用 `isContextOverflow(msg, contextWindow)` 判定（自定义代理识别不到时按普通错误处理）→ 强制压缩 → 重建 `state.messages` → `agent.continue()` 重试一次，仍属同一个 Run。重建结果不含那条出错的 assistant（见下文重建规则），因此末尾必为 user 或 toolResult——`continue()` 在末尾是 assistant 时会抛异常。第一次 `agent_end` 不算 Run 结束：内核在其中判定溢出并发起重试，只有重试的 `agent_end`（或判定不重试时）才进入 §5.3 的 Run 结束流程，`run_end` 只触发一次。
- **触发**：上下文估算用量超过 `contextWindow − reserveTokens` 时尝试压缩。窗口和两个 token 预算均按主对话模型确定（§9.1）。首轮检查包含待发送的本轮消息，压缩事件的 `tokensBefore`、`tokensAfter` 则描述 Timeline 工作上下文在压缩前后的大小。
- **用量估算**：从最近一次压缩之后的主模型回复中取最后一次有效 usage（成功且用量大于零），加上该回复之后新增消息的估算。首次压缩前可以使用整段历史中的有效 usage。压缩后还没有有效 usage 时，逐条估算当前上下文，包括全量 system 检查点、摘要和保留的近期原文。文本按中日韩字符每字 1 token、其余每 4 字符 1 token 估算。Run 内继续、下一个 Run 和重启重建都按 Timeline 中最新的压缩或 Session 起点区分新旧回复。阈值判断和压缩事件的 `tokensBefore`、`tokensAfter` 对各自的消息列表使用同一估算规则。
- **切点**：从末尾向前累加至 `keepRecentTokens`（默认 20000），优先按 Run 边界切分。最后一个 Run 自身超过预算时可按 Turn 切分。仍在运行的 Run 至少保留最近一次成功的 assistant 回复、配套的全部工具结果和之后的新输入。尚无成功回复时保留本 Run 的整批输入。即使保留量为零也遵循此规则。没有可切除的历史时，溢出恢复保留原始输入，以本次模型错误结束 Run。
- **摘要**：触发 `before_compact({ entries, previousSummary, tokensBefore, signal })`，按扩展顺序，第一个返回 `{ summary }` 的生效；返回 `{ cancel: true }` 则本次不压缩。
- **无压缩扩展时的兜底**：没有扩展提供新摘要时，沿用 `previousSummary`，仅可丢弃已结束 Run 的历史，当前 Run 的请求和工具结果保留原文。
- **摘要失败**：摘要扩展报错或超时后，后续扩展仍可提供摘要。若最终失败，内核发出 `compaction{ok:false,error}`，保留当前工作上下文，下次达到阈值时再尝试。溢出恢复只尝试一次压缩加重试，再失败则 Run 以 `error` 结束（走 §5.4）。
- **写入**：追加 `compaction` 条目 → 触发 `compacted({ entries（被压缩掉的条目）, summary })`，内核 await 全部 handler（与扩展顺序无关）→ 调用所有 Section provider（`reason: "rebuild"`）追加一条**全量** `system` 检查点。因此 `compacted` 中更新的内容（如 memory.md）在 rebuild 时立即生效。
- **主动触发**：`sofia.compact(reason?)` 设置一个"待压缩"标记。空闲时立即执行；有 Run 时在该 Run 结束后、下一个 Run 开始前执行。压缩执行期间视同占用"唯一思考流"，调度器等待其完成。待开启新 Session 时丢弃待压缩标记（§7.5）。主动触发不看阈值，但切点规则相同；`before_compact` 的 `reason` 为 `"manual"`（自动为 `"threshold"` / `"overflow"`）。桌面设置的「立即压缩」按钮调用此方法，扩展也可在夜间空闲时提前请求压缩。
- **重建上下文**：最近的 `session` 比最近的 `compaction` 更新时按 §7.5 重建；否则 = 检查点 system → `<summary>` user → `firstKeptSeq` 之后、compaction 条目之前的非 system 条目 → compaction 之后的全部条目；其中 `stopReason` 为 `error` / `aborted` 的 assistant 条目一律剔除。
- **error / aborted 条目**：`stopReason` 为 `error` / `aborted` 的 assistant 条目保留在 Timeline 中，但**不进入重建结果**（工作副本里不存在，token 估算自然不计入）。Run 进行中刚产生、尚在工作副本里的那一条，发送时由 pi-ai 的 `transformMessages` 自动跳过。

### 7.4 启动恢复

1. 找到最近的 `compaction` 或 `session`（取较新者，都没有则从头），按 7.3 / 7.5 规则重建上下文；调用 Section provider（`"rebuild"`）与工具注册表 diff，有变化追加补丁。
2. `runs` 中 `ended_at IS NULL` 的记录标为 `interrupted`，并追加 `notice`：「（你刚才被中断了）」。已写入内容保留，不重放。
3. Queue 只在内存中，**崩溃或重启时排队中的 Signal 会丢失**，这是有意接受的风险（崩溃少见、积压通常很少）。Channel 不做补回。

### 7.5 Session（ADR-0015）

Session 是 Timeline 上的一个线性起点，不是分支：Timeline 仍是唯一、永久、只追加的，开启新 Session 只改变工作上下文从哪里开始。

- **触发**：只由 Owner 手动发起。各 Channel 把 Owner 的 `/new` 转为 `sofia.newSession(reason)`，该消息不产生 Signal；Contact 发的 `/new` 按普通消息处理。桌面客户端另有按钮（§10.5、§10.8）。`reason` 写成「入口 + 方式」，如 `desktop /new`、`desktop button`、`overview`、`telegram /new`、`terminal /new`，记入 `session` 条目和事件。内核从不自动开启 Session。
- **调度**：与 `compact()` 相同，设置"待开启 Session"标记：空闲时立即执行；有 Run 时在该 Run 结束后、下一个 Run 开始前执行，执行期间占用唯一思考流。调度器先处理它，并丢弃同时存在的待压缩标记。标记存在期间，同 Room 的新 Signal 不再 steer 进当前 Run，而是正常入队（§4.1），从而落在新 Session 里。
- **写入**：追加 `session` 条目 → 调用所有 Section provider（`reason: "rebuild"`）追加一条**全量** `system` 检查点 → 发出 `session` 事件。新的人设、memory.md 等因此在新 Session 的第一条 system 中生效。如果工作上下文里只有 system（例如连发两次 `/new`；只剩压缩摘要时不算），则不写入，事件带 `skipped: true`。
- **重建上下文** = `session` 之后的检查点 system → 之后的全部条目（同样剔除 error / aborted 的 assistant）。不带 `<summary>`，也不保留旧的近期原文。之后的 Compaction 只作用于当前 Session 内的条目。
- **不带入任何旧内容**：内核没有为此提供 hook，也不写 Notice，她不会被告知开启了新 Session。需要跨 Session 延续（记忆整理、交接简报、检索旧对话）的，由扩展通过 `sofia.timeline.query`、Section 或 Recall 实现。
- 新 Session 是全局的：所有 Room 的工作上下文一起重新开始。

---

## 8. Extension API

### 8.1 定义扩展

```ts
import { defineExtension } from "@sofia/core"

export default defineExtension({
  name: "telegram",
  configSchema: { /* JSON Schema，内核校验，桌面设置据此自动生成表单 */ },
  async setup(sofia) { /* 注册；连接等副作用放到 start 事件 */ },
})
```

`name` 是扩展的短名，用作工具前缀、`dataDir` 目录名和事件来源。要求：匹配 `/^[a-z][a-z0-9-]{0,23}$/`，全局唯一。加载时若与已加载扩展同名，视为配置错误：后者不加载，记 `ext_error` 并在桌面设置中显示。

### 8.2 SofiaAPI

```ts
interface Contributions {}   // 读取方通过 TypeScript 声明合并定义各 kind 的值类型

interface SofiaAPI<Config = unknown> {
  readonly name: string
  readonly config: Config                    // 已按 configSchema 校验
  readonly home: string                      // 数据目录（SOFIA_HOME），persona.md / memory.md 等共享文件所在
  readonly dataDir: string                   // ~/.sofia/ext/<name>/
  readonly log: Logger                       // 写入事件流
  secret(name: string): string | undefined   // secrets.json 中 secrets 的键或同名环境变量

  on<E extends HookName>(event: E, handler: HookHandler<E>): () => void
  readonly events: { subscribe(fn: (e: SofiaEvent) => void): () => void }  // 只读事件流

  contribute<K extends keyof Contributions>(kind: K, value: Contributions[K]): void
  registerChannel(def: ChannelDef): void
  registerTool(tool: AgentTool<any>): { name: string; unregister(): void }   // name 为加前缀后的全名
  registerSection(name: string, provider: SectionProvider): () => void

  signal(input: Omit<Signal, "id" | "at"> & Partial<Pick<Signal, "id" | "at">>): void
  complete(context: Context, opts?: SimpleStreamOptions & { model?: ModelRef }): Promise<AssistantMessage>

  readonly timeline: { query(q: { since?: number; until?: number; room?: string; runId?: string;
                                  types?: string[]; limit?: number }): TimelineEntry[] }   // limit 取最近的 N 条，结果仍按时间正序
  currentRun(): { id: string; focusRoom?: RoomRef } | undefined
  abortRun(reason?: string): void           // 中止当前 Run；无 Run 时无操作
  compact(reason?: string): void            // 请求压缩：空闲时立即执行，否则在当前 Run 结束后执行
  newSession(reason?: string): void         // 请求开启新 Session（§7.5）：调度同 compact

  readonly host: {                           // 供 ext-desktop 等扩展使用的进程内管理接口
    extensions(): ExtensionInfo[]            // 名称、状态、schema、配置
    contributions<K extends keyof Contributions>(kind: K): { ext: string; value: Contributions[K] }[]
    readConfig(): SofiaConfig
    writeConfig(c: SofiaConfig): void        // 校验后写 config.json
    restart(): void                          // 整体重启（v1 不做单扩展热重载）
  }
}

interface ChannelDef {                                  // Channel id = 扩展名；一个扩展至多注册一个 Channel
  debounceMs?: number                                   // 默认 1500
  maxWaitMs?: number                                    // 防抖最长等待，默认 5000
  deliver(room: RoomRef, text: string): Promise<void>
  onDelta?(room: RoomRef, delta: string): void
  onRunError?(room: RoomRef, error: Error): void
}
```

扩展在 `setup` 阶段投递，同一扩展对同一 kind 的最后一次投递生效。所有扩展完成 `setup` 后，内核在 system 状态对齐与 `start` hook 之前封存投递。此后调用 `contribute` 会触发 `ext_error`，已收集的值保持不变。

内核按每条扩展加载记录保存投递，值的校验交给读取方。`host.contributions(kind)` 只返回状态为 `loaded` 的记录，按配置顺序排列，再接 Daemon 追加的 `extraExtensions`。重启会重新收集。未启用 `ext-desktop` 时，其他扩展仍可正常投递并独立运行。

### 8.3 Hook 清单

按扩展加载顺序执行；"返回值"列为空者仅通知。

| 事件 | 时机 | payload | 返回值 |
|---|---|---|---|
| `start` | daemon 启动、首个 Run 前 | — | — |
| `shutdown` | daemon 退出前 | `{ reason }` | — |
| `signal` | Signal 入 Queue 前 | `Signal` | `Signal`（修改）或 `{ drop: true }`；链式 |
| `run_start` | Run 开始、写入 Signal 前 | `{ run, signals }` | `{ recall?: string[] }`；各扩展结果合并 |
| `context` | 每次 LLM 请求前 | `{ messages }`（副本） | `{ messages }`；链式，**不写入 Timeline** |
| `tool_call` | 工具执行前 | `{ toolName, args, run }` | `{ block?: true; reason? }` |
| `tool_result` | 工具执行后 | `{ toolName, args, result, isError }` | 部分替换 `{ content?, details?, isError? }` |
| `turn_end` | 每个 Turn 结束 | `{ run, message, toolResults }` | — |
| `run_end` | Run 结束 | `{ run, entries, error? }` | — |
| `before_compact` | 压缩触发 | `{ entries, previousSummary, tokensBefore, reason, signal }` | `{ summary }` 或 `{ cancel: true }`；首个生效 |
| `compacted` | compaction 条目写入后、rebuild 前 | `{ entries, summary }` | —（内核 await，全部扩展都收到） |
| `deliver` | 自动投递前 | `{ room, text }` | `{ text }` 或 `{ cancel: true }` |

hook 映射到 pi-agent-core：`context` → `transformContext`；`tool_call`/`tool_result` → `beforeToolCall`/`afterToolCall`；Turn 上限 → `finishTurn`；Turn 间压缩 → `prepareNextTurnWithContext`。

### 8.4 只读事件流

pi-agent-core 的原始事件（`agent_start` `turn_start` `turn_end` `message_start` `message_update` `message_end` `tool_execution_start` `tool_execution_end` …）**原样**进入事件流，内核只在上面补 `at`、`runId`、`turn`（Run 内第几个 Turn）；内核事件（含 `hook`）同样带 `runId` / `turn`；内核自己的事件只描述 pi 不知道的事，两者不重名。订阅者异常不影响主流程。

**hook 与事件的分工**：需要返回值、或内核必须等它完成才能继续的，做成 hook（如 `before_compact`、`compacted`）；只需知道"发生了什么"的，只放事件流（如压缩失败、投递结果、调度决策）。事件流订阅者也可以做异步副作用（如通知 Owner），只是不能影响主流程。内核事件：

`signal_received` `signal_dropped` `bucket_ready` `run_scheduled{candidates, chosen, reason}` `steered` `run_start` `run_end` `llm_request{ext?, model, tokens, cost, ms?, stopReason?}` `llm_retry{attempt, delayMs, error}` `delivery{ok, error?}` `section_patch` `tools_patch` `compaction{reason, ok, tokensBefore, tokensAfter?, by?, error?}` `session{reason?, skipped?}` `hook{ext, event, ms, error?}` `ext_error`

扩展通过 `sofia.complete` 发起请求时，`llm_request.ext` 记录调用扩展的名称。主对话请求省略该字段。

---

## 9. 配置

### 9.1 `config.json`

桌面客户端初始化时，如果数据目录中缺少 `config.json`，`@sofia/daemon` 会创建默认配置，不预选主对话模型。保存配置时可以省略顶层 `model`，但会校验已填写的所有模型引用（`ModelRef`），包括主模型和已启用扩展中的引用。启动 Daemon 或运行 `sofia check` 时必须配置顶层 `model`。下例已选好主对话模型。

```json
{
  "providers": {
    "anthropic": {},
    "my-proxy":  {
      "api": "openai-completions", "baseUrl": "https://example.com/v1",
      "models": [ { "id": "deepseek-chat", "contextWindow": 128000, "maxTokens": 8192 } ]
    }
  },
  "model": { "provider": "anthropic", "id": "claude-sonnet-4-6", "thinking": "low" },
  "kernel": {
    "maxTurnsPerRun": null,
    "compaction": {
      "reserveTokens": 16384,
      "keepRecentTokens": 20000,
      "modelOverrides": { "anthropic/claude-sonnet-4-6": { "reserveTokens": 125000 } }
    }
  },
  "extensions": [
    { "use": "@sofia/ext-persona" },
    { "use": "@sofia/ext-memory-md", "config": { "budgetTokens": 1500, "model": { "provider": "my-proxy", "id": "deepseek-chat" } } },
    { "use": "@sofia/ext-compaction" },
    { "use": "@sofia/ext-telegram", "config": { "ownerUserId": 123456 } },
    { "use": "@sofia/ext-web" },
    { "use": "@sofia/ext-desktop",  "config": { "port": 47822 } },
    { "use": "@sofia/ext-heartbeat", "config": { "idleHours": 6, "cron": ["0 9 * * *"] } },
    { "use": "@sofia/ext-trace" },
    { "use": "./my-local-ext.ts", "enabled": false }
  ]
}
```

- **provider**：内置名直接沿用 pi-ai 的定义；自定义项（含 `api`、`baseUrl`）用 pi-ai `createProvider` 注册。每个供应商独立对应一把 API Key，按供应商 ID 存放在 `secrets.json` 的 `providers` 中；内置供应商未存文件密钥时自动回退到 pi-ai 支持的同名系统环境变量，自定义供应商省略密钥时可连接本地免鉴权服务。
- **模型元数据**：内置 provider 不写 `models`，`contextWindow` / `maxTokens` 用 pi-ai 自带的值；自定义 provider **必须**写 `models`，每项必须有 `id`、`contextWindow`、`maxTokens`（原样传给 `createProvider`，示例中的数字仅为占位）。引用的模型必须存在于该 provider 的目录中。
- **model** 是主对话和扩展共用的默认模型，由 `provider`、`id` 和可选的 `thinking`（`minimal`、`low`、`medium` 或 `high`）组成。扩展可以通过自己的 `config.model` 单独指定模型，思考强度也取自该引用。
- **压缩预算**按 `kernel.compaction.modelOverrides` 中精确匹配的 `provider/modelId` 读取。`reserveTokens` 和 `keepRecentTokens` 分别取该模型的值、全局压缩配置、内置默认值（依次优先，默认值分别为 16384、20000）。例如，窗口为 1,000,000 的模型只覆盖 `reserveTokens: 125000` 时，估算用量超过 875,000 才触发压缩，近期原文仍使用全局保留量。手动压缩和溢出恢复也按当时主模型的保留量选切点。
- **extensions**：有序数组，顺序决定 hook 执行顺序与 Section 顺序。`use` 为包名或本地路径（jiti 加载，TS 免编译）。禁用时只读取扩展名称和配置 schema，不调用 `setup`。加载失败：记录、跳过，daemon 继续。

### 9.2 `secrets.json`

```json
{
  "providers": { "anthropic": "…", "my-proxy": "…" },
  "secrets": { "TELEGRAM_BOT_TOKEN": "…" }
}
```

- `providers` 按供应商 ID 一一存放模型供应商的 API Key，不与扩展密钥混用。
- `secrets` 存放扩展通过 `sofia.secret(name)` 读取的命名密钥（未设置时回退到同名环境变量）。
- 桌面设置从已配置扩展的 `xSofia: "secret-ref"` 字段发现密钥名，优先使用配置值，其次使用 schema 默认值。可在扩展表单中修改密钥名，并查看状态、保存或移除对应的文件密钥。

---

## 10. 官方扩展

### 10.1 ext-persona

注册 `persona` Section，每次调用都读取人设文件，内容不变则无补丁。人设包含群聊和跨 Room 的隐私约定。标准提示词和视觉设定见[人设文档](persona.md)。

- 配置 `file`（默认 `persona.md`，相对数据目录）指定人设文件；准备多份人设（如 `personas/a.md`、`personas/b.md`）时改这一项即可切换，重启生效。直接改文件内容则在下一个 Run 生效。
- ext-persona 通过 Panel 提供「人设设定」页面和 `GET /api/ext/persona/file`、`PUT /api/ext/persona/file`。页面与 Section 使用同一份启动配置。接口只允许读写数据目录内的人设文件，拒绝指向密钥文件及其临时文件的路径，保存时原子替换文件。
- 切换的只是 `persona` Section：Timeline 与 memory.md 不变（ADR-0001，一个人格一条 Timeline），她仍记得用旧人设说过的话。想让新人设在干净的上下文里生效，保存后由 Owner 自己发送 `/new`（§7.5）；面板不代为开启。想要一个全新的人，应换一个数据目录（§2.3）。
- 扩展启动时，若指定的人设文件不存在，会用标准 `persona.md` 模板创建。已有文件即使被清空，重启时也会保留原样。读取 Section 时若文件为空或已被删除，会移除该 Section 并记录一次警告。

### 10.2 ext-memory-md（ADR-0006）

- 注册 `memory` Section：`"rebuild"` 时读取 `memory.md` 并缓存，`"run"` 时返回缓存——**两次压缩之间 Section 字节不变**，新学到的事实仍以原文存在于近期 Timeline。
- 监听 `compacted`：把当前 memory.md（条目带编号）与**即将离开上下文的条目**交给记忆整理模型，要求输出**编辑操作**，每行一条：`ADD: <条目>` / `UPDATE <编号>: <条目>` / `REMOVE <编号>`，无改动输出 `NONE`。未涉及的行（含标题、空行等非条目内容）原样保留；合并重复、修正冲突、删除过时、控制在 `budgetTokens` 内。不整份重写，避免细节被反复转述磨损。认不出的行与不存在的编号直接忽略。
- memory.md 以条目列表组织（每条一行，便于定位编辑）；人可直接手改，下次 rebuild 生效。
- 改写前把旧版本存入 `dataDir/history/<timestamp>.md`。
- 配置：`budgetTokens`（默认 1500）、`model`（省略时使用主对话模型）、`file`（默认 `memory.md`）。
- 不使用 Recall；Recall 机制留给将来的检索式记忆扩展（替换或补充）。

### 10.3 ext-compaction

默认向主对话模型 发起独立摘要请求，系统提示为“上下文摘要助手”。每次带入 `previousSummary` 更新交接简报，内容包括以下四项。

1. 近期发生的事（按 Room）
2. 进行中的话题与未完成的约定
3. Owner 当前的状态与情绪
4. 各 Room 关键人物近况

摘要提示词可通过 `prompt` 或 `promptFile`（相对数据目录）覆盖。扩展用 `renderEntries` 将待压缩条目转成文本，连同旧摘要和提示词整批发送。设置 `config.model` 可指定摘要模型，其模型窗口需容纳整份输入。请求超窗、失败、中止、返回空白文本或因输出上限截断（`stopReason: "length"`）时，扩展报告摘要失败（§7.3）。

### 10.4 ext-telegram

- 长轮询接收 update；Room：`telegram:direct:<chatId>`（direct）、`telegram:group:<chatId>`（group）。
- `isOwner = from.id === config.ownerUserId`；Owner 的私聊 `high`，其余 `normal`；所有消息都产生 Signal（由模型决定是否回复）；`debounceMs` 1500。
- 规范化：图片 → image block；贴纸 → `[贴纸 😂]`；回复 → notes「回复了 X："…"」；@ 她 → notes「@了你」。
- 工具 `send(room, text, replyToMessageId?)`（模型看到 `telegram_send`）；Section `channel:telegram` 列出 Owner 的私聊 Room 与已知群。
- `onRunError`：在该 Room 发一句简短提示。
- Owner 发送 `/stop` → `sofia.abortRun()`，发送 `/new` → `sofia.newSession("telegram /new")`，这两条消息都不产生 Signal。
- 直接用 Bot API（`fetch`），无第三方依赖。token 经 `sofia.secret("TELEGRAM_BOT_TOKEN")` 读取（密钥名可用 `tokenSecret` 改），缺失则扩展不加载。配置：`ownerUserId`（必填）、`debounceMs`、`images`（默认下载图片）、`apiBase`、`pollTimeoutSec`。
- 每条 Signal 的 notes 末尾带「消息 ID N」，供 `send` 的 `replyToMessageId` 引用。语音、视频、文件等其他类型转成「[语音]」之类的文字说明；入群等服务消息不产生 Signal。
- 已见过的 Room 记在 `dataDir/rooms.json`，Section 据此列出。发送遇网络错误、429、5xx 时退避重试（至多 4 次），超过 4096 字的文本分条发送。
- daemon 停机期间发来的消息，Telegram 会保留约 24 小时并在下次启动时送达，届时照常处理。

### 10.5 ext-desktop 与 apps/desktop

桌面私聊使用唯一 Room `desktop:direct:main`（direct）。客户端经本地 WebSocket 收发 JSON。Owner 的消息使用 `high` 优先级和 `debounceMs: 0`。

| 方向 | 消息 |
|---|---|
| 窗口 → daemon | `hello { capabilities?, presence?, historyLimit? }`、`presence { mode?, posture?, emotion?, blush?, dnd? }`、`touch { zone, kind, count? }`、`history { beforeSeq?, limit? }`、`say { text?, images?, clientId? }`、`stop`、`new_session` |
| daemon → 窗口 | `history { items, hasMore, reset }`、`user_message { item, clientId? }`、`session { at }`、`run_state { status, silenced? }`、`reply_end { text, at, proactive? }`、`cue { cue }`、`error { message }` |
| Electron 主进程 → daemon | `glance_hello { available, intervalMinutes }`、`glance { source, image: { data, mimeType }, app, title, at }`、`glance_result { id, image?, app?, title?, blocked?, error? }` |
| daemon → Electron 主进程 | `glance_request { id }` |

- 桌面 Channel 以完整气泡投递普通回复。模型在两条消息之间空一行（仅含空白字符的行）即可分隔气泡。在反引号或波浪号代码围栏内，空行保留为正文。每条 assistant 消息单独解析，读到空行末尾的换行符时排入前一个气泡，`deliver` 时处理末段。每个气泡对应一帧 `reply_end`。详见 [ADR-0008](adr/0008-desktop-multi-bubble-delivery.md)。
- 任一普通回复气泡或 `desktop_send` 留言段首可内嵌 `[act: …]` 具身演出指令（Cue），包含表情（`emotion`）、脸红叠加（`blush` / `no_blush`）、循环姿态（`posture`）、单次手势（`gesture`）、视线（`gaze=owner|away|chat|down`）与镜头距离（`distance=close|normal|far`）。扩展在出队发送该气泡时同步广播 `{ type: "cue", cue }` 并从可见文本中剥离标签；纯指令段只触发 `cue` 不产生空气泡。原始文本保留在 Timeline 中供模型记忆。形象不支持的指令记入 warn 日志。连续 3 条桌面回复没有 Cue 时，Owner 下一条消息的 `Signal.notes` 会附一句提醒。`think` 既是客户端在等待模型时自动播放的姿态，也是 Sofia 可用的单次手势。详见 [ADR-0014](adr/0014-embodied-cues-and-perception.md)。
- 首个气泡立即发送。后续气泡的等待按下一条正文长度计算。配置 `pacing` 的默认值为 `{ enabled: true, baseMs: 100, perCharMs: 12, maxMs: 500 }`。间隔为 `min(maxMs, baseMs + perCharMs × 长度)` 毫秒，再随机浮动 ±15%。关闭节奏或窗口离线时跳过等待。
- `desktop_send({ messages: string[] })` 和 `channel:desktop` 在 setup 时注册。每项对应一条主动留言，解析段首 `[act: …]` 后至少需要一条非空正文，总项数不超过 10 条。成功时工具结果的 `details` 存储 `{ room, messages: [{ text, at }, …] }`，离线时也会写入 Timeline。
- 最近一次 `hello.capabilities` 决定具身演出工具 `desktop_act` 的可选枚举与 `channel:desktop` 的静态说明（用于无言肢体回应配合 `[[NO_REPLY]]`，或跨 Room 驱动桌面 Avatar）。动态本体感觉（`Stage` / `Overlay` / `Hidden` 形态、姿态、表情、勿扰）与近 5 分钟内的轻触缓冲不修改 `Section`（保护前缀 KV 缓存）：Owner 在桌面发言时写入 `Signal.notes`，非桌面直发的 Run 通过 `context` hook 临时附在最后一条输入消息末尾；近 15 秒内累计重度/连续触碰或在 `drowsy` / `angry` 状态下触碰（且未开启勿扰、满足 `touchCooldownMs` 默认 45 秒冷却）时，发出定向到 `desktop:direct:main` 的 `internal` Signal 主动唤醒空闲的 Sofia。最后一个连接断开时撤销 `desktop_act` 和对应的能力提示。
- 屏幕监控（Glance）默认关闭。Electron 主进程通过独立连接上报可用性，并截取鼠标所在的显示器，附上前台应用名和窗口标题。开启后默认每 10 分钟截图，锁屏、空闲、勿扰、连接断开或前台应用在不看名单里时跳过。自动截图以 `low` 优先级的 `internal` Signal 定向到桌面 Room，可用 `glancePrompt` 设置包含 `{app}`、`{title}`、`{time}` 的提示词。Owner 主动发来的截图沿用纯图片发言，产生 `high` 优先级的 room Signal 和聊天广播。至少有一个可用连接时注册 `desktop_glance`，在 15 秒内请求客户端回传截图，并在 `channel:desktop` 提示工具和间隔。三种截图均以原始图片块写入 Timeline，由主模型直接查看。详见 [ADR-0016](adr/0016-glance-images-go-into-the-timeline.md)。
- `hello` 先返回历史首屏，再返回当前状态。`history` 仅响应请求方。扩展只读打开 `timeline.db`，倒序扫描，按 seq 正序返回桌面 room Signal（文字和图片）、按相同分隔与 `[act: …]` 剥离规则投影的有效 assistant 正文，以及成功的 `desktop_send` 工具结果中 `details.messages` 的各条留言。同一条 Timeline 记录的气泡共用 seq、各有稳定的 id，分页边界处整组返回，窗口按 id 去重。内部 Signal、思考、Silence Token、失败或中止的回复均不展示。
- 所有窗口同步 Owner 消息、完整气泡、具身 Cue 与桌面 Run 状态。`thinking` 表示思考或工具执行，`speaking` 显示输入提示。Run 结束时等已排队的气泡发完再广播 `idle`。`stop` 清空待发气泡并中止 Run，新的 `say` 保留待发气泡。只有成功消费 Owner 的消息且整轮没有发言才附带静默提示，内部心跳或触碰唤醒可以纯靠肢体动作安静结束。
- 聊天输入恰为 `/new` 时，`say` 不产生 Signal，扩展调用 `sofia.newSession("desktop /new")`；输入框操作栏的「开启新会话」按钮发送 `new_session`，调用 `sofia.newSession("desktop button")`，不弹确认。草稿以 `/` 开头时，主窗口与桌宠模式的输入框都弹出命令提示（目前只有 `/new`）。历史投影把 `session` 条目作为分割线项返回，新 Session 开始（`session` 事件且未 `skipped`）时向所有窗口广播 `session { at }`，窗口在聊天流中画出「新会话」分割线；线以上的消息仍可翻阅，但已不在她的工作上下文里。
- 服务监听 `127.0.0.1:<port>`（默认 47822）。聊天 WebSocket 使用 `/`，事件 WebSocket 使用 `/api/events`。两者和 HTTP 共用 Host、Origin 校验规则（§10.8）。
- Electron 使用沙箱渲染器，通过 Vite 加载 React、TypeScript、Tailwind CSS v4 与 Three.js + `@pixiv/three-vrm` 客户端。单一连续的 3D VRM Avatar 在主窗口全身 `Stage` 与无边框透明半身 `Overlay`（桌宠模式）之间互斥切换，仅当前可见端运行自适应帧率 WebGL 渲染（活跃 60fps、静置降频、隐藏 0fps），通过带贴图 Alpha 过滤的射线拾取响应触碰与透明区域鼠标穿透。详见 [ADR-0013](adr/0013-vrm-stage-and-overlay-avatar.md) 与[桌面客户端说明](../apps/desktop/README.md)。

### 10.6 ext-heartbeat

扩展在每个整分钟检查空闲和定时提醒，两者同时命中也只发出一条低优先级的 internal Signal。

- `idleHours` 是空闲提醒间隔，支持正小数，例如 `0.5` 表示 30 分钟。留空或设为非正数时关闭空闲提醒。Owner 在私聊或群里说话、任何心跳实际触发，都会重新开始计算间隔。启动时从 Timeline 最近 200 条 Signal 中恢复上次 Owner 发言和上次心跳的时间。若找不到 Owner 发言，从启动时开始计时。
- `cron` 是本地时区的五段表达式列表，依次为分、时、日、月、周。例如 `0 9 * * *` 表示每天 9:00，`0 9 * * 1-5` 表示工作日 9:00。非法表达式记警告后忽略。
- `quietHours` 使用本地 24 小时制 `HH:MM-HH:MM`，范围为 `00:00` 至 `23:59`。起始分钟包含在内，结束分钟恢复提醒。例如 `13:00-14:00` 从 14:00 起恢复，`23:00-08:00` 从次日 08:00 起恢复。时段内跳过所有心跳，保留上次触发时间。结束时若空闲间隔已到，当分钟就触发。错过的 cron 不补发。格式非法或起止相同会记警告并忽略该时段。
- `target` 默认为 `"owner"`。扩展从最近 200 条 Signal 中找到 Owner 最后一次发言的私聊 Room，作为 Focus Room 自动投递回复。找不到私聊，或显式设置 `"none"` 时，心跳没有 Focus Room，Sofia 可自行调用 `telegram_send` 或 `desktop_send` 发送消息。

`prompt` 可自定义唤醒提示词，省略、空字符串或纯空白均使用以下模板。自定义时建议保留 `[[NO_REPLY]]`，让 Sofia 可以选择保持沉默。

> 现在是 {time}，{idle}如果顺着最近聊过的事真有话想说、或冒出想分享的念头，可以自然开口；刚聊完不久或没什么特别想说的，就只回复 [[NO_REPLY]]，不必为了打卡而问候。

占位符在触发时替换一遍。空闲时长始终按距 Owner 上次发言计算。

| 占位符 | 替换内容 |
| --- | --- |
| `{time}` | 当前本地日期、时间和 UTC 偏移，由 `formatTime(now)` 生成。 |
| `{idle}` | 从未收到 Owner 发言时填入 `你还没有和 Owner 说过话。`。满一小时后填入 `你已经 N 小时没和 Owner 说话了。`，N 取整小时数。不满一小时但已满 10 分钟，或已达到所设空闲间隔且至少满 1 分钟时，填入 `你已经 N 分钟没和 Owner 说话了。`，N 取整分钟数。其余时候为空。 |
| `{idleHours}` | 相隔小时数，四舍五入至最多一位小数，例如 `0.5`、`6`。未有 Owner 发言时为 `0`。 |
| `{idleMinutes}` | 相隔的整分钟数，例如 `30`、`360`。未有 Owner 发言时为 `0`。 |

### 10.7 ext-trace

订阅只读事件流，写入 `trace.db`：

```sql
CREATE TABLE events (seq INTEGER PRIMARY KEY, at INTEGER, kind TEXT, run_id TEXT, turn INTEGER,
                     room TEXT, ext TEXT, ms INTEGER, data TEXT);
```

默认记录完整消息与工具内容（`recordPayloads` 默认 `true`，可配置 `recordPayloads: false` 仅记元信息；图片数据始终不记）。流式增量（`message_update`、`tool_execution_update`）不记。写入失败只打日志。

ext-trace 的 Panel 提供 `GET /api/ext/trace/events`，从 `trace.db` 按 Run、事件种类或时间范围查询事件。左栏按 Run 开始时的浏览器本地日期分组，按开始时间升序排列，默认定位到底部最新的 Run。右侧按事件顺序展示所选 Run 的执行步骤，可按 Turn 阅读、在四轨时间轨中选择步骤并查看详情。

时间轨默认按耗时绘制，右侧按轨道汇总已计时步骤的耗时和次数，突出累计耗时最长的轨道。占比用轨道累计耗时除以 Run 总耗时。并行或嵌套执行的步骤分别计时，占比之和可能超过 100%。搜索步骤、折叠 Hook 或调度细节时保留所选 Run 的汇总。

### 10.8 ext-desktop 的管理接口与 Panel

- 管理接口位于桌面端口的 `/api/`，Panel 静态资源位于 `/panels/`。普通 HTTP 请求访问其他路径（包括 `/`）会收到 404。
- ext-desktop 在 `start` 时读取 `sofia.host.contributions("panel")` 并校验声明。路由在本次 Daemon 运行期间固定，请求在 `/api/ext/<扩展名>` 前缀下按方法与路径精确匹配。页面构建产物缺失时仅记一次警告，路由仍然可用。
- `GET /api/panels` 按加载顺序列出当前入口文件存在的页面。每次请求都会检查产物，入口和可选的同目录 `index.css` 使用入口修改时间作为版本号。`/panels/<扩展名>/` 只托管入口目录内的静态文件，入口目录须避开 `sofia.home` 本身及其祖先。
- 桌面设置在事件 WebSocket 连接后读取页面列表，将 Panel 加入「陪伴与数据」。打开扩展页面时，客户端从桌面服务加载样式与 ES 模块并调用 `mount(el, ctx)`，离开时调用卸载函数并移除样式。`ctx` 提供本扩展的 HTTP 接口、桌面客户端订阅的事件流、连接状态与提示消息。
- 概览使用 `/api/status` 和 `/api/events` 展示当前 Run、Focus Room、扩展状态和实时事件。「停止当前 Run」「立即压缩」「开启新会话」分别调用 `/api/stop`、`/api/compact`、`/api/session`（`sofia.newSession("overview")`），都先确认再执行。Timeline 页把 `session` 条目显示为「新会话」：摘要为「开启新会话 · {reason}」，可按类型筛选，在 Run 卡片视图中作为卡片之间的横幅。服务启停、重启与自动启动偏好位于「常规」。
- Timeline 使用 `/api/timeline` 和 `/api/timeline/meta`。Run 卡片关联 Signal、Recall、Turn 与工具结果，列表视图可检查单条记录。按 Room 筛选，通过 `beforeSeq` 查询更早记录。Run 的起止时间与状态来自元数据。卡片与列表详情中的缩略图通过 `GET /api/timeline/<seq>/images/<index>` 按需加载，点击可预览原图。图片序号按所属条目内图片块的顺序从 0 计数。
- 「扩展」页按配置顺序展示 Hook、Section 的执行顺序，右侧显示所选扩展的运行状态、错误和配置定义驱动的表单。五个配置页共用 config.json 草稿、校验和保存栏。
- 「供应商」页可管理各供应商及其 API Key，删除供应商时一并移除其存储密钥。「模型」编辑 `config.model`，并结合 `/api/extensions` 与 `/api/catalog` 的 `xSofia: "model-ref"` 字段展示扩展模型分配。省略扩展的模型字段即跟随主对话模型。「密钥」管理扩展命名密钥。「高级」可编辑内核与压缩预算和原始 JSON。
- Electron 通过启动器 IPC 读写本地配置和密钥，服务停止时也可保存。密钥读取只返回文件及环境变量中的设置状态。浏览器开发模式使用同一桌面端口的 HTTP 接口。已保存的配置和密钥在下次启动服务时生效。
- 「人设设定」由 ext-persona 提供，桌面设置在「陪伴与数据」中加载该 Panel（§10.1）。切页后返回，页面会恢复当前标签页暂存的草稿。若磁盘内容已变化，用户可载入新版或保留草稿。
- Host 只接受带监听端口的 `127.0.0.1` 或 `localhost`。请求可省略 Origin，携带时须为 `file://`、与 Host 匹配的 HTTP 来源、`allowedOrigins` 中完整列出的 HTTP(S) 来源或开发启动器显式传入的 Vite 来源。管理接口和 Panel 资源支持这些来源的 CORS 预检。
- 管理接口的 JSON 响应和事件 WebSocket 省略图片的 base64，保留空字符串 `data`，用 `omitted` 记录省略的字符数。二进制图片请求省略 Origin 时，`Sec-Fetch-Site` 须省略或为 `same-origin`、`none`。前端将 Timeline、事件、人设与配置中的文本作为 React 文本节点显示。请求与响应格式见[桌面管理接口文档](../apps/desktop/README.md#ext-desktop-管理接口)。

### 10.9 ext-usage

订阅只读事件流中的 `llm_request`（涵盖主对话 Turn 与各 Extension 的 `complete()` 调用），将精简的用量与费用元数据写入独立的 `usage.db`（ADR-0009），与可随时清理的 `trace.db` 解耦。表结构、写入逻辑与只读聚合查询 `queryUsage()` 均内聚在 `@sofia/ext-usage` 包内；不做历史库回填，写入失败只打日志。

ext-usage 的 Panel 通过 `GET /api/ext/usage/report` 调用 `queryUsage()`。用量页按时间范围展示总请求数（含失败数）、已计价总费用（USD，区分未配置单价的自定义模型）、总 Token 与缓存命中率。趋势图可切换费用、Token 堆叠结构、缓存命中率和请求数。明细分别按模型与来源（主对话或各 Extension）分组。页面订阅 `llm_request`，收到事件后防抖刷新。

### 10.10 ext-web

- 在桌面设置的「扩展」中添加 `@sofia/ext-web`，或将其加入 `config.json` 的 `extensions`。密钥名由 `apiKeySecret` 指定，默认为 `DEEPSEEK_SEARCH_API_KEY`。缺少密钥时扩展加载失败。
- `web_search` 返回结果标题、链接和摘要，默认 5 条（`defaultCount`），可用 `localization` 指定用于本地化的 IP。`web_fetch` 读取 HTTP(S) 网页的 Markdown 正文，默认保留 12000 字符（`maxFetchChars`）。设 `enableFetch: false` 可仅启用搜索。
- 请求遵循 Run 中止信号，默认超时 15000 毫秒（`timeoutMs`）。服务地址可通过 `apiBase` 配置，默认为 `https://api.deepseek.com`。接口格式见 [DeepSeek Search & Fetch](https://api-docs.deepseek.com/guides/search/)。

---

## 11. CLI（低优先级）

- `sofia start [--terminal] [--no-supervise]`：前台运行 daemon（含监督重启）。`--terminal` 追加一个开发用的终端 Channel（`packages/daemon/src/terminal.ts`，不在官方扩展之列）：直接输入即对她说话，`/room <名字> [group]` 切换 Room，`/as <名字>` / `/me` 切换发言身份，`/stop`、`/compact`、`/new`、`/quit`。
- `sofia export [--since <date>]`：Timeline 导出 JSONL。
- `sofia check`：校验配置和已启用扩展的 schema，并在 provider 的模型目录中查验主对话和扩展配置引用的模型。启动和保存配置时也会检查这些模型引用。

开机自启（launchd）见 [`docs/launchd.md`](./launchd.md)。

---

## 12. 测试策略

- 内核：pi-ai faux provider（脚本化模型回复）+ 测试用假 Channel。必测场景：
  - 同 Room 防抖合并；跨 Room 排队；优先级与同级先到先得
  - 同 Room steer 在 Turn 结束注入；Run 结束残留 steer 回队
  - Silence Token 各写法；无 Focus Room 不投递；Delivery 不阻塞 Loop；同 Room 投递保序；流式扣留 Silence Token 前缀
  - 每个 Run 从 Timeline 重建上下文；error/aborted assistant 不进上下文；溢出→压缩→continue 重试（重建结果不以 assistant 结尾、`run_end` 只触发一次）
  - 防抖最长等待；Turn 上限触顶 notice；重试只在首个内容事件前；
  - hook 超时；单实例锁；abortRun → aborted 状态、notice、残留 steer 丢弃
  - Run 失败：Notice 写入、`onRunError` 调用、Signal 不重放
  - Compaction：切点落在 Run 边界、`before_compact` 优先级与兜底、`compacted` 在 rebuild 前完成、摘要失败时上下文不变、`sofia.compact()` 空闲/运行中两种时机、重建上下文正确
  - Session：重建只含 `session` 之后的检查点与条目、不带摘要；空闲/运行中两种时机；待开启期间不 steer；覆盖待压缩标记；无新条目时 `skipped`；用量估算从 Session 起点算起；之后的压缩不越过 Session 起点
  - 重启恢复：interrupted Notice、Section/工具 diff
  - Section 不变时不产生补丁；工具变更只在 Run 边界生效
- 各扩展自带单测；不做 Telegram / Electron 端到端自动化。

---

## 13. 实施顺序

1. `core` + 假 Channel + `daemon`：终端里跑通单人格多 Room。
2. `ext-persona`、`ext-compaction`、`ext-memory-md`。
3. `ext-telegram`。
4. `ext-trace`、`ext-heartbeat`。
5. `ext-desktop` + `apps/desktop`（3D VRM Stage / Overlay）。
6. 在桌面端口提供配置、扩展管理、事件流和 Panel。

---

## 14. v1 明确不做

- 多 Agent / 并行 Run / 抢占
- 跨 Channel 合并 Contact 身份
- `ownerOnly` 工具权限与私聊内容过滤（隐私靠 persona 提示词）
- 可插拔存储；Queue 持久化
- 单扩展热重载
- 自定义 Signal 渲染器 hook
- 向量/全文检索记忆（留给替换扩展，使用 Recall 机制）
- Timeline 分支（树状会话）
- 图片存文件引用、旧图片降级为文字（图片以 base64 直接存在条目中并随上下文重发，费用暂不考虑）
- 记忆更新失败后的补做（`compacted` 失败只记事件）
- 正文防伪造（发言人显示名的处理见 §3.2）
