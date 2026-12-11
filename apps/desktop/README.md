# Sofia 桌面伴侣

桌面窗口通过本机 WebSocket 连接 daemon 的 `@sofia/ext-desktop`，对应私聊 `desktop:direct:main`。多个窗口共享对话。离开后再打开，窗口会从时间线取回期间收到的回复和留言。

## macOS 应用

在 Mac 上安装 Node.js 24 或更新版本和提供 `swiftc` 的 Xcode 命令行工具。运行 `pnpm install` 后，从仓库根目录执行以下命令。脚本使用已安装的 Electron 和 pnpm 的本地缓存，离线打包桌面窗口、daemon、屏幕监控助手和官方 Panel。

```sh
pnpm --filter @sofia/desktop package
```

产物为 `apps/desktop/release/Sofia.app`，使用本机临时签名（ad hoc）。打包时会用临时数据目录执行 daemon 的 `check` 并校验签名。双击应用即可用 Electron 自带的 Node 运行内置 daemon，数据与配置从 `~/.sofia` 读取。手动验证时指定开发数据目录。

```sh
SOFIA_HOME=~/.sofia-dev apps/desktop/release/Sofia.app/Contents/MacOS/Electron
```

## 启动与开发

使用 Node.js 24 或更新版本，在仓库根目录安装依赖并启动热更新窗口。

```sh
pnpm install
pnpm dev                                 # Vite + Electron，默认数据目录 ~/.sofia-dev
SOFIA_HOME=~/.sofia-dev pnpm --filter @sofia/desktop start  # 构建并启动开发实例
pnpm --filter @sofia/desktop build       # 生成 apps/desktop/dist/
SOFIA_HOME=~/.sofia-dev pnpm --filter @sofia/desktop electron  # 打开已构建的窗口
pnpm --filter @sofia/desktop typecheck
pnpm --filter @sofia/desktop test
```

`pnpm dev` 在回环地址启动 Vite，再用实际监听地址打开 Electron。Electron 托管的开发 Daemon 自动允许该来源。可通过 `SOFIA_HOME` 指定其他开发数据目录。开发单个扩展页面时，在另一个终端运行 `pnpm --filter @sofia/ext-usage build:panel --watch`（替换为对应包名），构建完成后刷新窗口。首次克隆后运行 `pnpm build` 生成所有官方 Panel。

打开应用时，启动器会为缺少配置的目录创建默认 `config.json`。如果该目录的 `daemon.lock` 指向存活进程，启动器会连接它。新建配置需要在「设置 → 模型」中选择主对话模型，然后可手动启动后台服务。可在「常规」启用自动启动。独立运行的开发 Daemon 如需允许 Vite 访问，可在启动时设置 `SOFIA_DESKTOP_DEV_ORIGIN` 为 Vite 打印的完整来源。

聊天和管理接口共用桌面扩展配置的端口，默认 47822。`SOFIA_DESKTOP_URL` 可覆盖客户端连接地址。以下示例使用 47999 端口。

```sh
SOFIA_HOME=~/.sofia-dev SOFIA_DESKTOP_URL=ws://127.0.0.1:47999 pnpm --filter @sofia/desktop start
```

打开应用时默认显示聊天窗口。在「设置 → 常规 → 启动与窗口」的「启动时显示」可改为桌宠，或「上次的模式」，即最近一次通过菜单栏、快捷键或按钮主动切换到的模式。关窗自动转成的桌宠不计入。在 macOS 上，关闭聊天窗口默认切换到桌宠模式（Overlay）。在同一处关闭此偏好后，关窗会隐藏形象。菜单栏的 **显示 Sofia** 恢复聊天窗口，**桌宠模式** 切换两种模式，**隐藏形象** 暂停显示。Sofia 在前台时按 ⌘Q，或选择菜单栏的 **退出 Sofia**，会退出应用并停止托管的 daemon。独立启动的 daemon 会继续运行。按 ⌘, 可打开设置。菜单栏还提供后台服务的状态与启停操作。

