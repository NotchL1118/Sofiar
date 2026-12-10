# 写一个 Extension

Sofia 的一切功能都是 Extension；内核只提供 `SofiaAPI`。本文是上手路径，接口的权威定义在 `packages/core/src/types.ts`，设计与取舍在 [`architecture.md`](./architecture.md) §8。

## 最小骨架

```ts
import { defineExtension } from "@sofia/core"

export default defineExtension<{ greeting?: string }>({
  name: "hello",                                   // /^[a-z][a-z0-9-]{0,23}$/，全局唯一；也是工具前缀和 dataDir 目录名
  configSchema: { type: "object", properties: { greeting: { type: "string" } } },  // 内核据此校验，桌面设置据此生成表单
  setup(sofia) {
    // 这里只做注册。联网、开端口、起定时器放进 start；清理放进 shutdown。
    sofia.on("start", () => {})
    sofia.on("shutdown", () => {})
  },
})
```

在 `config.json` 的 `extensions` 里加 `{ "use": "<包名或相对数据目录的路径>", "config": {…} }`。数组顺序就是 hook 执行顺序和 Section 顺序。本地 `.ts` 文件免编译。官方扩展要同时加进 `packages/daemon/package.json` 的 dependencies，否则 daemon 解析不到包名。

## 照着哪个抄

| 想做的事 | 参考 | 用到的 API |
|---|---|---|
| 往系统提示词里放一段少变的内容 | `ext-persona` | `registerSection` |
| 接一个聊天平台 | `ext-telegram`（轮询）、`ext-desktop`（开端口） | `registerChannel`、`signal`、`registerTool`、`secret` |
| 给她一个工具 | `ext-web` 的网页搜索与读取 | `registerTool` |
| 让她主动想起一件事 | `ext-heartbeat` | `signal`（`source.kind: "internal"`） |
| 在压缩时做事 | `ext-compaction`、`ext-memory-md` | `on("before_compact")`、`on("compacted")`、`complete` |
| 旁观她的行为 | `ext-trace`、`ext-desktop` | `events.subscribe` |
| 给桌面设置加页面 | `ext-usage` | `contribute("panel")` |
| 检索式记忆 | 尚无；用 `on("run_start")` 返回 `{ recall }` | `timeline.query` |

`sofia.complete(context)` 使用主对话模型。扩展可在 `configSchema.properties` 中用 `model: modelRefSchema("模型用途")` 声明可选的 `ModelRef` 字段，再用 `sofia.complete(context, { model: sofia.config.model })` 发起请求。工具可通过 schema 上的 `xSofia: "model-ref"` 识别该字段。

从 `@sofia/core` 导入 `secretRefSchema`，在 `configSchema.properties` 中用 `apiKeySecret: secretRefSchema("MY_API_KEY", "API Key 的密钥名")` 声明命名密钥。扩展在 `setup` 中调用 `sofia.secret(sofia.config.apiKeySecret ?? "MY_API_KEY")` 读取密钥。桌面设置根据 `xSofia: "secret-ref"` 显示有效密钥名的状态，并可直接将密钥值保存到 `secrets.json`。`config.json` 只保存可选的密钥名覆写。

## 给桌面设置加 Panel

在 Extension 的 `setup` 中调用 `sofia.contribute("panel", def)`，同一 Extension 多次投递时采用最后一次。可以只提供接口，也可以附带一个页面。下面的 Extension 通过 `GET /api/ext/example/status` 返回当前 Run。

```ts
import { fileURLToPath } from "node:url"
import { defineExtension } from "@sofia/core"
import type { PanelDef } from "@sofia/panel"

export default defineExtension({
  name: "example",
  setup(sofia) {
    sofia.contribute("panel", {
      routes: { "GET /status": () => ({ run: sofia.currentRun() ?? null }) },
      page: {
        entry: fileURLToPath(new URL("../dist/panel/index.js", import.meta.url)),
        title: "运行状态",
        icon: "activity",
      },
    } satisfies PanelDef)
  },
})
```

将示例放在扩展的 `src/index.ts`。主入口 `@sofia/panel` 只导出类型，`import type` 在 jiti 加载 Extension 时被擦除。路由键按方法和路径精确匹配，参数通过 `query` 或 JSON 请求体传入。页面入口须为绝对路径，入口所在目录专用于公开的构建产物，启用 `@sofia/ext-desktop` 后，可通过桌面端口的 `/panels/<扩展名>/` 加载这些文件。

