# 方案：扩展向管理工作台贡献接口与页面（Panel）

> 状态：**待审核**，代码未动。本文是 Owner 与 Claude 讨论（grilling）后的结论，交给另一位审核者挑问题。
> 讨论基于 `feat/v1` 分支的工作区（含未提交的 ext-usage、Trace 改动）。
> 术语以 `GLOSSARY.md` 为准；"Panel" 是本方案新引入的术语。

---

## 0. 给审核者

请重点看：

1. 第 3 节的分层（内核只做"公告板"，Panel 契约归 `@sofia/panel`）是否站得住，有没有更简单的做法。
2. 第 4 节的接口细节，尤其 **4.6「讨论中未覆盖、由 Claude 补充的细节」**——这些 Owner 没逐条确认过，最可能有问题。
3. 第 7 节的风险与待定项是否有遗漏。
4. 迁移（第 5 节）会不会丢掉现有功能而没被注意到。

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
- 内置页面（概览、扩展管理、配置中心、人设设定、Timeline）的迁移。
- Timeline → Trace 的"查看轨迹"跳转（本次直接删除）。

---

## 3. 总体设计

### 3.1 分层

关键认识：**接口的形状由调用方定义**。内核定义 `ChannelDef.deliver`、`SectionProvider`，是因为内核调用它们。而 Panel 的内容（路由、页面）只有 ext-admin 和 admin-web 消费，内核从不读取。所以：

- **内核**只提供一块不透明的"公告板"：扩展投递 `kind → value`，内核按扩展记录、按扩展状态过滤，**不认识 Panel、不读不校验内容**。
- **`@sofia/panel`**（新包）拥有 Panel 的全部契约：投递内容的形状、路由 handler、浏览器页面契约，以及 React 适配器与 UI 组件。
- **ext-admin** 是读取方：校验、挂路由、托管静态文件、列出 Panel。
- **admin-web** 是浏览器外壳：动态导航、加载页面模块、构造 `ctx`、调用 `mount`。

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
   └──→ @sofia/panel ←── admin-web（实现浏览器侧契约；内置页面也用它的组件）
```

ext-usage / ext-trace / ext-admin 对 `@sofia/panel` 在 Node 侧只有**类型**依赖；页面构建时才真正打包 `@sofia/panel/react`。

### 3.3 一次完整的流程

1. Daemon 加载 ext-usage，`setup` 里调用 `sofia.contribute("panel", { routes, page })`。
2. 内核记下 `{ ext: "usage", kind: "panel", value }`。若 ext-usage 的 `setup` 抛错，记录作废。
3. ext-admin 在 `start` 时调用 `sofia.host.contributions("panel")`，得到所有已加载扩展的 Panel。
4. ext-admin 校验每条内容；把路由挂到 `/api/ext/usage/…`；把页面入口文件所在目录挂到 `/panels/usage/`。
5. 浏览器打开管理页，admin-web 请求 `GET /api/panels`，把 Panel 拼到内置导航之后。
6. 用户进入 `#/p/usage`，admin-web `import("/panels/usage/index.js")`，调用 `mount(div, ctx)`。
7. 页面通过 `ctx.api("/report?range=7d")` 请求 `/api/ext/usage/report?range=7d`，通过 `ctx.events` 订阅 `llm_request` 自行刷新。
8. 离开页面时调用 `mount` 返回的 unmount。

---

## 4. 接口细节

### 4.1 内核：`@sofia/core`

```ts
/** 各包通过声明合并往里加 kind；内核本身不加任何 kind。 */
export interface Contributions {}

interface SofiaAPI {
  /** 只能在 setup 期间调用。同一扩展对同一 kind 多次投递，只保留最后一次。 */
  contribute<K extends keyof Contributions>(kind: K, value: Contributions[K]): void
}

interface HostAPI {
  /** 只返回状态为 loaded 的扩展的投递，顺序同 config.json 中的扩展顺序。 */
  contributions<K extends keyof Contributions>(kind: K): { ext: string; value: Contributions[K] }[]
}
```

规则：

- `setup` 之外调用 `contribute` → 抛错（与 `registerChannel` 的处理一致）。
- 扩展 `setup` 抛错或状态为 `error` / `disabled` → 其投递不出现在 `contributions()` 结果里。
- 内核不校验 `value`。
- Daemon 生命周期内结果不变（只能在 setup 投递）；重启后重新收集。

