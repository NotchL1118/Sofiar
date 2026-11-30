# 方案：扩展向管理工作台贡献接口与页面（Panel）

> 状态：**第三版，审核通过，待实施**。本文是 Owner 与 Claude 讨论（grilling）后的结论。
> 经另一位审核者两轮审核，意见均已对照代码核实并吸收，见第 8 节。
> 讨论基于 `feat/v1` 分支的工作区（含未提交的 ext-usage、Trace 改动）。
> 术语以 `GLOSSARY.md` 为准；"Panel" 是本方案新引入的术语。

---

## 0. 给审核者

请重点看：

1. 第 3 节的分层（内核只做"公告板"，Panel 契约归 `@sofia/panel`）是否站得住，有没有更简单的做法。
2. 第 4 节的接口细节，尤其 **4.7「讨论中未覆盖、由 Claude 补充的细节」**：这些 Owner 没逐条确认过。
3. 第 7 节的风险与待定项是否有遗漏。
4. 迁移（第 5 节）会不会丢掉现有功能而没被注意到。
5. 第 8 节对上一轮审核意见的处理是否到位。

项目约束：`docs/architecture.md` 是各包实现的设计；代码与文档不一致时须在同一改动里修正。`pnpm test` 与 `pnpm typecheck` 须通过。手动测试只用 `SOFIA_HOME=~/.sofia-dev`。

---

## 1. 问题

Sofia 的一切功能都是 Extension，内核只暴露 `SofiaAPI`（`packages/core/src/types.ts:326`）。`SofiaAPI` 中**没有扩展与扩展之间的通道**：只有 hook、只读事件流、`home` 下的共享文件。

管理工作台（ext-admin + apps/admin-web）因此与别的扩展硬耦合，三处：

| 耦合 | 位置 |
|---|---|
| 代码依赖 | `packages/ext-admin/src/index.ts:12` `import { queryUsage } from "@sofia/ext-usage"`；ext-admin 的 package.json 依赖 ext-usage；admin-web 的 devDependencies 也有 ext-usage（取 `UsageReport` 等类型） |
| 数据依赖 | `packages/ext-admin/src/index.ts:74` 的 `queryTrace` 直接打开 `trace.db` 写 SQL。trace.db 有两个 schema 知情者，违背 ADR-0009 "单一 schema owner" 的思路 |
| 页面依赖 | `apps/admin-web/src/App.tsx:15` 的 `navigation` 与 `<main>` 写死 Trace、Usage 两页；`useAdmin.ts:80` 专门为 Usage 维护 `usageVersion`；`Timeline.tsx:45,99` 硬链接 `#/trace?run=…` |

后果：今后一个扩展想要自己的管理页面，要同时改该扩展、ext-admin 路由、admin-web 页面三处。

## 2. 目标与非目标

**目标**：一个扩展可以给管理工作台加 HTTP 接口和一个页面，**不改 ext-admin，也不改 admin-web**。

**非目标**（明确不做，理由见第 6 节）：

- 通用的扩展间通信（服务注册表 / 扩展互调）。
- 页面沙箱隔离（iframe）。
- 流式响应、文件下载类接口。
- Panel 页面热更新（HMR）。
- 当时内置页面（概览、扩展管理、配置中心、人设设定、Timeline）的迁移。人设页的后续调整见 Q9。
- Panel 深链（`#/p/<name>?…` 传参）与 Timeline → Trace 的"查看轨迹"跳转。本次删除"查看轨迹"，深链等真有需要时再定（Q25）。

---

## 3. 总体设计

### 3.1 分层

关键认识：**接口的形状由调用方定义**。内核定义 `ChannelDef.deliver`、`SectionProvider`，是因为内核调用它们。而 Panel 的内容（路由、页面）只有 ext-admin 和 admin-web 消费，内核从不读取。所以：

- **内核**只提供一块不透明的"公告板"：扩展投递 `kind → value`，内核按扩展记录、按扩展状态过滤，**不认识 Panel、不读不校验内容**。
- **`@sofia/panel`**（新包）拥有 Panel 的全部契约：投递内容的形状、路由 handler 约定、浏览器页面契约、公开样式类，以及 React 适配器与 UI 组件。
- **ext-admin** 是读取方：校验、挂路由、托管静态文件、列出 Panel。
- **admin-web** 是浏览器外壳：动态导航、加载页面模块与样式、构造 `ctx`、调用 `mount`。

内核做中转仍然必要，它解决两件 admin 自己解决不了的事：

