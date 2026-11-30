# Sofia 的本机工具与 Pi 1.5.2

**可以自己写。** Sofia 已经能注册模型可调用的工具。对运行在 Mac 上的 Sofia，建议用一个可选的 `local` 扩展提供 `read`、`write`、`edit`、`bash`，文件操作用 Node 的 `fs`，执行命令用 `child_process`。这样能沿用现有对话、记忆和停止机制。直接复用 Pi 更适合需要跟随上游图片处理、宽松匹配或跨平台进程行为的情形。Pi 1.5.2 的包公开导出四个工具工厂，但安装单位是整个 coding-agent，依赖还包括终端界面、图片处理和代码执行组件。[Sofia 扩展接口](../../packages/core/src/types.ts) · [内核设计决定](../adr/0002-own-kernel-on-pi-agent-core.md) · [Pi 包导出与依赖](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/package.json)

## Pi 工具清单

**Pi 自带 `bash`。** 如果 Sofia 需要在运行她的 Mac 上执行终端命令，一个可选扩展就能接入这个工具。Sofia 当前用的是 `pi-agent-core` 1.5.2，仓库自带的扩展尚未提供通用命令执行。下文按同版本 `@earendil-works/pi-coding-agent` 核对。[Sofia 依赖锁定](../../pnpm-lock.yaml) · [内核设计决定](../adr/0002-own-kernel-on-pi-agent-core.md) · [Pi 1.5.2 工具导出](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/index.ts#L253-L281)

| 工具 | 在 Pi 中 | 能做什么 |
|---|---|---|
| `bash` | 默认 | 运行本机命令，例如 `git status`，并读回输出 |
| `read` | 默认 | 读取文本文件或查看支持格式的图片 |
| `edit` | 默认 | 在已有文件中定位一段原文并替换 |
| `write` | 默认 | 新建文件，或覆盖整个文件 |
| `grep` | 可选 | 搜索文件内容，返回匹配行和行号 |
| `find` | 可选 | 按文件名或路径模式查找文件，例如 `**/*.md` |
| `ls` | 可选 | 列出目录中的文件和子目录 |
| `powershell` | 可选，仅 Windows | 运行 PowerShell 命令 |

以上八项是 Pi 的内置工具。Pi 另有一组现成的只读工具 `createReadOnlyTools(cwd)`，包含 `read`、`grep`、`find`、`ls`。[官方工具清单](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/docs/cli.md#tool-options) · [默认设置](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/docs/settings.md#tools) · [只读组合](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/index.ts#L185-L204)

**`bash` 在哪里执行，取决于扩展跑在哪里。** Pi 默认在指定的 `cwd` 启动一个本机 shell，合并返回标准输出和错误输出。每次调用可设置超时（秒），省略时默认不限时。`cwd` 只决定从哪个目录出发，命令能访问哪些文件、能启动哪些程序，取决于运行 Sofia 的进程所拥有的系统权限。[Pi 的 bash 实现](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/bash.ts#L36-L39) · [本机子进程实现](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/bash.ts#L99-L155)

**直接复用的接入方式。** 可以让一个名为 `local` 的可选扩展依赖 `@earendil-works/pi-coding-agent@1.5.2`，在 `setup` 里调用 `sofia.registerTool(createBashTool(cwd))`。按 Sofia 的命名规则，模型看到的工具叫 `local_bash`。如果需要全部四个默认工具，扩展可逐个注册 `createCodingTools(cwd)` 返回的工具。[Pi 工具工厂](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/index.ts#L185-L204) · [扩展注册规则](../extending.md)

## 四个工具值得自己实现到什么程度

| 工具和输入 | Pi 1.5.2 的执行行为 | Sofia 首版建议 |
|---|---|---|
| `read(path, offset?, limit?)` | 文本按行读取，行号从 1 开始，每次最多返回 2,000 行或 50 KiB，以先达到的上限为准。截断时给下一次的行号。起始行本身就过长时单独提示。支持的图片按文件内容识别，处理后作为图片交给模型。[读取实现](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/read.ts) · [流式读取测试](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/test/read-streaming.test.ts) | 先做 UTF-8 文本、按行续读、超长行提示。边读边计字节，跨数据块的中文也要解码正确。有看本机截图的需求时，再加格式识别、尺寸限制和图片返回。 |
| `write(path, content)` | 递归创建父目录，以 UTF-8 创建或覆盖整个文件。它与 `edit` 共享同文件写入队列。默认直接调用 `writeFile`，进程中断仍可能留下未写完整的文件。[写入实现](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/write.ts) · [写入队列](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/file-mutation-queue.ts) | 保留创建目录、整文件覆盖和同文件排队。两个工具共用一套写入逻辑，取消时等正在进行的写入结束后再放行下一项。 |
| `edit(path, edits[])` | 每项是一对 `oldText`、`newText`。整批在同一份原文上定位，优先精确匹配，也会对行尾空白、引号等差异作兼容。缺失、重复、重叠会报错。验证全部通过才写回，保留 UTF-8 BOM 和未改行的换行符，并返回差异。[编辑实现](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/edit.ts) · [匹配与差异](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/edit-diff.ts) | 保留批量、唯一精确匹配和整批校验。任何一项对不上，保留原文件并提示重读。先保留现有换行和 BOM，宽松匹配及给编辑器用的补丁可后补。 |
| `bash(command, timeout?)` | macOS 默认优先用 `/bin/bash -c`，每次启动新进程。持续读取两路输出，给模型的是末尾 2,000 行或 50 KiB，截断后可从临时文件取全文。非零退出码标为失败，超时或取消会尝试终止整个进程组。[命令执行](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/bash.ts) · [进程组处理](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/utils/shell.ts) · [输出缓冲](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/output-accumulator.ts) | 从配置的工作目录启动 Bash，设有限的默认超时，接 Sofia 的停止信号。保留输出末尾与退出状态，标明省略量。首版可省去全文日志。测试要覆盖命令已退出、子进程仍持有输出管道的情况。 |

**同文件并发是首版就会遇到的问题。** pi-agent-core 默认允许同一轮的多个工具并行执行。Pi 用真实路径将已经存在的文件及其符号链接排到同一队列，尚不存在的路径按解析出的绝对路径排队。它协调的是本进程里经过这条队列的调用，命令行程序和其他编辑器仍然可以同时写文件。[Agent 的默认执行方式](https://github.com/earendil-works/pi/blob/v1.5.2/packages/agent/src/agent.ts) · [Pi 写入队列](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/src/core/tools/file-mutation-queue.ts)

**工作目录和输出范围要由 Sofia 明确定义。** 建议把项目目录配给扩展，将 `sofia.home` 留给永久记忆和配置。现有工具对所有 Room 可见，若只希望在指定 Room 使用，可由 `tool_call` 按当前 Run 拦截。内核会把最终工具结果写进 Timeline，启用 Trace 且使用默认设置时还会记录参数和结果。因此文件片段和命令输出要在返回前限量，涉及凭据的内容要在进入工具参数或返回值前处理。若要把命令可访问的文件限制在某个目录，还需要操作系统级隔离。[工具与 Room](../architecture.md#64-工具注册表) · [工具调用与消息持久化](../../packages/core/src/kernel.ts) · [Trace 的记录范围](../../packages/ext-trace/src/index.ts)

**验证依据。** Pi 的回归测试包含同批某一处匹配失败时文件保持原样、混合换行保留、中文等多字节字符跨块读取、命令失败及超时后取回截断输出。本次在 macOS 临时目录用 Node 新建并读取 UTF-8 文件，替换中文后逐字节核对，确认保留 BOM 和 CRLF。另一次验证中，Bash 与它启动的 `sleep` 处于同一进程组，向组发送停止和终止信号后输出管道提前关闭。Sofia 扩展的端到端行为仍待实现验证。[批量编辑测试](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/test/tools.test.ts#L389-L447) · [混合换行测试](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/test/tools.test.ts#L1828-L1850) · [读取边界测试](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/test/read-streaming.test.ts) · [命令测试](https://github.com/earendil-works/pi/blob/v1.5.2/packages/coding-agent/test/tools.test.ts)
