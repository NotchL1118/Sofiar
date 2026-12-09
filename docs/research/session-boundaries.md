# Sofia 引入会话（Session）概念的架构调研

**结论：不需要推翻「单人格、单一永久 Timeline」架构；只要把 Session 定义为「同一条 `timeline.db` 上的线性工作上下文切分（Epoch / `/new`）」，而非「像 ChatGPT 一样并存切换的多分支会话」，内核与扩展只需小幅增量改动即可彻底消除旧对话的历史惯性。**

---

## 一、为什么修改 `persona.md` 后旧对话惯性这么强？

结合内核源码与 `@earendil-works/pi-ai` 的协议转换实现，当前结构存在**三层叠加的历史锚定效应**：

1. **长窗口下的少样本（Few-Shot）风格锁定**
   - `Timeline.loadContext()` 在未压缩前会从 `seq = 1` 起加载全部历史消息，压缩后仍保留 `<summary>` 以及 `firstKeptSeq` 之后的全部原始 `signal`、`assistant`（含正文与签名 `thinking` 块）和 `toolResult`。[`timeline.ts`](../../packages/core/src/timeline.ts#L214-L246)
   - 在 200K～1M 窗口的主模型上（例如 `architecture.md` 示例中 `claude-sonnet-4-6` 设 `reserveTokens: 125000`，需累积约 87.5 万 token 才触发自动压缩），工作上下文里往往横亘着几十至几百轮旧人设写出的 `assistant` 回复。对大语言模型而言，上下文中大量自己刚说过的真实样本（句长、是否空行分气泡、句尾语气词、反问习惯）对表面文风的支配力远强于顶部的抽象规则说明。[`architecture.md`](../architecture.md#L518-L523)

2. **`SystemMessage` 增量补丁在不同模型协议下的双重锚定**
   - `ext-persona` 每次被调用都会重读磁盘上的 `persona.md`，但 `Kernel.systemPatch("run", ...)` 只在检测到变化时向对话**末尾**追加一条增量 `SystemMessage`（`sections: { persona: "<新人设>" }`），全量 `SystemMessage` 检查点（`writeCheckpoint`）只在 Compaction 后或崩溃补写时生成。[`ext-persona/src/index.ts`](../../packages/ext-persona/src/index.ts#L27-L41) · [`kernel.ts`](../../packages/core/src/kernel.ts#L438-L465) · [`kernel.ts`](../../packages/core/src/kernel.ts#L720-L753)
   - `pi-ai` 根据模型目录中的 `supportsMidConvoSystemMessages` 走两条截然不同的路径（见 `node_modules/@earendil-works/pi-ai/dist/utils/transcript.js` 与各 provider 适配器）：
     - **`supportsMidConvoSystemMessages: false`**（如 `claude-sonnet-4-6`、`claude-opus-4-6`、`gpt-4o`、默认 `openai-completions`）：`collapseSystemMessages()` 会把补丁合并进开头的系统提示词（使前缀缓存失效），**但中间整段旧对话原文与思考块原封不动保留**。
     - **`supportsMidConvoSystemMessages: true`**（如 `pi-ai` 目录中的 `claude-opus-4-8`、`claude-sonnet-5-5`、`gpt-5.4+` 等支持中途系统消息的模型）：为了保住前缀缓存，`resolveTranscript()` **原位保留所有 `SystemMessage`**——请求最顶部的权威系统提示词 `params.system[0]` **依然是旧版 `persona.md`**，中间是整段旧风格对话，直到末尾才通过 `renderSystemMessageUpdate()` 插入一段 `Updated system prompt section "persona": ...`。模型同时面对「顶部旧规则 + 中间大量旧样本 + 末尾新补丁」，新提示词极易被拉回旧惯性。

3. **现有的手动「立即压缩」（`sofia.compact()`）无法充当重置手段**
   - `Kernel.compact("manual")` 复用了与自动压缩完全相同的切点函数 `findCut(ctx.entries, keepRecentTokens)`（默认保留 `keepRecentTokens = 20000` token）。[`kernel.ts`](../../packages/core/src/kernel.ts#L784-L794) · [`compaction.ts`](../../packages/core/src/compaction.ts#L79-L98)
   - 若当前对话总长度**不足 20,000 token**（日常短句闲聊可达上百轮），`findCut()` 直接返回 `0`，`compact()` 以 `"nothing to compact"` 退出，**不写检查点、不清理任何历史**。
   - 即便超过 20,000 token，压缩后依然原样保留最近约 **20,000 token 的旧对话原文**与上一轮 `<summary>`，旧语气惯性仍在。
   - 目前文档给出的唯一彻底重置方式是「停掉 daemon，删除 `timeline.db`」，代价是永久丢失历史聊天记录与尚未归档的事实。[`architecture.md`](../architecture.md#L120) · [`architecture.md`](../architecture.md#L566)

---

## 二、外部同类长周期 Agent 怎么解耦「工作会话」与「长期自我」？

调研四个有公开源码或一手文档的参照实现，它们的共同结论非常一致：**用轻量的「会话重置边界（`/new`）」切开模型的工作上下文，同时把永久对话归档与长期记忆留在会话之外。**

| 项目 | 工作会话（Session）边界 | 跨会话保留什么 | 切会话时如何防失忆 |
|---|---|---|---|
| **OpenClaw** | 区分路由键 `sessionKey` 与当前会话 `sessionId`。默认 `dmScope: "main"` 让所有渠道的私聊共享同一个主会话（保证跨端同一个人），群聊各自独立；发送 `/new` 或 `/reset`（或按 `daily` / `idle` 策略轮转）会生成新 `sessionId`，开启零历史的新上下文。[Session 文档](https://docs.openclaw.ai/concepts/session) · [压缩与会话参考](https://docs.openclaw.ai/reference/session-management-compaction) | `SOUL.md`（人设）、`USER.md`、`MEMORY.md`、每日笔记 `memory/YYYY-MM-DD.md`，以及归档在磁盘上的旧 `.jsonl` 会话记录。[Memory 文档](https://docs.openclaw.ai/concepts/memory) | 内置 `session-memory` 钩子监听 `command:new`、`command:reset` 与自动轮转，在切入新会话前把旧会话末尾摘录整理写入长期记忆文件；新会话启动时重新读取最新 `SOUL.md` 与 `MEMORY.md`。[Hooks 文档](https://docs.openclaw.ai/automation/hooks) |
| **Hermes Agent** | 所有历史会话与消息统一存入单个 SQLite `state.db`（建有 FTS5 全文索引）。网关在 `sessions.json` 中维护当前活跃 `session_id`；用户发 `/new` 或 `/reset` 时将旧会话标为关闭并新建空会话。（注：Hermes 已将后台定时自动重置移出核心，默认仅由用户显式 `/new` 触发，避免打断进行中的话题。）[Sessions 文档](https://hermes-agent.nousresearch.com/docs/user-guide/sessions) · [Gateway 实现说明](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/gateway-internals.md) | `MEMORY.md` 与 `USER.md`（会话启动时拍快照注入系统提示词，保证会话内前缀缓存稳定，`/new` 后立即生效最新人设与记忆），外加 `session_search` 工具按需检索 `state.db` 中的旧原话。[Memory 文档](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory) | 关闭旧会话时执行结束钩子提交记忆，新会话带着全新系统提示词快照与空消息列表起步，既无旧风格污染，又能查回往事。 |
| **Letta** | 严格拆分「当前在窗消息 ID 列表（`in_context_message_ids`）」与底层「Recall Memory（永久消息库）」。调用 `reset-messages`（CLI `/clear`）或新建 `Conversation`（`/new`）时清空在窗消息并重新编译系统提示词。[Reset Messages API](https://docs.letta.com/api-reference/agents/messages/reset) · [Recompile API](https://docs.letta.com/api-reference/agents/recompile) · [Conversations](https://docs.letta.com/conversations) | Core Memory（`persona`、`human` 块 / MemFS）与 Recall / Archival 数据库永久保留。[MemFS](https://docs.letta.com/concepts/memfs) | 清空在窗缓冲区不影响已持久化的记忆块与历史库；外部修改 `persona` 后通过重编译立即生成干净的首条系统消息。 |
| **Pi (`pi-coding-agent`)** | 明确区分 `/compact`（任务内续聊，保留 `<summary>` + `keepRecentTokens` 尾部原文）与 `/new`（新建会话文件，记录 `parentSession` 血缘，消息列表归零并重建首条全量 `SystemMessage`）。[Pi Sessions](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sessions.md) · [Session Format](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/session-format.md) · [Compaction](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/compaction.md) | 旧会话 JSONL 原样保留在磁盘供回查或恢复。 | `/new` 专门用于切断上下文惯性与切换任务边界，不携带旧 `<summary>` 与近期原文尾巴。 |

---

## 三、对 Sofia 架构的真实冲击评估：两种「Session」天差地别

你担心的「对现有架构产生非常巨大的调整」，取决于把 Session 做成哪一种形态：

### 形态 A：多并发 / 树状分支 / 左栏切换式多会话（调整巨大，且违背产品核心设定）

如果做成类似 ChatGPT / Claude Desktop 的「多会话并存、随时切回旧会话继续聊，或每个 Room 各自独立 Session」：
- **领域冲突**：直接击穿 [`ADR-0001`](../adr/0001-single-mind-single-timeline.md)（「一个人格、跨桌面与 Telegram 共享连续自我」）与 [`architecture.md §14`](../architecture.md#L727)（明确不做树状分支会话）。当 Telegram 群聊、私聊、`ext-heartbeat` 定时唤醒同时到来时，无法自然决定它们该落入哪个分支会话；若按 Room 拆会话，在桌面刚交代的事去 Telegram 私聊她就不知道了。
- **全栈重构**：`timeline.db` 的 `entries` 与 `runs` 表需加 `session_id` 外键与迁移；`SignalQueue`、活跃 `Run`、`loadContext`、`timeline.query` 全部要改造成多会话作用域；`ext-desktop` 与 Electron 客户端需重做会话列表、切换协议和分页状态；`memory.md` 单文件模型在用户切回旧分支时还会出现记忆倒流冲突。

### 形态 B：同一条永久 Timeline 上的「线性工作会话切分（Session Epoch / `/new`）」（改动极小、完全契合现有架构）

如果保持 **`timeline.db` 仍然是唯一、永久、只追加的经历档案**，把 **Session** 定义为 **「Timeline 上从上一次会话起点到当前的工作上下文区间」**：

- **为什么完美契合现有内核？**
  观察 [`Timeline.loadContext()`](../../packages/core/src/timeline.ts#L214-L246)：内核今天**本来就不是**每次把整库发给模型，而是以最近一条 `type = 'compaction'` 记录作为重建起点（`全量 system 检查点 → <summary> → firstKeptSeq 之后的条目`）。
  一个「新会话起点」（例如 `type = 'session'` 条目 + 紧随其后的一条全量 `system` 检查点）在数据结构上比 `compaction` **更简单**：
  - 若最近一条 `session` 的 `seq` 大于最近一条 `compaction` 的 `seq`，`loadContext()` 直接只加载 `seq > session.seq` 的条目：
    1. 第一条就是按最新 `persona.md`、`memory.md` 和当前工具集生成的**全量 `SystemMessage` 检查点**（`messages[0]`，即使在 `supportsMidConvoSystemMessages: true` 模型上也会直接更新顶部 `params.system[0]`）；
    2. **不带 `<summary>`，也不保留 `keepRecentTokens` 的旧对话尾巴**（零旧 `assistant` 样本、零旧 `thinking` 块、零文风惯性）；
    3. 后续自动或手动 Compaction 只会看到 `loadContext()` 返回的当前 Session 条目，天然不会越界去扫上一个 Session。

---

## 四、逐模块改动面盘点（按形态 B 评估）

采用「线性工作会话边界（形态 B）」时，全仓 12 个包和 2 个前端应用的真实受影响范围如下：

| 模块 | 受影响程度 | 具体改动点与代码依据 |
|---|---|---|
| `GLOSSARY.md` & `docs/` | 小（概念澄清） | `GLOSSARY.md` 目前在 Timeline 下写 `_Avoid_: Session`（防与永久档案混淆）。若正式引入，可明确定义：**Timeline** 是永久全量经历库，**Session** 是 Timeline 上当前进入模型工作上下文的一段连续篇章。[`GLOSSARY.md`](../../GLOSSARY.md#L39-L41) |
| `packages/core` | **核心改动（约 80～120 行）** | 1. [`timeline.ts`](../../packages/core/src/timeline.ts#L203-L246)：支持写入 `type: "session"` 边界条目（含 `reason` 等元数据）；`loadContext()` 取最新 `session` 与最新 `compaction` 中 `seq` 较大者作为起点，命中 `session` 时只取其后的全量 `system` 检查点与新消息。<br>2. [`kernel.ts`](../../packages/core/src/kernel.ts#L330-L390)：与 `requestCompact()` 并列增加会话重置调度（占用唯一思考流，空闲立即执行或在当前 Run 结束后执行），写入 `session` 条目并调用 `writeCheckpoint()`（触发 `reason: "rebuild"`）。<br>3. [`types.ts`](../../packages/core/src/types.ts#L335-L359)：在 `SofiaAPI` 上暴露 `newSession(opts?)`（或 `resetSession`）及只读事件 `session_started` / Hook。 |
| `packages/ext-memory-md` | **关键衔接点（约 15～30 行）** | `ext-memory-md` 目前只在 `compacted` 时从即将移出上下文的条目提取记忆。[`ext-memory-md/src/index.ts`](../../packages/ext-memory-md/src/index.ts#L121-L162) 若开启新会话前存在尚未压缩的对话，内核可在写 `session` 边界与 `writeCheckpoint("rebuild")` **之前**触发一次记忆整理（支持 `{ flushMemory?: boolean }`：正常开新会话默认 `true` 先把近期事实记入 `memory.md`，并在紧接着的 `rebuild` 检查点立刻注入新会话；调提示词想彻底丢弃脏测试记录时传 `false`）。 |
| `packages/ext-persona` | 小（体验闭环） | 人设面板保存成功后目前仅提示「下个 Run 生效」。[`Persona.tsx`](../../packages/ext-persona/panel/Persona.tsx#L103-L105) 可在「保存」旁提供「保存并开启新会话」（可选是否保留近期对话到长期记忆），一键解决改完提示词后的验证闭环。 |
| `packages/ext-admin` & `apps/admin-web` | 小 | 1. [`ext-admin/src/index.ts`](../../packages/ext-admin/src/index.ts#L115-L117)：在 `POST /api/compact` 旁新增 `POST /api/session/new`。<br>2. [`App.tsx`](../../apps/admin-web/src/App.tsx#L41-L46)：顶栏在「立即压缩」旁加「开启新会话」确认弹窗（含「先将近期对话整理进长期记忆」勾选项）。<br>3. [`Timeline.tsx`](../../apps/admin-web/src/timeline/Timeline.tsx#L59-L62) / [`records.ts`](../../apps/admin-web/src/timeline/records.ts#L91-L100)：无 `runId` 的独立条目本就会渲染在两个 RunCard 之间，补一个 `session` 类型的横幅样式即可清晰看到会话分界线。 |
| `packages/ext-telegram` & `daemon/terminal.ts` | 极小（各约 10 行） | 1. [`ext-telegram/src/index.ts`](../../packages/ext-telegram/src/index.ts#L216)：在 Owner 专属的 `/stop` 旁增加 `/new`（拦截不入 Signal，开启新会话并简短回执）。<br>2. [`terminal.ts`](../../packages/daemon/src/terminal.ts#L88-L91)：在 `/stop`、`/compact` 旁增加 `/new`。 |
| `packages/ext-desktop` & `apps/desktop` | **零破坏（可选增强约 25 行）** | 桌面端直接倒序扫描 `timeline.db` 展示聊天记录。[`ext-desktop/src/history.ts`](../../packages/ext-desktop/src/history.ts#L75-L110) 不改任何代码也能正常工作（界面像微信/TG 一样保留往上翻阅的历史，而 Sofia 脑子里已用全新上下文接话）。若想体验更好，可在聊天流里把 `session` 条目投影成类似日期分割线（`.day-divider`）的「── 已开启新会话 ──」视觉提示。[`ChatStream.tsx`](../../apps/desktop/src/ChatStream.tsx#L91) |
| `packages/ext-compaction` | **无需改动** | 只响应 `before_compact`，切点由内核 `loadContext().entries` 限定在当前 Session 内。[`ext-compaction/src/index.ts`](../../packages/ext-compaction/src/index.ts#L55) |
| `packages/ext-heartbeat` | **无需改动（保留优势）** | `sofia.timeline.query({ types: ["signal"], limit: 200 })` 仍跨整张 `entries` 表查询，因此开启新会话后**不会忘记** Owner 最近活跃的私聊 Room 和上次说话时间。[`ext-heartbeat/src/index.ts`](../../packages/ext-heartbeat/src/index.ts#L159-L168) |
| `packages/ext-trace` & `packages/ext-usage` | **无需改动** | 分别独立写入 `trace.db` 与 `usage.db`，未知事件走默认分支兼容，与会话边界完全解耦。[`ext-trace/src/index.ts`](../../packages/ext-trace/src/index.ts#L101-L104) · [`ext-usage/src/index.ts`](../../packages/ext-usage/src/index.ts#L70-L89) |

---

## 五、需要你拍板的三个设计决策

如果接下来进入方案设计，只需要明确以下三个取舍：

1. **会话模型选型**：确认采用**「单一永久 Timeline + 线性工作会话边界（`/new`）」**（只切工作上下文，跨 Room 仍是同一个 Sofia），还是你也有「多会话列表并存、来回切换」的需求？
2. **开启新会话时的长期记忆行为**：
   - 默认行为是**「先整理记忆再清空上下文」**（类似 OpenClaw / Hermes，不丢近期聊过的事实，只丢原始对话和旧语气惯性），同时在 Admin / 人设页提供**「纯清空开启新会话（不写入长期记忆）」**用于调试提示词时清理测试废话——这样是否符合预期？
3. **跨会话的短期衔接（交接简报要还是不要）**：
   - 改人设/清惯性时，旧 `<summary>` 往往也可能夹带旧状态描述，**完全不带 `<summary>`（只靠 `memory.md` 长期记忆 + 全新系统提示词）**最干净；你是否希望新会话完全零摘要起步？