1. **依赖方向**：ext-usage 不 import ext-admin，ext-admin 不 import ext-usage；未启用 admin 的 headless Daemon 不受影响（投递了没人读）。
2. **生命周期**：只有内核知道哪个扩展加载成功、哪个被禁用或报错。投递内容随扩展一起存在、一起消失。

### 3.2 依赖图

```
@sofia/core      ← contribute / host.contributions（不认识 Panel）
   ↑        ↑
ext-usage  ext-admin   ← ext-admin 读 host.contributions("panel")
ext-trace     │
   │          │（仅类型）
   └──→ @sofia/panel ←── admin-web（实现浏览器侧契约；内置页面也用它的组件与样式）
```

`@sofia/panel` 的主入口**只有类型**（没有运行时导出，见 4.2），所以 ext-usage / ext-trace / ext-admin 在 Node 侧对它是纯类型依赖，`import type` 在 jiti 加载时被擦除，不需要像 `@sofia/core` 那样配 jiti 别名。页面构建时才真正打包 `@sofia/panel/react`。

### 3.3 一次完整的流程

1. Daemon 加载 ext-usage，`setup` 里调用 `sofia.contribute("panel", { routes, page })`。
2. 内核记下 `{ ext: "usage", kind: "panel", value }`，挂在该扩展的 `ExtensionInfo` 记录上。若 ext-usage 的 `setup` 抛错，记录作废。
3. ext-admin 在 `start` 时调用 `sofia.host.contributions("panel")`，得到所有已加载扩展的 Panel。
4. ext-admin 校验每条内容；把路由挂到 `/api/ext/usage/…`；把页面入口文件所在目录挂到 `/panels/usage/`。
5. 浏览器打开管理页，admin-web 请求 `GET /api/panels`，把 Panel 拼到内置导航之后。
6. 用户进入 `#/p/usage`，admin-web 插入 `<link href="/panels/usage/index.css?v=…">`，`import("/panels/usage/index.js?v=…")`，调用 `mount(div, ctx)`。
7. 页面通过 `ctx.api("/report?range=7d", { signal })` 请求 `/api/ext/usage/report?range=7d`，通过 `ctx.events` 订阅 `llm_request` 自行刷新。
8. 离开页面时调用 unmount，移除 `<link>`。

---

## 4. 接口细节

### 4.1 内核：`@sofia/core` 与 daemon

```ts
/** 各包通过声明合并往里加 kind；内核本身不加任何 kind。 */
export interface Contributions {}

interface SofiaAPI {
  /** 只在 setup 期间有效。同一扩展对同一 kind 多次投递，只保留最后一次。 */
  contribute<K extends keyof Contributions>(kind: K, value: Contributions[K]): void
}

interface HostAPI {
  /** 只返回状态为 loaded 的扩展的投递，顺序为内核加载顺序。 */
  contributions<K extends keyof Contributions>(kind: K): { ext: string; value: Contributions[K] }[]
}
```

规则：

- **setup 阶段的界线**：Kernel 新增一个标志（如 `contributionsSealed`），在 `start()` 中**所有扩展 setup 循环结束之后、system 状态对齐与 `start` hook 之前**置位（`packages/core/src/kernel.ts:272` 与 `:282` 之间）。不复用 `started`：它在 `start` hook 执行完后才置位，若复用，别的扩展在 `start` hook 里投递就会和 ext-admin 在 `start` hook 里的读取产生顺序依赖。
- **界线之后调用 `contribute`**：发出 `ext_error` 并忽略本次投递，不抛错。这与现有的违规处理一致（`registerTool`、`registerSection` 遇到非法名字都是发 `ext_error` 后返回，见 `kernel.ts:924,938`）。
- **过滤依据**：投递挂在每个扩展的 `ExtensionInfo` 记录（或其加载索引）上，按**记录本身**的 `status === "loaded"` 过滤，而不是按扩展名查状态。原因：重名扩展中第一个是 `loaded`、第二个是 `error`，按名字查会混淆。
- **顺序**：内核加载顺序，即 `config.json` 中的扩展顺序后接 daemon 的 `extraExtensions`（`packages/daemon/src/daemon.ts` 中 `[...loaded, ...extraExtensions]`，如开发用的终端 Channel）。
- 内核不校验 `value`。Daemon 生命周期内结果不变；重启后重新收集。

**要改的三处**（HostAPI 由 daemon 构造，内核只有兜底实现）：

1. `Kernel` 新增公开方法 `contributions(kind)`，实现上述过滤与顺序。
2. `packages/daemon/src/daemon.ts:48` 构造的 `host` 增加 `contributions: (kind) => kernel.contributions(kind)`。
3. `packages/core/src/kernel.ts:891` 的兜底 host 同样转发到 `this.contributions`（测试 harness 走这条路径）。