## 聊天窗口

场景铺满整个聊天窗口。拖动顶栏可移动窗口，点击右上角的「场景」可选择布局和背景。背景默认「跟随主题」，浅色主题用「暖阳书房」，深色主题用「静谧夜空」。深色主题下的「暖阳书房」会换成台灯与月光的夜晚版本。手动选择这两个场景中的任意一个，或选择「黄昏窗边」「柔雾流光」，即可固定背景。场景插画在 `src/scenes/`，开启「减少动态效果」时星光闪烁和光晕流动会停止。

默认的「并排」布局在左边显示 Sofia 全身，脚下标有名字和状态，右边的半透明面板显示完整对话和输入框。「剧场」把镜头拉近，对话卡显示本轮 Sofia 的全部回复。你刚发的文字和图片在卡片上方。鼠标悬停或键盘聚焦自己的气泡时，旁边会显示发送时间。在 Sofia 的卡片上做同样操作，右上角会显示本轮最后一条回复的时间。非当天的消息也显示日期。Sofia 主动发来消息时，卡片标有「主动留言」。点击顶栏的「对话记录」可在右侧查看完整记录，输入框随之移到记录下方。点击抽屉右上角的 ×、按 Esc 或再次点击「对话记录」即可收起抽屉。

右上角的「舞台」开关控制 Sofia 的形象。隐藏舞台后，场景仍在，对话面板居中，左上角显示头像、名字和状态。窗口窄于 600px 时会自动隐藏舞台，拉宽后恢复原先的选择。桌面应用中随时可点击「桌宠模式」切换到 Overlay。使用自定义数据目录时，悬停在顶栏的 DEV 标记上可查看完整路径。

桌宠默认显示半身。平时 Sofia 双手垂在身侧，贴在屏幕侧边时偶尔会背手探头。思考回复时，她会抬起右手轻托下巴。思考结束后，她会恢复原先的姿态。Sofia 也可以随回复改变表情、姿态、手势、视线和镜头距离。这些状态会在连续空闲且没有说话 30 秒后平滑恢复为默认（自然站姿、`neutral` 表情、取消脸红、默认视线与镜头），新的指令会重新计时。切换到得意（`smug`）时，她会先 wink 约 1.5 秒，再保持半眯眼的笑容。点按或抚摸头顶、脸颊、躯干和手会触发本地反应。切换窗口时保留当前表情、脸红和姿态。

默认视线下，Sofia 会看向移动中的鼠标：眼睛先转，头随后小幅跟上。鼠标停下约 3 秒后，她转回来看你。桌宠模式跟随整个屏幕上的鼠标，主窗口只跟随窗口内的鼠标。她自己指定了别的视线，或正在播放点头、歪头等用到头部的动作时，头部不跟随鼠标；思考、犯困和探头时只有眼睛轻微跟随。「设置 → 形象」的「视线跟随鼠标」可关闭此功能。

没有指令时，客户端会补一些不带情绪的细微动作：说话时轻轻点头、侧头，空闲时每隔 8 到 20 秒挪一下重心、看看别处或稍微歪头。带情绪的动作只来自 Sofia 的指令和触碰反应。

桌宠头顶依次显示实时对话。Sofia 的气泡靠左，自己的杏色气泡靠右。新消息出现时会滚到最新一条，也可向上滚动阅读长消息或较早的气泡。普通对话气泡默认在 10 秒后淡出，鼠标悬停或键盘焦点停在气泡区时暂停计时。在「设置 → 形象 → 桌宠」可选 5、10、20、30 秒或常驻。Sofia 的主动留言（包括自动看屏幕后的感想和心跳问候）持续显示。悬停或聚焦留言后，点击右上角的 × 可逐条关闭。发送回复或返回聊天窗口会清除桌宠上的主动留言，对话记录仍可查看。开启「专注勿扰」会清空头顶气泡，并暂停显示新气泡与触碰唤醒。

