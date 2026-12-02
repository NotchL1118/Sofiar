# Sofia 桌面伴侣

桌面窗口通过本机 WebSocket 连接 daemon 的 `@sofia/ext-desktop`，对应私聊 `desktop:direct:main`。多个窗口共享对话。离开后再打开，窗口会从 Timeline 取回期间收到的回复和留言。

## 启动与开发

在仓库根目录运行，Node.js 版本须为 24 或更新。

```sh
pnpm install
pnpm --filter @sofia/desktop start       # 构建并启动 Electron
pnpm --filter @sofia/desktop build       # 生成 apps/desktop/dist/
pnpm --filter @sofia/desktop electron    # 打开已构建的窗口
pnpm --filter @sofia/desktop typecheck
pnpm --filter @sofia/desktop test
```

聊天需要一个启用了桌面扩展的 daemon。手动测试使用独立的开发数据目录，例如 `SOFIA_HOME=~/.sofia-dev pnpm sofia start --terminal`。开发 daemon 与其他实例同时运行时，给各监听服务分配不同端口。指定桌面端口的例子如下。

```sh
SOFIA_DESKTOP_URL=ws://127.0.0.1:47999 pnpm --filter @sofia/desktop start
```

热更新开发分两个终端运行。将 Vite 打印的完整 HTTP 来源加入开发 daemon 的 `ext-desktop.allowedOrigins`。

```sh
pnpm --filter @sofia/desktop dev
SOFIA_DESKTOP_DEV_URL=http://localhost:5173 pnpm --filter @sofia/desktop electron
```

窗口右上角可设置连接地址并立即重连。「恢复默认」使用页面的 `?url=` 或 `ws://127.0.0.1:47822`。Electron 将 `SOFIA_DESKTOP_URL` 作为初始地址传入窗口。连接地址、主题与舞台折叠偏好保存在 localStorage。首次打开窄于 600px 的窗口会收起舞台。macOS 关闭窗口后可以从 Dock 唤回，退出应用时保存窗口位置和大小。

## 聊天窗口

右上角主题按钮依次切换跟随系统、浅色和暗色。macOS 的舞台侧栏透出窗口后的颜色，其他平台使用不透明的灰色背景。立绘贴齐侧栏底边，以表情和动作回应，说话时身后浮现杏色光晕。拖动舞台或正文的顶栏均可移动窗口。

消息居中排成一列，Sofia 的灰色气泡靠左，自己的浅杏色气泡靠右。悬停可见发送时间，跨天或相隔超过五分钟时显示时段分隔。主动发来的气泡上方标有「留言」。思考时流末显示三个跳动的点，开始说话后顶栏显示「正在输入…」。首次连接、更换地址或手动重连时，连接图标显示黄点。断开后显示红点，自动重试期间保持红色，连上后圆点消失。点击消息区的「重新连接」可立即重试。

在底部悬浮输入框中按 Enter 发送，Shift + Enter 换行。回复期间可点击停止按钮。可通过选择、粘贴或拖入添加最多 4 张图片。最长边超过 1600px 时会按比例缩放并以质量 0.85 编码为 WebP，必要时回退 JPEG。点击缩略图可放大，Esc 关闭预览。

## 文件布局