### 4.2 `@sofia/panel`（主入口，只有类型）

```ts
import type { SofiaEvent } from "@sofia/core"   // 仅类型

// —— Node 侧：投递内容 ——
export interface PanelDef {
  routes?: Record<RouteKey, RouteHandler>
  page?: {
    entry: string     // 页面模块的绝对路径（构建产物 index.js）
    title: string     // 导航显示名
    icon?: string     // 任意 lucide 图标名（kebab-case，如 "bar-chart-3"），浏览器端动态加载
  }
}
export type RouteKey = `${"GET" | "POST" | "PUT" | "DELETE"} /${string}`
export type RouteHandler = (req: PanelRequest) => unknown | Promise<unknown>
export interface PanelRequest { method: string; path: string; query: URLSearchParams; body: unknown }

// —— 浏览器侧：页面模块契约 ——
export interface PanelPage { mount(el: HTMLElement, ctx: PanelContext): () => void }
export interface PanelContext {
  /** 自动加 /api/ext/<name> 前缀；非 2xx 时抛 Error(body.error) */
  api<T = any>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T>
  /** 复用外壳的 WebSocket，页面自行过滤 */
  events: { subscribe(fn: (e: SofiaEvent) => void): () => void }
  /** 外壳的 toast */
  notify(message: string, error?: boolean): void
  connection: { readonly connected: boolean; subscribe(fn: (connected: boolean) => void): () => void }
}

declare module "@sofia/core" {
  interface Contributions { panel: PanelDef }
}
```

**handler 的错误约定**：抛出任何带数值 `status` 字段的错误（`Object.assign(new Error("…"), { status: 400 })`），ext-admin 按 `typeof e.status === "number"` 判断并返回该状态码与 `{ error: message }`；其他异常返回 500。**不提供 `PanelError` 类**：它是运行时的值，ext-admin 用 `instanceof` 判断时，仓库外的本地扩展（经 jiti 加载、解析不到或拿到另一份 `@sofia/panel`）会一律落到 500。

**handler 的返回值**：返回 `undefined` 时 ext-admin 按 `null` 序列化（`JSON.stringify(undefined)` 会产生空响应体，前端 `response.json()` 会失败）。

**页面模块**以 **default export** 导出 `PanelPage`（与扩展 default export `ExtensionDef` 的习惯一致）。手写页面用 `export default { mount } satisfies PanelPage` 获得类型检查。**不提供 `definePanelPage`**：它只是恒等函数，`reactPage` 已返回 `PanelPage`，手写页面有 `satisfies` 即可。

### 4.3 `@sofia/panel/react` 与 `@sofia/panel/base.css`

**`@sofia/panel/react`**：

- `reactPage(Component: React.FC<{ ctx: PanelContext }>): PanelPage`
  - `mount`：`createRoot(el).render(<Component ctx={ctx} />)`。
  - unmount：`root.unmount()`。
  - 不处理 CSS（由外壳负责，见 4.5）。
- 从 `apps/admin-web/src/ui/` 迁入的组件：`Input`、`Select`、`SegmentedControl`、`Dialog`、`Picker` 等。
- `react`、`react-dom`、Radix 作为 peerDependencies。
- admin-web 的内置页面也改为从这里引组件；admin-web 不再保留一份副本。

**`@sofia/panel/base.css`：公开样式契约**（Q22）

- 从 `apps/admin-web/src/theme.css` 抽出：主题 token（CSS 变量）、组件样式（原 `ui/ui.css`），以及 Panel 可用的**外壳全局类**。
- 外壳全局类的初始清单（来自 Trace / Usage 两页的实际使用，实施时以审计结果为准）：`page-head`、`panel`、`panel-header`、`stat-card`、`summary-grid`、`btn`、`btn-primary`、`icon-btn`、`empty-state`、`error-box`、`mono`、`muted`。
- 清单明确写在 `packages/panel/README.md` 里。**只有清单中的类算公开契约**，改名或删除视为破坏性变更；清单外的外壳类 Panel 不得依赖。
- 外壳全局加载 `base.css` 一次；Panel 不自行引入。Panel 与外壳在同一个 document，CSS 变量天然继承，主题切换无需额外处理。
- `base.css` 是纯 CSS，不含 Tailwind。外壳自己的 `theme.css` 继续 `@import "tailwindcss"` 并引入 `base.css`。

写法：

