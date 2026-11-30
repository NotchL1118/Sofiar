# Panel 机制的设计演变

> 学习记录：管理工作台从"页面和接口写死在 admin 里"演变为"扩展自己贡献 Panel"的全过程。
> 结论性的设计见 [ADR-0010](../adr/0010-extension-panels.md)、[`extending.md`](../extending.md)「给管理工作台加 Panel」和 [`@sofia/panel` README](../../packages/panel/README.md)。讨论与审核的原始记录见 [`docs/plans/panel-contributions.md`](../plans/panel-contributions.md)。

---

## 一、起点问题

最初的问题：管理后台的页面和接口都写死在 ext-admin 里，以后新扩展想要自己的页面，是不是得同时改两个扩展？

查代码后发现实际要改**三处**，各对应一种耦合：

| 耦合 | 表现 |
|---|---|
| 代码依赖 | ext-admin 直接 `import { queryUsage } from "@sofia/ext-usage"` |
| 数据依赖 | ext-admin 自己打开 `trace.db` 写 SQL，两个包都得知道它的表结构 |
| 页面依赖 | admin-web 的导航写死 Trace 和 Usage，还专门替 Usage 维护 `usageVersion` |

根本原因：`SofiaAPI` 里**没有扩展之间的通道**，admin 只能"认识所有人"。

---

## 二、演变过程

### 1. 先收窄问题（Q1）

两条路：做通用的扩展间通信（服务注册表，`provide` / `use`），或只解决"扩展向管理工作台贡献"。选后者。通用总线会带来加载顺序、依赖缺失、版本兼容一整套问题，而当时除了 admin 没有第二个扩展需要调用别人。

### 2. 决定依赖方向（Q2）

- A. admin 认识各扩展：就是现状，也就是问题本身。
- B. 扩展认识 admin：方向反了，headless Daemon 也得装 admin。
- **C. 双方只认识内核，内核做中转。** ✅

### 3. 页面怎么交付（Q5、Q10、Q11）

- iframe：主题、弹窗、高度都要桥接；扩展后端本就有完整权限，只隔离前端收益有限。
- 声明式 schema：表达力不够，画不出 Trace 轨迹图。
- **运行时加载的 ES 模块** ✅：页面就是 `mount(div, ctx) => unmount`，与框架无关。

每个页面打包自己的 React：体积大一点，换来零运行时耦合、不用对齐 React 版本。

### 4. 第一次别扭：页面契约放哪（Q16）

先放进 admin-ui，觉得怪（"不是应该像 `defineExtension` 一样属于内核吗"）；又改成 `@sofia/core/panel`，还是怪。

根因：**接口的形状由调用方定义。** `ChannelDef.deliver` 由内核定义，因为内核调用它；浏览器里的 `mount(el, ctx)` 只有 admin-web 外壳调用，内核从不调用。所以浏览器契约归外壳一侧，放进新包 `@sofia/panel`。

### 5. 第二次别扭：`registerPanel` 也一样（Q20）

同一原则继续推：`registerPanel` 的内容内核也从不读，只是替 admin 存着。但内核做中转仍有两件事只有它能做：

1. **依赖方向**：扩展与 admin 互不 import；
2. **生命周期**：只有内核知道哪个扩展加载成功、哪个失败或被禁用。

于是内核退化为一块**不透明的公告板**：

```ts
sofia.contribute(kind, value)     // 扩展在 setup 里贴卡片
sofia.host.contributions(kind)    // admin 在 start 时取卡片，只含已加载的扩展
```

内核代码里不出现 "panel"。`@sofia/panel` 通过 TypeScript **声明合并**把 `panel` 这个 kind 加进内核的 `Contributions` 接口。同一扩展对同一 kind 多次投递，后者覆盖前者（Q21），与"同名工具后注册替换前者"一致。

### 6. 外部审核：概念对了，实现细节不对

第一轮 16 条意见全部属实，典型的：