| 路径 | 职责 |
|---|---|
| `main.cjs` | Electron 窗口、macOS 原生侧栏材质和红绿灯、位置保存、系统浏览器打开外链、隐藏窗口冒烟检查。渲染器启用沙箱与上下文隔离 |
| `index.html`、`vite.config.ts` | 严格 CSP 与相对资源路径，可直接用 `file://` 加载构建产物 |
| `src/main.tsx`、`src/App.tsx`、`src/styles.css` | React 入口与平台样式、顶栏、主题配色、拖放遮罩和图片预览 |
| `src/Stage.tsx`、`src/avatar/types.ts`、`src/avatar/placeholder.ts`、`src/avatar/sofia.png` | 挂载 `SofiaAvatar`，用当前手绘立绘呈现呼吸、表情、动作和说话光晕 |
| `src/ChatStream.tsx`、`src/Composer.tsx` | 气泡、时段分隔、留言标签、历史翻页的滚动位置，以及输入、附件和停止控件 |
| `src/ConnectionMenu.tsx`、`src/preferences.ts` | 连接地址设置、主题与舞台折叠偏好 |
| `src/useDesktop.ts`、`src/protocol.ts` | WebSocket 连接、自动重试、历史与实时消息解析、消息确认及回复状态 |
| `src/markdown.tsx`、`src/images.ts` | 将 Markdown 转成 React 元素、安全外链、代码复制与图片处理 |
| `assets/icon.png` | 深靛紫流星 S 图标，供 Electron 窗口、macOS Dock 和网页标签使用 |
| `packages/ext-desktop/src/index.ts`、`history.ts` | daemon 中的桌面 Channel、形象工具、主动留言和只读历史投影 |

## WebSocket 协议

每帧是包含 `type` 的 JSON 对象。服务仅绑定 `127.0.0.1`。默认接受 Electron 的 `file://` 和省略 Origin 的本机客户端。网页来源须在 `allowedOrigins` 中完整匹配。字符串 `null` 会被拒绝。

### 窗口发给 daemon

| type | 字段 | 行为 |
|---|---|---|
| `hello` | `expressions?`、`motions?`（名称数组），`historyLimit?` | 形象挂载后上报能力。服务向该窗口依次发送最新一页 `history` 和当前 `run_state`。重连时重新握手 |
| `history` | `beforeSeq?`、`limit?` | 正整数游标只取严格早于该 seq 的消息。每页目标气泡数默认 40，可设为 1 到 100。同一 seq 的气泡整组返回，可能超过目标数 |
| `say` | `text?`、`images?: { data, mimeType }[]`、`clientId?` | 图片 data 为纯 base64。服务接受前 8 张中的合法图片，每张受 `maxImageChars` 限制。有效内容生成 high 优先级的 Owner Signal，所有窗口收到确认 |
| `stop` | 无 | 清空尚待发送的气泡并中止当前 Run。发送新的 `say` 会保留已排队的气泡 |

### daemon 发给窗口

| type | 字段 | 行为 |
|---|---|---|
| `history` | `items: { seq, id, role, text, images?, at, proactive?: true }[]`、`hasMore`、`reset` | 仅发给请求窗口。无游标时重置列表，带游标时向上补页并保持阅读位置。主动留言的每个气泡带 `proactive: true` |
| `user_message` | `item`、`clientId?` | 广播 Owner 的消息。实时 item 的 seq 为 0，id 与 Signal 一致。发送窗口凭 clientId 确认已就地显示的气泡 |
| `run_state` | `status`（`idle`、`thinking` 或 `speaking`）、`silenced?` | `thinking` 显示思考提示，`speaking` 显示「正在输入…」。桌面 Run 结束且已排队的气泡发完后回到 `idle`。成功消费 Owner 的消息且整轮没有发言时附带 `silenced`，静默提示约 5 秒 |
| `reply_end` | `text`、`at`、`proactive?` | 每帧显示一个完整气泡。主动留言带 `proactive: true`。旧帧缺少时间戳时取窗口收到消息的时间 |
| `expression`、`motion` | `name` | 交给形象接口处理 |
| `error` | `message` | 显示行内错误提示。输入状态由 `run_state` 更新 |

条目的 `role` 为 `"me"` 或 `"her"`，`at` 为 Unix 毫秒。`proactive` 仅出现在 `desktop_send` 发出的留言上。普通回复、旧版历史和 `user_message.item` 均可省略此字段。除握手、分页和单个请求错误外，实时消息广播给所有连接窗口。

### 回复与留言