```ts
// packages/ext-usage/panel/index.ts
import { reactPage } from "@sofia/panel/react"
import UsagePage from "./UsagePage"
import "./panel.css"          // 构建时抽出为 dist/panel/index.css
export default reactPage(UsagePage)
```

Panel 自己的类名须加前缀（`usage-`、`trace-` 等），避免与外壳和其他 Panel 冲突。

### 4.4 ext-admin

- `start` 时读取 `sofia.host.contributions("panel")`，逐条校验（`entry` 为绝对路径、`title` 非空、路由键格式合法、静态目录安全，见下）。不合法的条目跳过并 `log.warn`，不影响其他 Panel。
- **路由**：`/api/ext/<扩展名>/<path>`，按 `"METHOD /path"` 精确匹配到 handler。
  - 只对非 GET / HEAD 请求调用 `readBody`；请求体为空时 `body` 为 `undefined`，不报 400（现有 `readBody` 对空体 `JSON.parse("")` 会抛 400，需在调用前判断或调整 `readBody`）。
  - Host / Origin 校验、`withoutImages`、错误格式（`{ error }`）沿用现有逻辑。
  - 错误状态码按 4.2 的约定；找不到路由 → 404。
- **静态文件**：`/panels/<扩展名>/<file>` 映射到 `dirname(entry)` 下的文件。
  - 复用现有 `serveStatic` 的目录穿越检查与 MIME 白名单；不做 SPA 回退。
  - **目录安全校验**：`dirname(entry)` 不得是 `sofia.home` 本身或其祖先目录，否则拒绝该 Panel 的页面（路由仍挂）并 `log.warn`。理由：MIME 白名单包含 `.json`，若某本地扩展把 entry 放在 `~/.sofia/` 下，`secrets.json` 会被托管出去。
- **`GET /api/panels`**：返回
  ```json
  [{ "name": "usage", "title": "用量统计", "icon": "bar-chart-3",
     "entry": "/panels/usage/index.js?v=1764460800000",
     "css": "/panels/usage/index.css?v=1764460800000" }]
  ```
  - 只含 `page` 存在且入口文件存在的 Panel。
  - `css` 仅当 `dirname(entry)/index.css` 存在时给出。
  - `v` 取入口文件的 mtime，用于绕过浏览器模块缓存（见 4.5）。
- `entry` 文件不存在（如忘了构建）：路由照常挂上，导航不显示该页面，`log.warn` 一次；不算 `ext_error`。
- 删除：`queryTrace`、`GET /api/trace`、`GET /api/usage`；package.json 去掉 ext-usage 依赖。

### 4.5 admin-web

- **导航**：启动时与每次 WebSocket 重连后请求 `/api/panels`，追加到内置导航之后，顺序与 4.1 一致。
- **图标**（Q24）：用 `lucide-react/dynamic` 的 `DynamicIcon` 按名字动态加载（lucide-react 0.577 已提供该入口）。图标名无效或未给出时显示默认图标 `puzzle`。外壳主包不打包整套图标；Vite 会把每个图标拆成按需加载的小 chunk。
- **路由**：内置页 `#/<id>`；Panel 页 `#/p/<name>`。`parseHash` 须区分三种状态：
  - `/api/panels` 尚未返回 → 显示加载中（**不得**像现在一样把未知 id 回落到 `overview`）；
  - 已返回且存在 → 加载页面；
  - 已返回且不存在 → 显示"该扩展未加载"。
- **`PanelHost` 组件**：
  1. 若有 `css`，插入 `<link rel="stylesheet">`；
  2. `import(/* @vite-ignore */ entry)` → 取 `default` → `mount(div, ctx)`；
  3. 卸载或切换时调用 unmount，移除 `<link>`；
  4. 加载或 `mount` 失败时在该页显示错误信息，不影响外壳其他部分。
  - `entry` 带 `?v=<mtime>`：浏览器在同一页面生命周期内按 URL 缓存模块（含失败结果）。点"重启 Daemon"后外壳不刷新，若 URL 不变就会继续用旧模块。
- **`ctx` 的实现**：`api` 基于现有 `api.ts` 加前缀并透传 `signal`；`events` 挂在 `useAdmin` 的 WebSocket 上做分发；`notify` 用外壳 toast；`connection` 来自 `useAdmin.connected`。
- **删除**：
  - `usageVersion`（`useAdmin.ts:23,80,128`）；
  - Timeline 的两处"查看轨迹"链接（`Timeline.tsx:45,99`）及相关样式 `tl-trace-link`；
  - `trace/`、`usage/` 目录、`@sofia/ext-usage` devDependency；
  - `test/trace.test.ts` 随 `trajectory.ts` 迁走。