### 4.2 `@sofia/panel`（主入口，无运行时依赖）

```ts
import type { SofiaEvent } from "@sofia/core"   // 仅类型

// —— Node 侧：投递内容 ——
export interface PanelDef {
  routes?: Record<RouteKey, RouteHandler>        // 见 4.6
  page?: { entry: string; title: string; icon?: string }  // entry：绝对路径；icon：lucide 图标名
}
export type RouteKey = `${"GET" | "POST" | "PUT" | "DELETE"} /${string}`
export type RouteHandler = (req: PanelRequest) => unknown | Promise<unknown>
export interface PanelRequest { method: string; path: string; query: URLSearchParams; body: unknown }
export class PanelError extends Error { constructor(public status: number, message: string) }

// —— 浏览器侧：页面模块契约 ——
export interface PanelPage { mount(el: HTMLElement, ctx: PanelContext): () => void }
export interface PanelContext {
  api(path: string, init?: { method?: string; body?: unknown }): Promise<any>  // 自动加 /api/ext/<name> 前缀
  events: { subscribe(fn: (e: SofiaEvent) => void): () => void }             // 复用外壳的 WebSocket
  notify(message: string, error?: boolean): void                             // 外壳的 toast
  connection: { readonly connected: boolean; subscribe(fn: (connected: boolean) => void): () => void }
}

declare module "@sofia/core" {
  interface Contributions { panel: PanelDef }
}
```

页面模块以 **default export** 导出 `PanelPage`（与扩展 default export `ExtensionDef` 的习惯一致）。

**关于 `definePanelPage`**：讨论中曾提出一个恒等函数 `definePanelPage(page) => page`，作用仅是给 TS 提供类型推断，运行时什么也不做。由于 React 页面用 `reactPage` 已经返回 `PanelPage`，手写页面可以写 `export default { mount } satisfies PanelPage`，**本方案不提供 `definePanelPage`**。（Owner 若希望与 `defineExtension` 对称，可加回，成本一行。）

### 4.3 `@sofia/panel/react`

- `reactPage(Component: React.FC<{ ctx: PanelContext }>, opts?: { css?: URL | URL[] }): PanelPage`
  - `mount`：插入 `<link rel="stylesheet">`，`createRoot(el).render(<Component ctx={ctx} />)`。
  - unmount：`root.unmount()`，移除 `<link>`。
- 从 `apps/admin-web/src/ui/` 迁入的组件：`Input`、`Select`、`SegmentedControl`、`Dialog`、`Picker` 等。
- `react`、`react-dom`、Radix 作为 peerDependencies。
- admin-web 的内置页面也改为从这里引组件；admin-web 不再保留一份副本。

写法：

```ts
// packages/ext-usage/panel/index.ts
import { reactPage } from "@sofia/panel/react"
import UsagePage from "./UsagePage"
export default reactPage(UsagePage, { css: new URL("./panel.css", import.meta.url) })
```

### 4.4 ext-admin

- `start` 时读取 `sofia.host.contributions("panel")`，逐条校验（`entry` 为绝对路径、`title` 非空、路由键格式合法）。不合法的条目跳过并 `log.warn`，不影响其他 Panel。
- **路由**：`/api/ext/<扩展名>/<path>`，按 `"METHOD /path"` 精确匹配到 handler。Host / Origin 校验、`readBody`、`withoutImages`、错误格式（`{ error }`）全部沿用现有逻辑。`PanelError` → 对应状态码；其他异常 → 500。找不到 → 404。
- **静态文件**：`/panels/<扩展名>/<file>` 映射到 `dirname(entry)` 下的文件。复用现有 `serveStatic` 的目录穿越检查与 MIME 白名单；不做 SPA 回退。
- **`GET /api/panels`**：返回 `[{ name, title, icon?, entry: "/panels/<name>/<basename(entry)>" }]`，只含 `page` 存在且入口文件存在的 Panel。
- `entry` 文件不存在（如忘了构建）：路由照常挂上，导航不显示该页面，`log.warn` 一次；不算 `ext_error`。
- 删除：`queryTrace`、`GET /api/trace`、`GET /api/usage`；package.json 去掉 ext-usage 依赖。

### 4.5 admin-web

