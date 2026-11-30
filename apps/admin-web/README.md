# Sofia 管理工作台

`@sofia/admin-web` 使用 Vite、React 19、TypeScript、Tailwind CSS、Radix UI 和 Lucide。启用 `@sofia/ext-admin` 后，Owner 可以在本地工作台查看 Daemon 的运行状态、浏览 Timeline 和调整配置。已加载的 Extension 可通过 Panel 添加接口和页面，如人设设定、Trace 轨迹和用量统计。

## 构建与开发

首次克隆后在仓库根目录安装依赖并构建工作台与官方 Panel，再使用开发数据目录启动 Daemon。

```sh
pnpm install
pnpm build
SOFIA_HOME=~/.sofia-dev pnpm sofia start --terminal
```

打开 [本地管理页](http://127.0.0.1:47820/)。Daemon 通过 `@sofia/admin-web/package.json` 定位包目录，优先提供 `dist/index.html` 和 `dist/assets/`。每次重新构建后，刷新浏览器即可加载新版本。包根目录的 `index.html` 是 Vite 的源码入口，首次通过 Daemon 访问前需要构建。扩展配置的 `staticDir` 可以指向另一份构建产物。外壳静态目录内无对应文件的无扩展名路径返回 `index.html`。

开发时保留上述开发数据目录的 Daemon，在另一个终端运行 `pnpm --filter @sofia/admin-web dev`，打开 Vite 输出的本地地址。Vite 将 `/api`、`/panels` 的 HTTP 请求及 `/api/events` 的 WebSocket 连接代理到 `127.0.0.1:47820`，同时转发本地同源请求的 Host 和 Origin。页面默认使用系统主题，也可在侧栏切换。浏览器在本地保存主题和 Timeline 视图偏好。

工作台启动时和每次 WebSocket 重连后请求 `/api/panels`。已加载 Extension 的页面按加载顺序追加到内置导航之后，地址为 `#/p/<扩展名>`。列表按当前构建产物生成，入口文件缺失时该页不出现在导航中，接口仍可访问。开发 Panel 时可运行 `pnpm --filter @sofia/ext-usage build:panel --watch`，构建结束后刷新页面。

## 页面

| 页面 | 可用操作 |
| --- | --- |
| 概览 | 查看当前 Run、扩展状态和主对话模型。事件流保留最近 500 条，支持按类型或错误筛选、暂停滚动和清屏。顶栏可停止 Run、请求 Compaction 和重启 Daemon。 |
| Timeline | 按 Run 阅读 Signal、Recall、思考过程、工具调用与结果、Sofia 的回复和 Silence Token。切换到列表可查看单条记录及原始 JSON。支持 Room、条目类型、正文搜索和向前分页，默认隐藏 system 补丁。 |
| 扩展管理 | 左栏按 Hook、Section 执行顺序列出扩展，可添加、排序和启停。右栏显示选中扩展的运行状态、错误和配置表单。 |
| 配置中心 | 依次提供供应商设置、模型设置、内核与压缩预算、密钥管理和原始 JSON。与扩展管理共用草稿和保存栏，切换页面后可以继续编辑、放弃修改、仅保存或保存并重启。 |
| 人设设定（`ext-persona` Panel） | 分栏编辑和预览当前生效的人设文件，显示字符数和估算 token 数。切页后返回可继续编辑草稿，若磁盘内容已变化，可选择载入新版或保留草稿。保存后，下个 Run 读取新正文。 |
| Trace 轨迹（`ext-trace` Panel） | 左栏按浏览器本地日期分组，Run 按开始时间从早到晚排列，可按 Room 筛选。打开时，列表定位并选中底部最新的 Run。右侧按 Turn 分组，从上到下展示执行步骤。顶部四轨时间轨（输入 / 模型 / 工具 / 系统）默认按耗时显示，也可切换为等宽显示。每条轨道右侧列出累计耗时、计时次数和耗时占比，并突出累计耗时最长的轨道。点击统计数字可展开该轨道的步骤，再点一步查看详情。单次最多读取最近 20,000 条事件，达到上限时在时间线上标明统计范围。Hook 与调度细节可按需展开，底栏显示 Token、缓存与速率统计。 |
| 用量统计（`ext-usage` Panel） | 汇总主对话 Turn 与各 Extension 发起的 LLM 请求，支持今日 / 近 7 天 / 近 30 天 / 全部切换。顶部展示总请求数（含失败数）、估算总费用（USD，区分未配置单价的自定义模型）与总 Token 及缓存命中率；中部提供费用、Token 堆叠结构、缓存命中率、请求数四视图趋势图；底部按模型与按来源展示分组明细，并随 `llm_request` 事件自动刷新。 |

在「供应商设置」中添加内置或自定义服务并直接设置其专属 API Key（按供应商 ID 存入 `secrets.json` 的 `providers` 中；内置供应商也会自动检测系统环境变量，自定义供应商可留空以访问本地免鉴权服务）。已被模型或预算引用的供应商会标明用途；移除供应商会一并删除其已存密钥，重命名自定义供应商会同步更新模型引用、压缩预算与已存密钥。

「模型设置」通过 `config.model` 指定主对话模型。模型选择器列出已配置或已存密钥的供应商，并保留当前字段已经使用的供应商。扩展配置定义中标有 `xSofia: "model-ref"` 的字段会自动出现在此页。选「跟随主对话模型」会移除该字段，选「单独指定模型」可设置供应商、模型和思考强度。

「密钥管理」页专门管理扩展读取的命名密钥（存放在 `secrets.json` 的 `secrets` 中，如 `TELEGRAM_BOT_TOKEN`）。页面只列出文件及环境变量中的设置状态，已有值不会回传，保存时只提交新输入的值。新写入文件的权限为 `0600`。更新密钥后重启 Daemon 生效。使用「保存并重启」时，页面在配置写入成功后请求重启，然后轮询状态直到服务恢复或等待超时。

## ext-admin 接口

| 方法与路径 | 请求或响应 |
| --- | --- |
| `GET /api/status` | `{ run, extensions }`。空闲时 run 为 null，活动 Run 带 `id` 和可选的 `focusRoom` 对象。扩展摘要只含名称和状态。 |
| `GET /api/extensions` | `ExtensionInfo[]`，含 `name`、`status` 和可用的 `use`、`error`、`config`、`configSchema`。已停用的扩展也可提供配置定义。 |
| `GET /api/catalog` | `builtinProviders` 列出内置服务及模型的上下文窗口、最大输出和推理能力。`supportedApis` 和 `officialExtensions` 为 Provider 与扩展选择器提供选项。 |
| `GET /api/config`、`PUT /api/config` | 读取或写入完整 SofiaConfig。校验失败返回 HTTP 400 和 `{ error }`。 |
| `GET /api/secrets`、`PUT /api/secrets` | GET 返回 `{ providers: Record<id, { inFile, env? }>, keys: [{ name, inFile, inEnv }] }`。PUT 接受 `{ providers?, renameProvider?, set?, remove? }`，分别管理供应商 API Key 与扩展命名密钥。 |
| `POST /api/stop`、`POST /api/compact`、`POST /api/restart` | 中止当前 Run、请求 Compaction、请求重启 Daemon。成功响应为 `{ ok: true }`。 |
| `GET /api/timeline` | 支持 `limit`、`room`、`runId`、`types`、`since`、`until` 和 `beforeSeq`。结果按 seq 升序。用已加载的最小 seq 作为排他游标读取更早条目。 |
| `GET /api/timeline/meta` | `{ rooms, runs }`，runs 以 Run ID 为键，最多返回最近 500 个 Run，可含 Focus Room ID、开始及结束时间和状态。 |
| `GET /api/panels` | 返回按 Extension 加载顺序排列的页面列表。每项含 `name`、`title`、`entry` 及可选的 `icon`、`css`。资源地址带入口文件的修改时间 `?v=<mtime>`，同目录存在 `index.css` 时返回其地址。 |
| `/api/ext/<扩展名>/<路径>` | 转发给 Extension 在 `routes` 中为该 HTTP 方法和路径注册的 JSON 接口。未匹配到接口返回 404。 |
| `GET /panels/<扩展名>/<文件>`、`HEAD /panels/<扩展名>/<文件>` | 提供 Panel 入口所在目录内的静态文件，文件缺失时返回 404。 |
| `GET /api/ext/persona/file` | `ext-persona` 提供。读取扩展启动时配置的人设文件，返回 `{ file, exists, content }`。文件尚未创建时，`exists` 为 `false`，`content` 为空字符串。 |
| `PUT /api/ext/persona/file` | `ext-persona` 提供。接受 `{ content: string }`，创建或更新同一文件，返回 `{ ok: true, file }`。 |
| `GET /api/ext/trace/events` | `ext-trace` 提供。支持 `limit`、`runId`、`kinds`、`since`、`until`。返回按 seq 升序排列的事件行，含 `run_id`、`turn`、`ext`、`ms` 及已解析的 `data`。 |
| `GET /api/ext/usage/report` | `ext-usage` 提供。支持 `range`（`today` / `7d` / `30d` / `all`）、`since`、`until`、`tzOffsetMin`。返回 `range`、`hasDb`、`summary`、`series`、`byModel`、`bySource`。 |
| `WS /api/events` | 每帧一个 SofiaEvent，跳过 message_update 与 tool_execution_update。连接中断后页面自动重连。 |

时间查询使用毫秒时间戳，`types` 和 `kinds` 使用逗号分隔。服务端省略图片的 base64，仅返回图片类型、MIME 和省略长度。所有管理接口仅接受匹配本地地址的 Host，以及与该 Host 匹配的 Origin（如有）。页面通过 React 文本节点渲染外部数据，人设 Markdown 只生成受支持的 React 元素。

## 验证

```sh
pnpm build
pnpm test
pnpm typecheck
```