- `theme.css` 改为引入 `@sofia/panel/base.css`，并删去已迁出的部分。
- `vite.config.ts` 的 dev 代理增加 `/panels`。

### 4.6 Panel 的构建与类型检查

每个带页面的扩展（以 ext-usage 为例）：

```
packages/ext-usage/
  src/            # Node 侧，原 tsconfig.json 覆盖
  test/
  panel/
    index.ts
    UsagePage.tsx
    panel.css
    tsconfig.json # 独立：lib 含 DOM、jsx: react-jsx、moduleResolution: bundler
    vite.config.ts
  dist/panel/     # 产物：index.js、index.css（git 忽略）
```

`panel/vite.config.ts` 要点：

```ts
export default defineConfig({
  // -c 指定配置文件不会改变 root（默认是 cwd，即包目录）；不设的话 entry 与 outDir 都会解析错
  root: import.meta.dirname,
  plugins: [react()],
  // library 模式不会替换 process.env.*，打包进来的 React 会在浏览器里报 process is not defined
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "../dist/panel",
    emptyOutDir: true,          // 产物目录在 root 之外，Vite 默认不清空

    lib: { entry: "index.ts", formats: ["es"], fileName: () => "index.js", cssFileName: "index" },
  },
})
```

- 不用 `new URL("./x.css", import.meta.url)` 引 CSS：library 模式下资源一律内联为 base64 data URI，得不到独立产物。
- `package.json` 增加 `build:panel`（`vite build -c panel/vite.config.ts`），devDependencies 加 `vite`、`@vitejs/plugin-react`、`react`、`react-dom`、`@types/react`、`@sofia/panel`。
- `typecheck` 脚本跑两份：`tsc -p tsconfig.json && tsc -p panel/tsconfig.json`。否则 `pnpm typecheck` 覆盖不到页面代码（现有 tsconfig 继承 `tsconfig.base.json`：`lib: ES2024`、NodeNext、无 DOM、无 JSX，且只 include `src`、`test`）。
- 页面逻辑的单元测试（如 `trajectory.ts`）放在 `panel/` 下，由该扩展的 vitest 一并运行。
- 根目录 `build` 脚本加入各扩展的 `build:panel`。开发时 `pnpm --filter @sofia/ext-usage build:panel --watch`，然后刷新管理页（不做 HMR）。

### 4.7 讨论中未覆盖、由 Claude 补充的细节（请重点审核）

1. **路由表形状**用 `Record<"METHOD /path", handler>` 精确匹配，不支持路径参数（参数走 query）。理由：与现有 ext-admin 的 `switch (route)` 一致，够用。
2. **`connection`** 用 `{ connected, subscribe }` 而不是裸 boolean，否则页面拿不到变化。
3. **`contribute` 的 kind 不做格式校验**，类型上已受 `keyof Contributions` 约束；纯 JS 扩展写错 kind 只会"没人读"。
4. **CSS 文件按约定定位**：ext-admin 不从 `PanelDef` 读 css 路径，而是看 `dirname(entry)/index.css` 是否存在。少一个字段，但把"产物叫 index.css"变成了约定，须写进 `extending.md`。
5. **`v` 用 mtime** 而不是内容哈希：便宜，足以区分"重新构建过"。
6. **静态目录校验只防 `sofia.home` 及其祖先**，不防其他敏感目录（如 `~`）。前提是 Q3 "信任扩展作者"，这条只防误配置。

---

## 5. 迁移与实施步骤

按依赖顺序，每步结束 `pnpm test && pnpm typecheck` 通过，管理页功能不中断。原则：**先建好新通路，再逐个迁移；每个迁移步骤把新旧两侧（扩展、ext-admin、admin-web）一起改完**。

