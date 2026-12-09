# @sofia/panel

Panel 是 Extension 提供给桌面客户端的一组 HTTP 接口，可附带一个显示在桌面设置中的页面。主入口提供 TypeScript 类型。Extension 在 `setup` 中用 `sofia.contribute("panel", def)` 投递 `PanelDef`，`ext-desktop` 在启动时读取已加载 Extension 的投递。

## 接口与页面

- `routes` 的键由方法和路径组成，如 `"GET /report"`。支持 GET、POST、PUT、DELETE，路径精确匹配。`ext-desktop` 会在路径前加上 `/api/ext/<扩展名>`。
- handler 接收 `{ method, path, query, body }`，其中 `path` 是扩展内的路径，`query` 是 `URLSearchParams`，空请求体对应 `undefined`。返回值按 JSON 编码，`undefined` 编码成 `null`。抛出的错误可带数值 `status` 指定 HTTP 状态码，其余异常返回 500，消息放在响应的 `error` 字段中。
- `page.entry` 是构建产物 `dist/panel/index.js` 的绝对路径。导航显示 `page.title`，可用 `page.icon` 指定 kebab-case 的 Lucide 图标名。入口存在时页面出现在导航中，同目录的 `index.css` 由外壳随页面加载和移除。
- 页面模块默认导出 `PanelPage`。外壳调用 `mount(el, ctx)`，离开页面时调用其返回的清理函数。React 页面可用 `export default reactPage(Component)`。适配器以及 `Input`、`Select`、`SegmentedControl`、`Dialog` 等组件由 `@sofia/panel/react` 导出。

组件通过 `ctx.api("/report", { signal })` 请求本扩展的接口，非 2xx 响应会抛出含服务端消息的错误。`ctx.events.subscribe(fn)` 订阅外壳收到的事件，`ctx.connection.connected` 读取当前连接状态，`ctx.connection.subscribe(fn)` 订阅状态变化。两种订阅都返回取消函数，页面应在卸载时调用。`ctx.notify(message, error?)` 在桌面设置中显示提示。

## 公开样式类

桌面客户端全局加载一次 `@sofia/panel/base.css`。Panel 直接使用下表中的类，并继承主题变量，如 `--panel`、`--text`、`--muted`、`--accent` 和 `--font-code`，颜色随外壳主题切换。

| 用途 | 类名 |
| --- | --- |
| 页头与说明 | `page-head`、`page-caption` |
| 内容区块 | `panel`、`panel-header` |
| 摘要与统计卡片 | `summary-grid`、`stat-card`、`card-label`、`stat-icon`、`stat-value`、`card-foot` |
| 按钮 | `btn`、`btn-primary`（与 `btn` 合用）、`icon-btn` |
| 状态与提示 | `badge`、`dot`（可配 `green` 或 `red`）、`empty-state`、`stream-empty`、`empty-glyph`、`error-box` |
| 文字 | `mono`、`muted`、`accent-text` |

表中类名构成公开契约，改名或删除属于破坏性变更。Panel 自有类名使用扩展前缀，如 `usage-chart`。共享组件的内部结构和类名可能随版本调整，变更后应同步构建外壳与 Panel。构建配置和开发命令见[编写 Extension](../../docs/extending.md)。