桌宠窗口默认使用标准尺寸（320×490px），「设置 → 形象」中也可选小号（260×420px）或大号（380×560px）。悬停在桌宠上会显示底部操作胶囊，左侧可拖动形象、打开快速回复、返回聊天窗口，分隔线右侧可切换专注勿扰或隐藏形象。按住拖动把手可自由拖到桌面或任意屏幕的任意位置；若外接显示器断开导致桌宠完全落在屏幕外，会自动回到主屏幕内。单击气泡可快速回复，双击可返回聊天窗口。默认快捷键为 ⌘⇧S（Windows 和 Linux 为 Ctrl+Shift+S），可在「设置 → 常规」更换或关闭。

尚未选择主对话模型时，点击「去配置模型」进入模型设置。服务停止时可点击「启动后台服务」或打开「服务设置」。配置文件有误时，「去检查配置」会打开「高级」设置。其他启动错误可点击「重试启动」。两种错误都可通过「查看错误详情」打开「常规」查看服务日志。连接已运行的服务时，意外断开会自动重试，也可在消息区手动重连。

在完整对话中，Sofia 的灰色气泡靠左，自己的浅杏色气泡靠右。悬停可见发送时间，跨天或相隔超过五分钟时显示时段分隔。主动发来的气泡上方标有「主动留言」。Sofia 思考时会显示三个跳动的点，开始说话后状态变为「正在输入…」。

在底部悬浮输入框中按 Enter 发送，Shift + Enter 换行。回复期间可点击停止按钮。可通过选择、粘贴或拖入添加最多 4 张图片。最长边超过 1600px 时会按比例缩放并以质量 0.85 编码为 WebP，必要时回退 JPEG。点击缩略图可放大，Esc 关闭预览。

点击「添加图片」旁的「开启新会话」可直接请求开始新会话。主窗口和桌宠快速回复都支持输入 `/` 查看命令提示。用 ↑ / ↓ 选择，Tab 或 Enter 补全，Esc 关闭提示。输入完整的 `/new` 后按 Enter 发送。新会话从全新的上下文开始，之前的对话仍可在时间线中查看。

## 设置

按 ⌘,、点击聊天顶栏的齿轮或选择菜单栏的 **设置…** 进入设置。点击「返回聊天」或按 Esc 返回之前的对话。

| 分组 | 页面与操作 |
| --- | --- |
| 应用 | 「常规」显示服务模式、状态、PID、服务日志和数据目录，可启动、重启或停止托管服务。「常规」还可设置启动时显示的模式、关窗行为和全局唤起快捷键。「外观」可设置界面主题，在「陪伴舞台」选择布局、场景和是否显示舞台。「形象」可选择形象模型，调整桌宠的尺寸、气泡停留时长和勿扰状态。 |
| 配置 | 「供应商」「模型」「扩展」「密钥」「高级」共用一份草稿。桌面窗口通过本地启动器读取配置与密钥状态，服务停止时也可编辑和保存。服务运行时可选择「仅保存（重启生效）」或「保存并重启服务」。 |
| 陪伴与数据 | 「运行概览」显示当前运行状态、扩展状态和实时事件，可选择「停止当前运行」「立即压缩」或「开启新会话」，确认后执行。「时间线」提供「对话卡片视图」和「明细检查视图」，可搜索记录、按 Room 或类型筛选、加载更早记录及预览图片。卡片之间的横幅标记新会话的起点。 |

「常规 → 后台服务」中的「服务日志」显示数据目录下 `daemon.log` 的最近 300 行，并跟随新日志。点击启动或重启、遇到配置或启动错误时会自动展开。显示「已锁定最新」时，新日志会自动滚入视野。向上滚动可暂停跟随，点击「滚到底部」可恢复。可拖动调整高度或复制当前内容。「清空视图」仅清除当前显示，日志文件会保留。托管服务在写出日志前退出时，这里也会显示启动错误。

