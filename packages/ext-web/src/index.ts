import { defineExtension, secretRefSchema } from "@sofia/core"

interface WebConfig {
  apiKeySecret?: string
  apiBase?: string
  defaultCount?: number
  maxFetchChars?: number
  timeoutMs?: number
  localization?: string
  enableFetch?: boolean
}

interface SearchResult {
  title: string
  url: string
  summary?: string
  snippet?: string
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function textResult(text: string, details: object) {
  return { content: [{ type: "text" as const, text }], details }
}

function failure(text: string, error: string, status?: number) {
  return { ...textResult(text, { error, ...(status === undefined ? {} : { status }) }), isError: true }
}

function isWebUrl(url: string) {
  try {
    const { protocol, username, password } = new URL(url)
    return (protocol === "http:" || protocol === "https:") && !username && !password
  } catch {
    return false
  }
}

export default defineExtension<WebConfig>({
  name: "web",
  configSchema: {
    type: "object",
    properties: {
      apiKeySecret: { ...secretRefSchema("DEEPSEEK_SEARCH_API_KEY", "用于调用 DeepSeek Search & Fetch API，保存在本地 secrets.json"), title: "API Key" },
      apiBase: { type: "string", title: "API 地址", default: "https://api.deepseek.com", description: "DeepSeek Search & Fetch 接口地址" },
      defaultCount: { type: "integer", title: "默认返回条数", minimum: 1, maximum: 10, default: 5, description: "每次搜索默认返回的网页数量（1–10）" },
      maxFetchChars: { type: "integer", title: "网页正文上限", minimum: 1000, maximum: 100000, default: 12000, description: "读取网页时保留的最大字符数，超出部分截断" },
      timeoutMs: { type: "integer", title: "请求超时（毫秒）", minimum: 1000, maximum: 60000, default: 15000, description: "单次搜索或抓取的最长等待时间" },
      localization: { type: "string", title: "本地化 IP", description: "用于本地化搜索结果的 IP 地址（可选）" },
      enableFetch: { type: "boolean", title: "启用网页读取", default: true, description: "允许 Sofia 调用 web_fetch 读取网页 Markdown 正文" },
    },
  },
  setup(sofia) {
    const { apiBase = "https://api.deepseek.com", defaultCount = 5, timeoutMs = 15000, localization } = sofia.config
    const keyName = sofia.config.apiKeySecret ?? "DEEPSEEK_SEARCH_API_KEY"
    const apiKey = sofia.secret(keyName)
    if (!apiKey) throw new Error(`missing secret ${keyName} (add it to secrets.json)`)
    const base = apiBase.replace(/\/+$/, "")

    async function request(tool: "search" | "fetch", body: object, signal: AbortSignal | undefined,
      format: (payload: unknown) => ReturnType<typeof textResult> | undefined) {
      const timeout = AbortSignal.timeout(timeoutMs)
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      try {
        const response = await fetch(`${base}/v1/tools/${tool}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: requestSignal,
        })
        if (!response.ok) return failure(`DeepSeek 请求失败（HTTP ${response.status}）。`, "http_error", response.status)
        return format(await response.json()) ?? failure("DeepSeek 返回了无效的响应。", "invalid_response")
      } catch (error) {
        if (requestSignal.aborted) return signal?.aborted
          ? failure("DeepSeek 请求已取消。", "aborted") : failure("DeepSeek 请求超时。", "timeout")
        if (error instanceof SyntaxError) return failure("DeepSeek 返回了无效的响应。", "invalid_response")
        return failure("无法完成 DeepSeek 请求。", "request_failed")
      }
    }

    sofia.registerTool({
      name: "search",
      label: "搜索网页",
      description: "搜索公开网页，返回标题、链接和摘要。需要网页正文时，可使用 web_fetch（若已启用）。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 128 },
          count: { type: "integer", minimum: 1, maximum: 10, default: defaultCount },
          ori_question: { type: "string", minLength: 1, maxLength: 128, description: "触发搜索的原始问题（可选）" },
        },
        required: ["query"],
      },
      execute: (_id, { query, count = defaultCount, ori_question }: { query: string; count?: number; ori_question?: string }, signal) =>
        request("search", { query, count, need_content: false, ...(ori_question ? { ori_question } : {}), ...(localization ? { localization } : {}) },
          signal, (payload) => {
            if (!isObject(payload) || !Array.isArray(payload.results)) return
            const results: SearchResult[] = []
            for (const item of payload.results) {
              if (!isObject(item) || typeof item.url !== "string") continue
              results.push({
                title: typeof item.title === "string" ? item.title : "",
                url: item.url,
                ...(typeof item.summary === "string" ? { summary: item.summary } : {}),
                ...(typeof item.snippet === "string" ? { snippet: item.snippet } : {}),
              })
            }
            if (payload.results.length > 0 && results.length === 0) return
            const text = results.map(({ title, url, summary, snippet }, i) =>
              [`${i + 1}. ${title || url}`, url, summary || snippet].filter(Boolean).join("\n")).join("\n\n")
            return textResult(text || "没有找到搜索结果。", { results })
          }),
    })

    if (sofia.config.enableFetch === false) return
    const maxFetchChars = sofia.config.maxFetchChars ?? 12000
    sofia.registerTool({
      name: "fetch",
      label: "读取网页",
      description: "读取公开 HTTP 或 HTTPS 网页的 Markdown 正文。可使用搜索结果中的链接。",
      parameters: {
        type: "object",
        properties: { url: { type: "string", minLength: 1, maxLength: 8192 } },
        required: ["url"],
      },
      execute: async (_id, { url }: { url: string }, signal) => {
        if (!isWebUrl(url)) return failure("请输入不含用户名或密码的 HTTP 或 HTTPS URL。", "invalid_url")
        return request("fetch", { url }, signal, (payload) => {
          if (!isObject(payload) || typeof payload.content !== "string") return
          const title = typeof payload.title === "string" ? payload.title : ""
          const { content } = payload
          const totalChars = content.length
          const truncated = totalChars > maxFetchChars
          const body = truncated
            ? content.slice(0, maxFetchChars) + `\n\n（正文已截断，共 ${totalChars} 字符。）`
            : content || "网页没有可读取的正文。"
          return textResult(title ? `${title}\n\n${body}` : body, { url, title, totalChars, truncated })
        })
      },
    })
  },
})