桌面是 Focus Room 时，Sofia 可在普通回复中用空行（仅含空白字符的独立行）来另起一个气泡。普通单换行，以及 Markdown 代码围栏（反引号或波浪号）内的空行都保留原样。扩展为每条 assistant 消息分别解析文字增量，读到空行末尾的换行符就将前一段加入发送队列，`deliver` 时收尾。没有空行的回复形成一个气泡。

第一个气泡立即发送，后续气泡按顺序出现。`ext-desktop` 配置中的 `pacing` 默认启用（`enabled: true`）。每次间隔取 `baseMs + perCharMs × 下一条正文长度`，以 `maxMs` 为上限，再随机浮动 ±15%。三个默认值依次为 100、12、500 毫秒。关闭 `pacing.enabled` 或没有在线窗口时跳过等待。

扩展启动即注册 `desktop_send({ messages: string[] })` 与 `channel:desktop`。每个数组元素是一条独立留言。例如 `desktop_send({ messages: ["到家了。", "你呢？"] })` 依次发送两个气泡。工具去掉各项首尾空白，跳过空项，整组为空或超过 10 条时报错。成功结果的 `details` 为 `{ room, messages: [{ text, at }, …] }`。离线时仍将留言记入 Timeline，窗口下次打开即可看到。

### 形象工具与历史

`desktop_expression` 与 `desktop_motion` 的可选名称以最近一次 hello 为准。最后一个窗口断开时撤销这两个工具，桌面留言说明继续有效。工具与 Section 的变化在下一次 Run 生效。

历史直接从 Timeline 投影。扩展只读打开 `timeline.db`，按 seq 倒序扫描，以气泡数为分页目标，再按 seq 升序返回。同一条记录展开的气泡保留原顺序，共用 seq，各有稳定的 id。窗口按 id 去重，使用最早的 seq 作为下一页的 `beforeSeq`。即使一条记录的气泡跨过分页边界，仍会整组出现在同一页。

发送途中重连时，首屏先补上已经弹出的气泡，包括仍在生成的回复或仍在执行的留言工具发出的部分。待发气泡随后按节奏到达。`stop` 清除待发队列；如果该条 assistant 回复已完整写入 Timeline，此后重新读取历史仍会按原文拆条。

- Owner 的消息取自桌面 Room 中来源为 room 的 Signal，保留文字与图片。
- Sofia 的常规回复取自桌面 Room 的 assistant 正文，包括由后台心跳引出的可见问候。历史与实时回复使用同一套分隔规则。过滤思考、工具调用、纯空白、整条 Silence Token 及出错或中止的回复。
- 主动留言取自成功的 `desktop_send` 工具结果，按 `details.messages` 的数组顺序显示每条正文和时间。发起留言的 Run 可以关注其他 Room。
- 内部心跳 Signal、Recall、系统补丁、Notice、压缩记录及其他工具结果不进入聊天。后台心跳选择静默时，窗口也不会显示「Sofia 看到了，这次没有回复」。

## 接入 Live2D

实现 `src/avatar/types.ts` 的 `SofiaAvatar` 接口，在 `src/avatar/placeholder.ts` 导出该实例。可以在 `mount(container)` 中异步加载本地模型，挂载画布并填好 `expressions`、`motions`。挂载结束后窗口用这两组名称发送 hello。用 `setExpression` 和 `playMotion` 驱动模型，`setSpeaking` 接收 `run_state` 是否为 `speaking`，`unmount` 释放画布和模型资源。DevTools 中可用 `window.SofiaAvatar` 检查形象接口。

构建后可用隐藏窗口检查页面和形象挂载。指定独立开发 daemon 的 `SOFIA_DESKTOP_URL` 还可验证连接，输出中 `connected` 表示实际握手情况。

```sh
SOFIA_DESKTOP_SMOKE=1 SOFIA_DESKTOP_SMOKE_MS=2500 pnpm --filter @sofia/desktop electron
```