「供应商」可添加内置或自定义服务，并管理各自的 API Key。「模型」可选择主对话模型与扩展专用模型。「扩展」中声明了命名密钥的扩展可直接内联查看状态、保存或移除文件密钥。「密钥」汇总命名密钥在文件或环境变量中的设置状态，已有值不会回传。「高级」可编辑内核预算、压缩策略与原始配置 JSON。

连接服务后，桌面窗口通过 `/api/panels` 发现已加载扩展提供的页面，按扩展加载顺序加入「陪伴与数据」。例如，人设设定可编辑与预览人设文件，Trace 轨迹可按 Room 和 Run 查看执行步骤、各阶段耗时与 Token 统计，用量统计可按时间范围查看请求数、费用、Token 和缓存命中率。开发其他 Panel 的方法见[扩展文档](../../docs/extending.md)。

### 屏幕监控

屏幕监控默认关闭，自动间隔默认为 10 分钟。开启前在 macOS「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」授予屏幕录制权限。macOS 提示重新打开应用时，退出后再打开。桌面启动器将开关、间隔和不看名单保存在 Electron 用户目录的 `glance.json`。

设置位于「设置 → 应用 → 屏幕监控」。尚未请求过权限时，页面上的「请求授权」会先试看一次，由此触发系统授权框。开启后，聊天输入框工具栏和桌宠的悬停图标中会多出「让 Sofia 看一眼屏幕」，点击后以 Owner 发言把当前屏幕发给她；每次她看到屏幕，形象上方会短暂浮现一只眼睛。

截图取鼠标所在的显示器，包括同一屏幕上的 Sofia 窗口。「不看名单」按前台应用匹配，位于后台的应用仍可能出现在画面里。发送给 Sofia 的截图会作为图片保留在时间线中，设置里的「试看」只在桌面客户端预览。

macOS 上，`pnpm dev` 和桌面包的 `start` 会用 `swiftc` 编译 `native/glance-helper.swift` 至 `native/build/glance-helper`。直接运行已构建的窗口时，也可手动运行 `node apps/desktop/scripts/build-glance-helper.mjs`。打包后助手位于 `Contents/Resources/glance-helper`，用于读取前台应用及窗口标题，或列出正在运行的应用。读取不到标题时返回空字符串。

## 文件布局

| 路径 | 职责 |
|---|---|
| `main.cjs`、`preload.cjs` | Electron 窗口、macOS 菜单栏、隐藏窗口冒烟检查，以及沙箱内的 `window.sofiaLauncher` 接口 |
| `glance.cjs`、`native/glance-helper.swift` | 屏幕监控设置、截图调度、屏幕监控连接及 macOS 前台应用查询 |
| `daemon-manager.cjs` | 读取本地配置和 PID 锁，管理子进程的启动、重启、退出与最近 200 行输出 |
| `daemon-log.cjs` | 读取 `daemon.log` 的最近 300 行，跟踪追加和轮转，将新增日志送到服务日志 |
| `local-host.cjs` | 调用 daemon 与桌面扩展的接口，供窗口离线管理配置、扩展和密钥 |
| `asset-protocol.cjs` | 解析 `sofia-asset://builtin/` 的内置资源与 `sofia-asset://avatars/` 的自定义资源 |
| `scripts/package-mac.mjs` | 使用已安装的 Electron 打包并签名 macOS 应用 |
| `index.html`、`vite.config.ts` | 严格 CSP 与相对资源路径，可直接用 `file://` 加载构建产物 |
| `src/main.tsx`、`src/App.tsx`、`src/styles.css` | React 入口与平台样式、顶栏、主题配色、拖放遮罩和图片预览 |
| `src/Stage.tsx`、`src/OverlayApp.tsx`、`src/avatar/` | 两种窗口共用 VRM 加载、动作混合、表情、触碰与渲染循环 |
| `src/ChatStream.tsx`、`src/Composer.tsx` | 气泡、时段分隔、主动留言标签、历史翻页的滚动位置，以及输入、附件和停止控件 |
| `src/preferences.ts` | 主题、舞台布局与背景，以及桌宠气泡停留时长的本地偏好 |
| `src/config/`、`src/Overview.tsx`、`src/timeline/`、`src/PanelHost.tsx` | 共享配置草稿、运行概览、时间线与动态扩展页面 |
| `src/useLauncher.ts`、`src/AppPreferences.tsx` | 启动器接口与应用偏好，通过独立的日志订阅更新服务日志 |
| `src/useDesktop.ts`、`src/protocol.ts` | WebSocket 连接、自动重试、历史与实时消息解析、消息确认及回复状态 |
| `src/markdown.tsx`、`src/images.ts` | 将 Markdown 转成 React 元素、安全外链、代码复制与图片处理 |
| `assets/icon.png` | 珊瑚橙底的 Sofia 头像，供 macOS 应用、Dock、Electron 窗口和网页标签使用 |
| `assets/tray.png`、`assets/tray@2x.png` | macOS 菜单栏的彩色头像，普通屏和 Retina 屏分别使用 18 和 36 像素版本 |
| `packages/ext-desktop/src/index.ts`、`history.ts` | daemon 中的桌面 Channel、形象工具、主动留言和只读历史投影 |