- Vite library 模式不替换 `process.env.NODE_ENV`，打包进去的 React 在浏览器直接报错；
- `new URL("./x.css", import.meta.url)` 在 library 模式下被内联成 base64，拿不到 CSS 文件；
- 页面真正依赖的是外壳全局类（`panel`、`btn`、`mono`……），不是 Tailwind → 公开样式类清单（Q22）；
- 内核没有"只能在 setup 调用"的检查，现有违规处理是发 `ext_error` 而非抛错；
- `PanelError` 是运行时类，仓库外的本地扩展经 jiti 加载会拿到另一份实例 → 改为按 `status` 字段判断；
- 静态目录若是 `~/.sofia` 本身，`secrets.json` 会被托管出去。

第二轮又抓到两处：`vite build -c` 不改变 root，入口和产物路径都会解析错；实施顺序会让中途 typecheck 失败、页面损坏 → 改成"先建新路，再逐个迁移，每次迁移三侧一起改"。

---

## 三、最终架构

```
               ┌──────────── @sofia/core ────────────┐
               │  contribute(kind, value)             │  公告板：只存、按扩展状态过滤，
               │  host.contributions(kind)            │  不认识 Panel
               └──────▲───────────────────▲──────────┘
        贴卡片 (setup) │                   │ 取卡片 (start)
   ┌───────────────────┴───┐        ┌──────┴────────────────────┐
   │ ext-usage / ext-trace │        │ ext-admin                 │
   │  routes: handler      │        │  /api/ext/<name>/* 路由   │
   │  page: dist/panel/... │        │  /panels/<name>/* 静态文件│
   └──────────┬────────────┘        │  GET /api/panels          │
              │ 只依赖类型          └──────────────┬────────────┘
              ▼                                    │ HTTP / WS
        @sofia/panel  ◄────────────────────  admin-web 外壳
     PanelDef / PanelPage / ctx              动态导航 + import(entry)
     /react: reactPage、组件                   + mount(div, ctx)
     base.css: 公开样式类
```

一次请求：扩展在 setup 投递 → 内核封口 → ext-admin 在 start 读取、校验、挂载 → 浏览器请求 `/api/panels` → 进入 `#/p/usage` → 外壳插入 css、`import` 页面模块、调用 `mount` → 页面用 `ctx.api` 请求自己的接口，用 `ctx.events` 订阅实时事件。

| 包 | 负责 | 不负责 |
|---|---|---|
| `@sofia/core` | 收集投递、跟随扩展生命周期 | 投递内容的形状与含义 |
| `@sofia/panel` | Panel 契约 + 浏览器 SDK（React 适配、组件、公开样式） | 运行时逻辑（主入口只有类型） |
| ext-admin | 校验、路由、静态托管、安全检查 | 任何具体扩展的业务 |
| admin-web | 外壳、`ctx` 的实现 | 任何具体扩展的页面 |
| ext-usage / ext-trace | 自己的数据、接口、页面 | 被如何展示 |

---

## 四、可以带走的原则

1. **调用方定义形状。** 谁调用一个接口，谁定义它。觉得"放哪都别扭"时，先问"这东西到底是谁在用"。
2. **中间人可以不懂内容。** 内核只做"按 kind 收集、跟随生命周期"，内容交给真正的使用方定义和校验；以后加一种卡片，内核不用改。
3. **先收窄问题，再设计机制。** 只为已存在的使用者设计；Trace 和 Usage 就是验证机制的第一批真实使用者。
4. **给未来留接口，不给未来写代码。** 不做沙箱，但页面只经 `ctx` 访问后端，以后换 iframe 时页面不用改。
5. **公开契约要显式。** 只有写进清单的样式类才算接口，其余随时可改。
6. **迁移每一步都可用。** 先建新路再拆旧路，每步结束测试和类型检查都通过。
7. **设计要经过对抗性审核。** 两轮外部审核挑出 18 个实现层问题，自己讨论很难发现；工具的具体行为（Vite、jiti、浏览器缓存）必须对着代码和文档核实。