把浏览器源码放在 `panel/`。React 页面的 `panel/index.ts` 引入自己的样式（如 `import "./panel.css"`），再从 `@sofia/panel/react` 引入 `reactPage`，用 `export default reactPage(Page)` 导出。组件通过 `ctx.api("/status", { signal })` 访问自己的接口，可用 `ctx.events.subscribe` 订阅外壳收到的事件，卸载时取消订阅。其他框架可默认导出实现 `mount(el, ctx)` 的 `PanelPage`，并返回卸载函数。

Vite 使用 library 模式，JS 入口约定为 `dist/panel/index.js`，独立的样式文件名为 `dist/panel/index.css`。在 `panel/vite.config.ts` 中设置 `root: import.meta.dirname`、`build.outDir: "../dist/panel"` 和 `build.emptyOutDir: true`。React 随页面打包，须设置 `define: { "process.env.NODE_ENV": JSON.stringify("production") }`，在构建时替换浏览器中无法读取的环境变量。页面使用独立的 `panel/tsconfig.json`（DOM、`jsx: "react-jsx"`、Bundler 模块解析），包的 `typecheck` 同时检查 Node 和浏览器代码。完整配置见 [ext-usage 的 Panel](../packages/ext-usage/panel)。

桌面客户端统一加载纯 CSS 的 `@sofia/panel/base.css`。页面可直接使用主题变量、`panel`、`btn`、`error-box` 等公开类，自己的类名以扩展名开头（如 `usage-chart`）。可依赖的类以[公开样式类清单](../packages/panel/README.md#公开样式类)为准。共享组件的 JS 打进各 Panel，样式由外壳提供，组件结构和样式一起变更时应同步重建外壳与 Panel。

新建带页面的官方扩展时，照 `packages/ext-usage` 补齐这几处：

1. `package.json`：scripts 加 `"build:panel": "vite build -c panel/vite.config.ts"`，`typecheck` 改为 `tsc -p tsconfig.json && tsc -p panel/tsconfig.json`；devDependencies 加 `@sofia/panel`、`react`、`react-dom`、`@types/react`、`@types/react-dom`、`vite`、`typescript`（版本与 ext-usage 一致）。
2. 复制 `panel/vite.config.ts`、`panel/tsconfig.json`，写 `panel/index.ts` 与页面组件。Vite 配置使用 `@sofia/panel/vite` 的 `browserDirectives` 在浏览器构建时移除 Radix 和 Lucide 的 React 服务端组件边界标记。
3. 根目录 `package.json` 的 `build` 脚本加上 `pnpm --filter <包名> build:panel`。
4. 页面里的纯逻辑测试放在 `panel/**/*.test.ts`，并加进该包 `vitest.config.ts` 的 `include`（见 ext-trace）。

首次克隆后在根目录运行 `pnpm build`。开发页面时运行 `pnpm --filter @sofia/ext-usage build:panel --watch`（替换为自己的包名），构建结束后刷新桌面窗口。桌面客户端重新请求页面列表，按当前入口文件的修改时间加载模块和样式。缺少入口时，`ext-desktop` 记录警告，已注册的接口仍可使用。修改 Node 侧的投递或路由后须重启开发 Daemon。

## 容易踩的地方

- **Section 要字节稳定。** provider 每个 Run 都会被调用，返回值一变就产生补丁、打掉 prompt cache。每次都变的东西（时间、检索结果）用 Recall 或 Signal，不要放 Section。
- **工具名只写动作。** `registerTool({ name: "send" })` 得到 `telegram_send`；在 Section 里提到工具时用返回值里的 `name`。工具增删只在下一个 Run 生效。
- **hook 会超时。** 被 await 的 hook 默认 10 秒（`before_compact` / `compacted` 120 秒），超时或抛异常只是被跳过并记一条 `hook{error}`。耗时的事在 `run_end` 里要自己异步去做。
- **需要返回值用 hook，只想知道发生了什么用事件流。** 事件流订阅者不能影响主流程。
- **`isOwner` 只能依据平台账号 ID**，绝不依据显示名。
- **`deliver` 里自己重试。** 它最终 reject 才算投递失败（她会收到一条 notice）；没连上客户端这类"没人听"的情况应当 resolve。
- **`dataDir` 是扩展私有的**（`<home>/ext/<name>/`）；`home` 下的共享文件（persona.md、memory.md）只读自己负责的那个。

## 测试

用 `packages/core/test/harness.ts`：`setup()` 给一个带 faux 模型的内核，`t.reply(...)` 脚本化模型回复，`fakeChannel()` 记录投递。任一 `packages/ext-*/test/` 都是现成的例子。手动试用一律 `SOFIA_HOME=~/.sofia-dev`（见 AGENTS.md）。