## WebSocket 协议

聊天连接使用 `ws://127.0.0.1:47822/`，每帧是包含 `type` 的 JSON 对象。同一端口还提供事件 WebSocket `/api/events`、HTTP 管理接口和 Panel 资源。Host 须为带监听端口的 `127.0.0.1` 或 `localhost`。Origin 可省略，或为 Electron 的 `file://`、与 Host 匹配的 HTTP 来源、`allowedOrigins` 中完整列出的 HTTP(S) 来源或启动时指定的开发来源。

### 窗口发给 daemon

| type | 字段 | 行为 |
|---|---|---|
| `hello` | `capabilities: { emotions, postures, gestures }`（名称数组）、`presence: { mode, posture, emotion, blush, dnd }`、`historyLimit?` | 当前窗口在形象加载后上报能力与状态，服务依次返回最新一页 `history` 和当前 `run_state`。重连时重新握手 |
| `presence` | `mode`、`posture`、`emotion`、`blush`、`dnd` | 更新桌面形象的当前状态 |
| `touch` | `zone`、`kind`、`count` | 上报近期同一区域的点按或抚摸次数 |
| `history` | `beforeSeq?`、`limit?` | 正整数游标只取严格早于该 seq 的消息。每页目标气泡数默认 40，可设为 1 到 100。同一 seq 的气泡整组返回，可能超过目标数 |
| `say` | `text?`、`images?: { data, mimeType }[]`、`clientId?` | 纯文字去掉首尾空白后恰为 `/new` 时请求开启全局新会话，来源记为 `desktop /new`。其余有效内容生成 high 优先级的 Owner Signal，所有窗口收到确认。图片 data 为纯 base64。服务接受前 8 张中的合法图片，每张受 `maxImageChars` 限制 |
| `stop` | 无 | 清空尚待发送的气泡并中止当前 Run。发送新的 `say` 会保留已排队的气泡 |
| `new_session` | 无 | 聊天输入框的「开启新会话」按钮请求开启全局新会话，来源记为 `desktop button` |

### daemon 发给窗口