- 启动时与每次 WebSocket 重连后请求 `/api/panels`，追加到内置导航之后，顺序同 config.json 扩展顺序。
- 路由：内置页 `#/<id>`；Panel 页 `#/p/<name>`。Panel 不存在时显示"该扩展未加载"。
- `PanelHost` 组件：`import(entry)` → 取 `default` → `mount(div, ctx)`；卸载或切换时调用 unmount；加载失败显示错误信息。
- `ctx` 的实现：`api` 基于现有 `api.ts` 加前缀；`events` 挂在 `useAdmin` 的 WebSocket 上做分发；`notify` 用外壳 toast；`connection` 来自 `useAdmin.connected`。
- 删除：`usageVersion`（`useAdmin.ts:23,80,128`）、Timeline 的两处"查看轨迹"链接、`trace/`、`usage/` 目录及 `@sofia/ext-usage` devDependency；`test/trace.test.ts` 随 `trajectory.ts` 迁走。
- `vite.config.ts` 的 dev 代理增加 `/panels`。

### 4.6 讨论中未覆盖、由 Claude 补充的细节（请重点审核）

1. **路由表形状** 用 `Record<"METHOD /path", handler>` 精确匹配、不支持路径参数（参数走 query）。理由：与现有 ext-admin 的 `switch (route)` 一致，够用。
2. **`ctx.api` 的错误**：非 2xx 时抛 `Error(body.error)`，与现有 `api.ts` 行为一致。
3. **`connection`** 用 `{ connected, subscribe }` 而不是裸 boolean，否则页面拿不到变化。
4. **页面 `mount` 抛错**：外壳捕获并在该页显示错误，不影响外壳其他部分。
5. **`@sofia/panel` 依赖 `@sofia/core` 的类型**（`SofiaEvent`、声明合并），只用 `import type`，浏览器产物中不出现 core 代码。
6. **UI 组件的 CSS（`ui.css`）与主题 token** 由外壳全局加载一次；Panel 不再注入。Panel 与外壳在同一个 document，CSS 变量天然继承，主题切换无需额外处理。`reactPage` 的 `css` 只用于 Panel 自己的样式。
7. **`contribute` 的 kind 不做格式校验**，因类型上已受 `keyof Contributions` 约束；纯 JS 扩展写错 kind 只会"没人读"。

---

## 5. 迁移与实施步骤

按依赖顺序，每步结束 `pnpm test && pnpm typecheck` 通过：