1. **core + daemon**：`Contributions`、`contribute`、`Kernel.contributions`、daemon host 转发、内核兜底 host 转发。测试：setup 之后投递发 `ext_error` 且被忽略、在 `start` hook 中投递同样被忽略、后投递覆盖前投递、`error`/`disabled` 扩展被过滤、重名扩展按记录过滤、顺序含 `extraExtensions`。
2. **`packages/panel`**：主入口类型；`/react` 入口：`reactPage` + 从 admin-web 迁入 `ui/` 组件；`base.css`：token + 组件样式 + 公开全局类；README 列出公开类清单。admin-web 改为从此引用组件与样式（`theme.css` 引入 `base.css`）。
3. **ext-admin 新通路**：读取 Panel、`/api/ext/*`、`/panels/*`、`/api/panels`。**暂不删除** `/api/trace`、`/api/usage`。测试：路由分发、404、`status` 错误码、返回 `undefined` 得到 `null`、空请求体、GET 不读 body、静态目录穿越、entry 在 `home` 或其祖先下被拒、入口缺失时不入列表、未加载扩展不出现、`css` 与 `v` 字段。
4. **admin-web 外壳**：动态导航（`DynamicIcon`）、三态 `parseHash`、`PanelHost`、`ctx`；dev 代理加 `/panels`。此时内置的 Trace / Usage 页仍在，Panel 列表为空。
5. **迁移 ext-usage**（一步内改完三侧）：
   - ext-usage：`queryUsage` 包装成 `GET /report` 路由；页面迁到 `packages/ext-usage/panel/`，改用 `ctx`（含 `signal`），自行订阅 `llm_request`（防抖刷新）；按 4.6 加 panel 构建与第二份 typecheck。删除 `queryUsage` 的 `enabled` 选项与返回字段，同步修改 `test/index.test.ts:56,59,73`。新增路由测试（从 admin.test.ts 迁来：range 校验 400、时区参数等）。
   - ext-admin：删 `GET /api/usage`、ext-usage 依赖，删 `test/admin.test.ts` 中 usage 接口测试。
   - admin-web：删 `usage/` 目录、导航项、`usageVersion`（`useAdmin.ts:23,80,128`）、`@sofia/ext-usage` devDependency。
6. **迁移 ext-trace**（一步内改完三侧）：
   - ext-trace：`queryTrace` 移入，提供 `GET /events`；`Trace.tsx`、`trajectory.ts`、`trace.css` 迁到 `packages/ext-trace/panel/`，去掉 `initialRunId`；`apps/admin-web/test/trace.test.ts` 迁为 panel 测试；加 panel 构建与第二份 typecheck。新增路由测试（从 admin.test.ts 迁来：kinds / runId / since 过滤）。
   - ext-admin：删 `queryTrace`、`GET /api/trace`，删 `test/admin.test.ts` 中 trace 接口测试。
   - admin-web：删 `trace/` 目录、导航项、Timeline 的两处"查看轨迹"链接（`Timeline.tsx:45,99`）及 `tl-trace-link` 样式。
7. **构建收尾**：根 `build` 脚本串上各扩展的 `build:panel`；确认 `.gitignore` 忽略 `dist/`；`packages/daemon/package.json` 视需要补依赖；用 `SOFIA_HOME=~/.sofia-dev` 实际构建并打开管理页验证两个 Panel。
8. **文档**（与代码同一改动）：
   - 新增 `docs/adr/0010-…`：内核提供不透明的 contribution 公告板；Panel 契约归 `@sofia/panel`；不做通用通信与沙箱，并写明理由。
   - **修订 `docs/adr/0009-separate-usage-ledger.md`**：原文 "letting `ext-admin` expose `/api/usage` as a thin forwarding route" 改为由 ext-usage 通过 Panel 提供接口与页面。
   - `GLOSSARY.md` 新增 **Panel**（扩展贡献给管理工作台的一组接口和可选的一个页面），_Avoid_：admin page、plugin page、widget。
   - `architecture.md`：§8.2 加 `contribute`、`host.contributions`；§10.7、§10.8、§10.9 同步（Trace / 用量统计改为由各自扩展的 Panel 提供；删去"从 Timeline 跳转时定位到指定 Run"）。
   - `extending.md`："照着哪个抄"表格加一行"给管理工作台加页面 → ext-usage → `contribute("panel")`"；写明产物约定（`dist/panel/index.js` + `index.css`）、`define` 配置、公开样式类、开发流程（`build:panel --watch` + 刷新）。
   - `apps/admin-web/README.md`：接口清单删 `/api/trace`、`/api/usage`，加 `/api/panels`、`/api/ext/*`、`/panels/*`，并列出 ext-trace、ext-usage 的路由。
   - `packages/panel/README.md`：契约说明与公开样式类清单。

---

## 6. 决策记录（含被否决的方案）