| type | 字段 | 行为 |
|---|---|---|
| `history` | `items: { seq, id, role, text, images?, at, proactive?: true }[]`、`hasMore`、`reset` | 仅发给请求窗口。无游标时重置列表，带游标时向上补页并保持阅读位置。主动留言的每个气泡带 `proactive: true` |
| `user_message` | `item`、`clientId?` | 广播 Owner 的消息。实时 item 的 seq 为 0，id 与 Signal 一致。发送窗口凭 clientId 确认已就地显示的气泡 |
| `session` | `at` | 新会话开启后广播，聊天流显示「新会话」分割线。分割线之前的消息仍可翻阅。空会话中再次发送 `/new` 会跳过此次请求 |
| `run_state` | `status`（`idle`、`thinking` 或 `speaking`）、`silenced?` | `thinking` 显示思考提示，`speaking` 显示「正在输入…」。桌面 Run 结束且已排队的气泡发完后回到 `idle`。成功消费 Owner 的消息且整轮没有发言时附带 `silenced`，静默提示约 5 秒 |
| `reply_end` | `text`、`at`、`proactive?` | 每帧显示一个完整气泡。主动留言带 `proactive: true`。旧帧缺少时间戳时取窗口收到消息的时间 |
| `cue` | `cue: { emotion?, blush?, posture?, gesture?, gaze?, distance? }` | 将同一个 Cue 中的各项变化一起交给形象 |
| `error` | `message` | 显示行内错误提示。输入状态由 `run_state` 更新 |

聊天消息的 `role` 为 `"me"` 或 `"her"`。历史页中的新会话分割线带 `role: "session"` 和 `text: "新会话"`，同样按 seq 排序和翻页。`at` 为 Unix 毫秒。`desktop_send` 的留言和桌面内部唤醒触发的直接回复都带 `proactive: true`。Owner 发言后的普通回复省略此字段。除握手、分页和单个请求错误外，实时消息广播给所有连接窗口。

### 屏幕监控连接

Electron 主进程在 daemon 运行时单独连接同一个 `/`，重连时上报 `glance_hello`。聊天窗口仍用自己的 `hello` 上报形象能力。截图使用 `image/jpeg` 和纯 base64 数据，与聊天图片共用 `maxImageChars` 限制。

| 方向 | type | 字段与行为 |
|---|---|---|
| 主进程 → daemon | `glance_hello` | `available: boolean`、`intervalMinutes: number`。连接成功或可用性、间隔变化时上报。设置开启、权限已授予且助手存在时可用 |
| 主进程 → daemon | `glance` | `source: "auto" \| "owner"`、`image: { data, mimeType }`、`app`、`title`、`at`。自动截图唤醒桌面回合，Owner 的截图以图片发言广播 |
| daemon → 主进程 | `glance_request` | `id`。调用 `desktop_glance` 时发给一个可用的截图连接 |
| 主进程 → daemon | `glance_result` | `id`、`image?: { data, mimeType }`、`app?`、`title?`、`blocked?`、`error?`。用同一个 id 回传截图、屏蔽结果或错误，15 秒未回应则超时 |

### 回复与留言

桌面是 Focus Room 时，Sofia 可在普通回复中用空行（仅含空白字符的独立行）来另起一个气泡。普通单换行，以及 Markdown 代码围栏（反引号或波浪号）内的空行都保留原样。扩展为每条 assistant 消息分别解析文字增量，读到空行末尾的换行符就将前一段加入发送队列，`deliver` 时收尾。没有空行的回复形成一个气泡。

第一个气泡立即发送，后续气泡按顺序出现。`ext-desktop` 配置中的 `pacing` 默认启用（`enabled: true`）。每次间隔取 `baseMs + perCharMs × 下一条正文长度`，以 `maxMs` 为上限，再随机浮动 ±15%。三个默认值依次为 100、12、500 毫秒。关闭 `pacing.enabled` 或没有在线窗口时跳过等待。

扩展启动即注册 `desktop_send({ messages: string[] })` 与 `channel:desktop`。每个数组元素是一条独立留言。例如 `desktop_send({ messages: ["到家了。", "你呢？"] })` 依次发送两个气泡。工具去掉各项首尾空白，跳过空项，整组为空或超过 10 条时报错。成功结果的 `details` 为 `{ room, messages: [{ text, at }, …] }`。离线时仍将留言记入 Timeline，窗口下次打开即可看到。