1. **core**：`Contributions`、`contribute`、`host.contributions`；kernel 测试覆盖：setup 外调用抛错、后投递覆盖前投递、`error`/`disabled` 扩展被过滤、顺序。
2. **`packages/panel`**：主入口类型 + `PanelError`；`/react` 入口：`reactPage` + 从 admin-web 迁入 `ui/` 组件。admin-web 改为从此引用组件。
3. **ext-admin**：读取 Panel、`/api/ext/*`、`/panels/*`、`/api/panels`；删除 trace/usage 相关代码与依赖。测试：路由分发、404、`PanelError` 状态码、静态目录穿越、入口缺失时不入列表、未加载扩展不出现。
4. **ext-usage**：`queryUsage` 包装成 `GET /report` 路由；页面源码迁到 `packages/ext-usage/panel/`，改用 `ctx`，自行订阅 `llm_request`（防抖刷新）。删除 `enabled` 字段（见 7.3）。
5. **ext-trace**：`queryTrace` 移入 ext-trace，提供 `GET /events`；`Trace.tsx`、`trajectory.ts`、`trace.css`、`test/trace.test.ts` 迁到 `packages/ext-trace/panel/` 与其测试目录。去掉 `initialRunId`（随"查看轨迹"一起删）。
6. **admin-web**：动态导航、`PanelHost`、`ctx`；删除 `usageVersion`、Trace/Usage 页、查看轨迹链接；dev 代理加 `/panels`。
7. **构建**：每个带页面的扩展一个 `panel/vite.config.ts`（library 模式，ES 格式，产物 `dist/panel/index.js` + `panel.css`），`package.json` 加 `build:panel`；根目录 `build` 脚本加入各 panel 构建。`.gitignore` 确认忽略 `dist/`。`packages/daemon/package.json` 视需要补依赖。
8. **文档**（与代码同一改动）：
   - 新增 `docs/adr/0010-…`：内核提供不透明的 contribution 公告板；Panel 契约归 `@sofia/panel`；不做通用通信与沙箱，并写明理由。
   - `GLOSSARY.md` 新增 **Panel**（扩展贡献给管理工作台的一组接口和可选的一个页面），_Avoid_：admin page、plugin page、widget。
   - `architecture.md`：§8.2 加 `contribute`、`host.contributions`；§10.7、§10.8、§10.9 同步（Trace / 用量统计改为由各自扩展的 Panel 提供）。
   - `extending.md`："照着哪个抄"表格加一行"给管理工作台加页面 → ext-usage → `contribute("panel")`"；补开发流程（`vite build --watch` + 刷新）。
   - `apps/admin-web/README.md`：接口清单删 `/api/trace`、`/api/usage`，加 `/api/panels`、`/api/ext/*`、`/panels/*`，并列出 ext-trace、ext-usage 的路由。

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
| Q9 | 内置页面留在 admin-web | 它们对应内核/宿主概念（config、persona、timeline.db），不属于某个扩展 |
| Q10 | 页面是预构建 ES 模块，admin 挂载入口所在目录 | admin-web 构建时打包官方扩展页面：只有官方扩展能有页面，违背目标 |
| Q11 | 每个页面打包自己的 React（构建时共享 UI 包） | import map 运行时共享：React 版本必须与外壳一致，构建配置复杂。本地页面不在乎体积；样式"风格类似"即可 |
| Q13 | 删除 Timeline 的"查看轨迹"链接 | 保留需要内置页对 trace 的软依赖或新扩展点，徒增复杂度 |
| Q16 | 浏览器契约与 React 适配器、组件放在 `@sofia/panel` | 放在 `@sofia/core/panel`：内核要定义一个自己从不调用的接口，且组件仍需另一个包，同一件事分在两处 |
| Q17 | 不做 HMR，`vite build --watch` + 刷新 | — |
| Q20 | 内核提供 `contribute(kind, value)` 不透明公告板，不认识 Panel | `registerPanel`：直接，但内核要认识一个只有 admin 用的概念（虽有 `configSchema`、`host` 先例） |
| Q21 | 同一扩展同一 kind 后投递覆盖前投递，不报错 | 报错：与"同名工具后注册替换前者"的现有约定不一致 |

---

## 7. 风险与待定项

1. **Tailwind**：`apps/admin-web/src/theme.css` 用 `@import "tailwindcss" source(".")` 只扫描 admin-web 的源码。迁出的 `Trace.tsx` 中少量 className 可能是 Tailwind 工具类，迁走后外壳不再生成它们。实施时需审计并改为 Panel 自己的 CSS。今后约定：**Panel 不使用 Tailwind**。
2. **`ui.css` 与 Panel 中组件版本错位**：Panel 打包了组件 JS，样式却由外壳提供。monorepo 内同步构建时不成问题；若组件改了 className 而某个 Panel 未重新构建，样式会错。可接受，记录在 `extending.md`。
3. **功能变化：扩展未启用时的提示消失**。现在 ext-usage 未加载时，用量页显示"去扩展管理开启"（`Usage.tsx:208`，依赖 `/api/usage` 的 `enabled`）。迁移后 ext-usage 未加载 → 没有 Panel → 导航里没有"用量统计"。Trace 同理：ext-trace 禁用后即使 `trace.db` 还在也看不到。Owner 需确认可接受（可在"扩展管理"页另行提示，不在本方案内）。
4. **两份 React**：外壳与每个 Panel 各有一份 React 实例。各自独立的 root 下没有问题；但 Panel 不能把 React 元素或 hook 传给外壳，反之亦然。`ctx` 只含普通函数和数据，符合要求。
5. **构建产物缺失**：仓库新克隆后不先 `pnpm build`，导航里不会有 Trace / 用量统计（只有 warn 日志）。需在 README / `extending.md` 写明。
6. **Panel 路由与静态文件没有鉴权**，与现有 `/api/*` 相同（仅 127.0.0.1 + Host/Origin 校验）。Panel 页面理论上也能直接 `fetch("/api/config")`，`ctx.api` 只是约定而非强制，这是 Q3 "不做沙箱" 的直接后果。
7. **`contribute` 只在 setup 期间可用**：今后若有扩展想在运行时动态增删 Panel，需要扩展此机制（例如返回 unregister 并由 admin 订阅变化）。目前不需要。