| # | 决定 | 被否决的方案与理由 |
|---|---|---|
| Q1 | 只解决"扩展向管理工作台贡献"，不做通用扩展间通信 | 服务总线（`provide`/`use`）：带来加载顺序、依赖缺失、版本兼容问题；目前除 admin 外没有扩展需要调用另一个扩展 |
| Q2 | 双方都只知道内核，由内核做中转 | A. admin 依赖各扩展（现状，就是问题本身）；B. 扩展依赖 admin（headless Daemon 也得装 admin，依赖方向反了） |
| Q3 | 不做沙箱，信任扩展作者 | iframe + postMessage：实现两三百行不算难，但主题、弹窗、高度要桥接，且扩展后端本就在 Daemon 进程内拥有完整权限，单隔离前端收益有限。通过"页面只用 `ctx`"保留以后切换的余地 |
| Q5 | 页面以运行时加载的 ES 模块交付，`mount(el, ctx) => unmount`，框架无关 | iframe（同 Q3）；声明式 schema（表达力不足，画不出 Trace 轨迹图） |
| Q6 | 路由强制前缀 `/api/ext/<扩展名>` | — |
| Q7 | handler 只收发 JSON，不暴露 Node 的 req/res | 暴露原生对象：传输方式无法替换，安全检查分散 |
| Q8 | Trace、Usage 作为第一批使用者迁回各自扩展 | 不迁：机制没有真实使用者验证 |
| Q9 | 首批迁移保留内置页面。人设设定页及其读写接口后续已迁回 ext-persona，由该扩展通过 Panel 提供 | 概览、扩展管理、配置中心和 Timeline 对应内核或宿主概念，仍由 admin-web 提供 |
| Q10 | 页面是预构建 ES 模块，admin 挂载入口所在目录 | admin-web 构建时打包官方扩展页面：只有官方扩展能有页面，违背目标 |
| Q11 | 每个页面打包自己的 React（构建时共享 UI 包） | import map 运行时共享：React 版本必须与外壳一致，构建配置复杂。本地页面不在乎体积；样式"风格类似"即可 |
| Q13 / Q25 | 删除 Timeline 的"查看轨迹"链接，不做深链 | 审核者建议约定 `#/p/<name>?…` 归 Panel 解析、经 `ctx.params` 传入并保留链接（约十几行）。Owner 决定以后需要时再做，避免本次增加复杂度 |
| Q15 / Q23 | Panel 的 CSS 由外壳按 `/api/panels` 的 `css` 插入与移除 | 原定页面在 mount 时用 `new URL(css)` 自行插入：Vite library 模式会把它内联成 data URI，不可行 |
| Q16 | 浏览器契约与 React 适配器、组件、样式放在 `@sofia/panel` | 放在 `@sofia/core/panel`：内核要定义一个自己从不调用的接口，且组件仍需另一个包，同一件事分在两处 |
| Q17 | 不做 HMR，`build:panel --watch` + 刷新 | — |
| Q20 | 内核提供 `contribute(kind, value)` 不透明公告板，不认识 Panel | `registerPanel`：直接，但内核要认识一个只有 admin 用的概念（虽有 `configSchema`、`host` 先例） |
| Q21 | 同一扩展同一 kind 后投递覆盖前投递，不报错 | 报错：与"同名工具后注册替换前者"的现有约定不一致 |
| Q22 | 外壳全局类的一个明确子集进入 `@sofia/panel/base.css`，成为公开样式契约 | 每个 Panel 自带全部样式：迁移时要复制并改名，同一 document 下还要防冲突 |
| Q24 | 图标用任意 lucide 名，浏览器端 `DynamicIcon` 动态加载，无效时回落到默认图标 | 白名单：Owner 认为限制图标数量不合适；静态打包整套图标：外壳体积明显增加 |

---

## 7. 风险与待定项

1. **公开样式类成为接口**：`base.css` 清单内的类以后改名或删除都要同步所有 Panel。清单要尽量小，只收已被 Panel 实际使用的类。
2. **组件 JS 与样式错位**：Panel 打包了组件 JS，样式却由外壳的 `base.css` 提供。monorepo 内同步构建时不成问题；若组件改了 className 而某个 Panel 未重新构建，样式会错。可接受，记录在 `extending.md`。
3. **功能变化：扩展未启用时的提示消失**。现在 ext-usage 未加载时，用量页显示"去扩展管理开启"（`Usage.tsx:208`，依赖 `/api/usage` 的 `enabled`）。迁移后 ext-usage 未加载 → 没有 Panel → 导航里没有"用量统计"。Trace 同理：ext-trace 禁用后即使 `trace.db` 还在也看不到。（上一轮审核者认同此取舍。）
4. **功能变化：失去 Timeline → Trace 跳转**（Q25）。
5. **两份 React**：外壳与每个 Panel 各有一份 React 实例。各自独立的 root 下没有问题；但 Panel 不能把 React 元素或 hook 传给外壳，反之亦然。`ctx` 只含普通函数和数据，符合要求。
6. **构建产物缺失**：仓库新克隆后不先 `pnpm build`，导航里不会有 Trace / 用量统计（只有 warn 日志）。需在 README / `extending.md` 写明。
7. **Panel 路由与静态文件没有鉴权**，与现有 `/api/*` 相同（仅 127.0.0.1 + Host/Origin 校验）。Panel 页面理论上也能直接 `fetch("/api/config")`，`ctx.api` 只是约定而非强制，这是 Q3 "不做沙箱" 的直接后果。
8. **`contribute` 只在 setup 期间有效**：今后若有扩展想在运行时动态增删 Panel，需要扩展此机制（例如返回 unregister 并由 admin 订阅变化）。目前不需要。
9. **`DynamicIcon` 产生大量小 chunk**：admin-web 的 `dist/` 会多出约一千多个图标文件，只在用到时下载。对本地页面可接受；若构建耗时明显上升，再考虑别的方案。