### 形象工具与历史

`desktop_act` 和气泡开头的 `[act: …]` 共用当前形象上报的能力。`think` 由系统思考状态控制。气泡中可写 `[act: happy, wave]` 或 `[act: emotion=happy、gesture=wave]`，也可用 `posture=名称` 指定姿态。名称和关键字忽略大小写，英文逗号、中文逗号、顿号和空白都可分隔各项。指令随气泡演出，并从正文和回放的聊天记录中移除。`desktop_act` 可单独驱动形象。当前窗口通过 `presence` 和 `touch` 更新桌面感知。

历史直接从 Timeline 投影。扩展只读打开 `timeline.db`，按 seq 倒序扫描，以气泡数为分页目标，再按 seq 升序返回。同一条记录展开的气泡保留原顺序，共用 seq，各有稳定的 id。窗口按 id 去重，使用最早的 seq 作为下一页的 `beforeSeq`。即使一条记录的气泡跨过分页边界，仍会整组出现在同一页。

发送途中重连时，首屏先补上已经弹出的气泡，包括仍在生成的回复或仍在执行的留言工具发出的部分。待发气泡随后按节奏到达。`stop` 清除待发队列；如果该条 assistant 回复已完整写入 Timeline，此后重新读取历史仍会按原文拆条。

- Owner 的消息取自桌面 Room 中来源为 room 的 Signal，保留文字与图片。
- Sofia 的直接回复取自桌面 Room 的 assistant 正文，并按同一 Run 此前消费的 Signal 判断是否为主动留言。历史与实时回复使用同一套分隔规则。过滤思考、工具调用、纯空白、整条 Silence Token 及出错或中止的回复。
- `desktop_send` 的主动留言取自成功的工具结果，按 `details.messages` 的数组顺序显示每条正文和时间。发起留言的 Run 可以关注其他 Room。
- 内部心跳 Signal、Recall、系统补丁、Notice、压缩记录及其他工具结果不进入聊天。后台心跳选择静默时，窗口也不会显示「Sofia 看到了，这次没有回复」。

## ext-desktop 管理接口

