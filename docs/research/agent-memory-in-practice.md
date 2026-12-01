# Agent 的长期记忆是怎样实现的

**现有产品通常把跨会话要用的信息存到模型外面。** 叫得出用户的名字，可以靠每次开聊都读一小份档案。答得出「当时我原话怎么说」，可以靠搜索旧消息。解释得清「这个项目上个月归谁管」，则要保留变更前的记录。三种能力可以共存，区别在于保存了什么、下次怎样找到、发生变化后如何处理旧说法。[Claude Code 项目记忆](https://code.claude.com/docs/en/memory#auto-memory) · [Hermes 历史搜索](https://hermes-agent.nousresearch.com/docs/user-guide/sessions#session-search-tool) · [Zep 的时序事实](https://help.getzep.com/v4/facts)

以下归纳截至 2026 年 11 月 30 日有公开实现或官方文档的代表案例。「常见」指多种产品中可观察到的做法，样本不用于估算市场份额。

## 从要回答的问题，看六种做法

| 策略 | 写入和更新 | 新会话怎样用 |
|---|---|---|
| **项目笔记与常驻档案** | Claude Code 把纠正、偏好和项目决策写成 Markdown，每条记忆有主题文件，另用 `MEMORY.md` 做索引。人和 Agent 均可修改或删除，默认同一台机器、同一仓库的工作树共用。 | 启动时加载索引的前 200 行或 25 KB，以先达到者为限。主题正文等需要时再读。例如开新聊天后，仍能从项目笔记找到测试环境的特殊要求。[Claude Code 自动记忆](https://code.claude.com/docs/en/memory#auto-memory) |
| **原始对话归档与搜索** | Hermes 把会话和消息保存在 SQLite，并建立全文索引。用户后来纠正说法时，两次发言都有各自的记录。 | Agent 调用 `session_search` 按关键词寻找匹配的历史会话，再用会话 ID 和消息 ID 展开前后文。关键词搜索本身无需再调模型，返回的是真实消息。适合追问原话、专有名词和「当时为什么这么决定」。[Hermes 会话存储与搜索](https://hermes-agent.nousresearch.com/docs/user-guide/sessions#session-search-tool) |
| **会话摘要** | AWS AgentCore 的 SummaryStrategy 把每批新增消息整理成摘要片段，另把新片段合入一份持续更新的整场回顾。早先的片段仍可单独取回。 | 按会话取整份回顾，也能用问题搜索相关片段。适合「上次最后定了什么」。若当时的摘要漏了关键限定词，核对时仍需要原消息。[AWS 摘要策略](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/summary-strategy.html) |
| **抽取事实与偏好** | Google Cloud Memory Bank 先按配置的主题，从消息里提取事实，再与同一范围（如同一用户）的旧事实核对，决定新增、改写、删除或维持原状。还可以让模型维护固定字段的用户档案。 | 简短档案能直接按身份读取。独立事实较多时，在相同范围内搜索与问题含义最接近的几条。例如问「这次订餐要注意什么」可以找到之前用别的措辞说过的饮食偏好。[Google 记忆生成](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/generate-memories) · [档案](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/profiles) · [事实检索](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/fetch-memories) |
| **带有效期的关系** | Zep 的 Graphiti 把带时间的消息或事件登记为来源，再提取人、项目等实体，以及实体之间的关系。若后来接任者出现，可给旧关系标记失效时间，再写入新关系，保留各自的出处。 | 同时按文字和含义找相关事实，也可按离指定人物的关系远近排序。有效时间回答「四月谁负责」，系统记录时间则帮助还原「四月底我们已经知道什么」。日期与关系均可能来自模型推断。[Graphiti 事件写入](https://help.getzep.com/graphiti/core-concepts/adding-episodes) · [图搜索](https://help.getzep.com/graphiti/working-with-data/searching) · [Zep 的四个时间字段](https://help.getzep.com/v4/facts) |
| **经历与可复用的做法** | AWS AgentCore 的 episodic 策略检测一次任务是否已结束，合并成包含情境、意图、处置过程与结果的案例，再在后台从多次案例里总结规律。Hermes 提供另一种形态，Agent 可以把摸索出来的操作步骤写成技能文件，并持续修订。 | 案例按当前任务的意图搜索，跨案例的经验按适用场景找。技能文件则在要做同类工作时加载。例如「上次怎样找出导出失败的原因」可以找一次经历，「以后如何排查」可以读已整理的步骤。[AWS 案例与反思](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/episodic-memory-strategy.html) · [Hermes 技能管理](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills#agent-managed-skills-skill_manage-tool) |

**摘要能不能算长期记忆，取决于另开会话后能否找到它。** LangGraph 的 checkpointer 按线程 ID 存进度，重启后可以续聊。它另提供 Store，应用按用户或项目设定命名空间，用键读档案，或按条件和语义查条目。AWS 的会话回顾则示范了同一份摘要的两种用途，既能帮助延续任务，也能持久化成可查询的历史记录。[LangGraph 记忆范围与存储](https://docs.langchain.com/oss/python/concepts/memory#memory-storage) · [AWS 整场摘要](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/summary-strategy.html)

## 同样一句更正，三种存法会得到什么

例如用户五月说「项目负责人是阿林」，六月说「从六月一日起阿岚接任」。下面用同一例子推演公开算法的行为，具体的抽取和排序取决于输入与模型。

- **改写当前值。** 固定档案可以把「当前负责人」字段改为阿岚，读一次就能回答「现在谁负责」。若日后要追问阿林何时卸任，还需要来源、修订记录或专门的历史字段。Google Memory Bank 公开了模型维护固定档案的接口，也允许检查事实抽取和合并的修订记录。[Google 结构化档案](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/profiles) · [事实修订记录](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/memory-bank/generate-memories)
- **追加一条新事实。** Mem0 开源版 v3 的自动写入先取相关旧记忆给模型参考，一次模型调用提取新事实，再用文本哈希剔除完全相同的条目。接任信息可以与旧记录并存。读取时从语义相近的条目中挑候选，按后端能力用关键词和实体匹配给候选加分。因此，两句话都可能被搜到，相关性分数本身无法证明哪个人仍在职。早期 Mem0 采用由模型判定增删改的流程，版本差异会直接改变这个例子的结果。[Mem0 开源版 v3 迁移说明](https://docs.mem0.ai/migration/oss-v2-to-v3#how-the-new-algorithm-works)
- **记录关系的变更时间。** 在时序图中，阿林的任期可以记到六月一日，阿岚从这天起接任。假设用户六月十日才说起。现在回看六月五日，负责人是阿岚。按六月五日当天已收到的信息，系统只知道阿林。[Zep 事实更新与时间字段](https://help.getzep.com/v4/facts)

对于有截止日的临时安排，Mem0 支持给条目设到期日。到期后，常规搜索会跳过它，按 ID 仍能读取。要让系统彻底忘掉一件事，还得考虑原始记录。以 ChatGPT 的旧版已保存记忆为例，源聊天和独立保存的记忆需要分别删除。[Mem0 到期规则](https://docs.mem0.ai/platform/features/memory-expiration) · [OpenAI 记忆删除说明](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)

## 谁来决定写入，什么时候读到

**即时记和事后整理可以同时存在。** Letta 的 Agent 能直接修改其 Git 版本化的 MemFS，用户也能用 `/remember` 明确交代。开启 dreaming 后，另一个后台 Agent 可以按已完成的步骤数、或在上下文压缩时回看对话，合并重复笔记。LangMem 也支持对话中通过工具读写、或交给后台任务整理。即时写入成功后，下一轮就能取用，代价是当前回复要多等一次操作。后台整理能批量处理，但另一场对话可能在更新完成之前读到旧值。[Letta 记忆与后台整理](https://docs.letta.com/configuration/memory) · [LangGraph 写入时机](https://docs.langchain.com/oss/python/concepts/memory#writing-memories) · [LangMem 写入机制](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/#writing-memories)

OpenClaw 还把「是否值得进入长期笔记」做成了可观察的规则。Agent 先写每日观察，默认的后台任务根据候选条目的评分、被找回的频率和查询的多样性进行筛选，再把合格内容合并或补入长期笔记。某条观察留在日记里，不代表它每次开聊都占用提示空间。[OpenClaw 后台记忆整理](https://docs.openclaw.ai/concepts/memory#dreaming)

**同叫「检索」，进入模型的材料可能很不同。** Letta 当前的 MemFS 每轮把根目录文件放进系统提示，子目录则靠索引引导 Agent 到文件中查找，默认用普通的文件搜索和读取工具。Hermes 的历史搜索给原话，Mem0 的搜索给提取后的事实，Graphiti 的关系还带时间和来源。工程上，一个能核对的区别是问「你从哪知道的」时，系统能返回当时的原话、文件位置，还是只有后来生成的一句总结。[Letta MemFS](https://docs.letta.com/concepts/memfs) · [Hermes 历史搜索](https://hermes-agent.nousresearch.com/docs/user-guide/sessions#session-search-tool) · [Mem0 搜索算法](https://docs.mem0.ai/migration/oss-v2-to-v3#how-the-new-algorithm-works) · [Zep 事实来源](https://help.getzep.com/v4/facts)

**面向用户的记忆功能，只能按厂商公开的层次解释。** 以 ChatGPT 为例，OpenAI 公开说明改进版记忆持续更新相关背景的摘要，旧版支持逐条保存记忆。产品会在有助于回答时查找历史，用户可以纠正过时信息，部分回答显示参考来源。帮助文档足以确认这些产品行为，底层数据库、索引类型和排序算法仍属未知。[OpenAI 对 ChatGPT 记忆的说明](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