---

## 8. 第一轮审核意见的处理

| # | 意见 | 核实 | 处理 |
|---|---|---|---|
| 1 | 库模式不替换 `process.env.NODE_ENV` | 属实 | 4.6 加 `define` |
| 2 | `new URL(css)` 在库模式下被内联 | 属实 | 改为 `import "./panel.css"` + 外壳插 `<link>`（Q23） |
| 3 | 真正的样式耦合是外壳全局类，不是 Tailwind | 属实（Trace 用 `mono` 38 处、`muted` 7 处；Usage 用 `stat-card`、`panel-header`、`empty-state` 等） | `base.css` 公开样式契约（Q22）；原"Tailwind 风险"删除 |
| 4 | typecheck 覆盖不到 panel 代码 | 属实 | 4.6 独立 tsconfig + 两份 typecheck |
| 5 | `PanelError` 是运行时值，jiti 别名只含 core | 属实 | 删去 `PanelError`，改为按 `status` 字段判断；主入口只有类型，不需别名 |
| 6 | 内核没有 setup 阶段检查；违规处理是 `ext_error` 不是抛错；不能复用 `started` | 属实 | 4.1 新增标志与位置；改为发 `ext_error` |
| 7 | HostAPI 在 daemon 构造；按记录过滤；顺序含 `extraExtensions` | 属实 | 4.1 列出三处改动与规则 |
| 8 | handler 返回 `undefined`、空请求体 | 属实 | 4.2 / 4.4 |
| 9 | `ctx.api` 缺 `signal` | 属实 | 4.2 加 `signal` |
| 10 | 首屏打开 `#/p/usage` 回落到概览 | 属实 | 4.5 三态路由 |
| 11 | 按名字用 lucide 要整套打包 | 属实 | Owner 选动态加载（Q24），不用白名单 |
| 12 | 模块缓存 | 基本属实；页面刷新会清空，只影响"重启 Daemon 不刷新页面"的情形 | 4.4 / 4.5 加 `?v=<mtime>` 与 `@vite-ignore` |
| 13 | 静态目录可能托管出 `secrets.json` | 属实 | 4.4 目录安全校验 |
| 14 | 测试迁移 | 属实 | 第 5 节步骤 3–5 |
| 15 | ADR-0009 要修订 | 属实 | 第 5 节步骤 8 |
| 16 | "查看轨迹"是刚做的功能，请再确认 | 属实 | Owner 确认删除，深链以后再做（Q25） |

### 第二轮审核意见

| # | 意见 | 核实 | 处理 |
|---|---|---|---|
| 1 | `-c panel/vite.config.ts` 不改变 root，entry 与 outDir 解析错 | 属实（Vite 的 root 默认为 cwd） | 4.6 加 `root: import.meta.dirname`、`emptyOutDir: true`；实施时以实际构建验证 |
| 2 | 第 5 节步骤 4、5 之间 typecheck 会挂、页面会坏 | 属实 | 重排为"先建新通路（步骤 3、4），再逐个迁移；每个迁移步骤三侧一起改" |

## 9. 实施偏差

- §4.6 的两个 Panel 与 admin-web 一样，通过 Vite 的 esbuild 转换和 TypeScript 的 `jsx: "react-jsx"` 构建 TSX。按实施要求省去了 `@vitejs/plugin-react`，实际构建均生成了独立的 JS 与 CSS。
- 步骤 7 的 Daemon 启动和浏览器人工验收按实施要求留给审核者。本次通过临时测试目录校验了扩展加载器、Panel 列表及构建产物的默认导出。