| 方法与路径 | 请求或响应 |
| --- | --- |
| `GET /api/status` | `{ run, extensions }`。空闲时 run 为 null，活动 Run 带 `id` 和可选的 `focusRoom` 对象。扩展摘要只含名称和状态。 |
| `GET /api/extensions` | `ExtensionInfo[]`，含 `name`、`status` 和可用的 `use`、`error`、`config`、`configSchema`。已停用的扩展也可提供配置定义。 |
| `GET /api/catalog` | `builtinProviders` 列出内置服务及模型的上下文窗口、最大输出和推理能力。`supportedApis` 和 `officialExtensions` 为 Provider 与扩展选择器提供选项。 |
| `GET /api/config`、`PUT /api/config` | 读取或写入完整 SofiaConfig。校验失败返回 HTTP 400 和 `{ error }`。 |
| `GET /api/secrets`、`PUT /api/secrets` | GET 返回 `{ providers: Record<id, { inFile, env? }>, keys: [{ name, inFile, inEnv }] }`。PUT 接受 `{ providers?, renameProvider?, set?, remove? }`，分别管理供应商 API Key 与扩展命名密钥。 |
| `POST /api/stop`、`POST /api/compact`、`POST /api/session`、`POST /api/restart` | 中止当前 Run、请求 Compaction、请求开启新会话（来源为 `overview`）、请求重启 Daemon。成功响应为 `{ ok: true }`。 |
| `GET /api/timeline` | 支持 `limit`、`room`、`runId`、`types`、`since`、`until` 和 `beforeSeq`。结果按 seq 升序。用已加载的最小 seq 作为排他游标读取更早条目。 |
| `GET /api/timeline/<seq>/images/<index>` | 返回指定条目的图片二进制数据。图片块按出现顺序从 0 编号，空图片或无效图片仍占一个序号。条目或图片不存在、图片无效时返回 404。 |
| `GET /api/timeline/meta` | `{ rooms, runs }`，runs 以 Run ID 为键，最多返回最近 500 个 Run，可含 Focus Room ID、开始及结束时间和状态。 |
| `GET /api/panels` | 返回按 Extension 加载顺序排列的页面列表。每项含 `name`、`title`、`entry` 及可选的 `icon`、`css`。资源地址带入口文件的修改时间 `?v=<mtime>`，同目录存在 `index.css` 时返回其地址。 |
| `/api/ext/<扩展名>/<路径>` | 转发给 Extension 在 `routes` 中为该 HTTP 方法和路径注册的 JSON 接口。未匹配到接口返回 404。 |
| `GET /panels/<扩展名>/<文件>`、`HEAD /panels/<扩展名>/<文件>` | 提供 Panel 入口所在目录内的静态文件，文件缺失时返回 404。 |
| `GET /api/ext/persona/file` | `ext-persona` 提供。读取扩展启动时配置的人设文件，返回 `{ file, exists, content }`。文件尚未创建时，`exists` 为 `false`，`content` 为空字符串。 |
| `PUT /api/ext/persona/file` | `ext-persona` 提供。接受 `{ content: string }`，创建或更新同一文件，返回 `{ ok: true, file }`。 |
| `GET /api/ext/trace/events` | `ext-trace` 提供。支持 `limit`、`runId`、`kinds`、`since`、`until`。返回按 seq 升序排列的事件行，含 `run_id`、`turn`、`ext`、`ms` 及已解析的 `data`。 |
| `GET /api/ext/usage/report` | `ext-usage` 提供。支持 `range`（`today` / `7d` / `30d` / `all`）、`since`、`until`、`tzOffsetMin`。返回 `range`、`hasDb`、`summary`、`series`、`byModel`、`bySource`。 |
| `WS /api/events` | 每帧一个 SofiaEvent，跳过 message_update 与 tool_execution_update。连接中断后页面自动重连。 |

时间查询使用毫秒时间戳，`types` 和 `kinds` 使用逗号分隔。JSON 响应和 WebSocket 事件均省略图片的 base64，图片块保留 `type`、`mimeType`、空字符串 `data` 和原 base64 的字符数 `omitted`。Timeline 通过上面的二进制图片接口按需加载缩略图。Host 须为带监听端口的 `127.0.0.1` 或 `localhost`。Origin 可省略，携带时须为 `file://`、与 Host 匹配的 HTTP 来源、桌面扩展 `allowedOrigins` 中完整列出的 HTTP(S) 来源或启动时指定的开发来源。跨来源加载 Timeline 图片时使用 `crossOrigin="anonymous"` 发送 Origin。省略 Origin 的图片请求仅接受缺省、`same-origin` 或 `none` 的 `Sec-Fetch-Site`。页面通过 React 文本节点渲染外部数据，人设 Markdown 只生成受支持的 React 元素。

## 更换 VRM 形象

「设置 → 形象」可选择内置形象或导入本地 VRM 文件。也可以把文件放到 `<SOFIA_HOME>/avatars/<名称>.vrm` 或 `<SOFIA_HOME>/avatars/<目录>/model.vrm`。内置的 13 个 VRMA 骨骼动作会适配所选形象，支持的表情取自该 VRM。该页还可调整桌宠尺寸、重置桌宠位置；快捷键在「常规」中管理。

构建后可用隐藏窗口验证设置入口、形象挂载和启动器的停止状态。冒烟模式默认使用临时数据目录与临时 Electron 用户目录。

```sh
SOFIA_DESKTOP_SMOKE=1 SOFIA_DESKTOP_SMOKE_MS=2500 pnpm --filter @sofia/desktop electron
```
