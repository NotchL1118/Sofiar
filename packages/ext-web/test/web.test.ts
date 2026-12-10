import type { SofiaAPI } from "@sofia/core"
import { afterEach, expect, it, vi } from "vitest"
import web from "../src/index.ts"

type WebAPI = Parameters<typeof web.setup>[0]
type Tool = Parameters<SofiaAPI["registerTool"]>[0]

function setup(config: WebAPI["config"] = {}, secret: WebAPI["secret"] = () => "test-key") {
  const tools = new Map<string, Tool>()
  const api: Pick<WebAPI, "config" | "secret" | "registerTool"> = {
    config,
    secret,
    registerTool(tool) {
      const name = `${web.name}_${tool.name}`
      tools.set(name, tool)
      return { name, unregister: () => { tools.delete(name) } }
    },
  }
  web.setup(api as WebAPI)
  return tools
}

afterEach(() => vi.unstubAllGlobals())

it("names the missing default or configured secret when setup fails", () => {
  expect(() => setup({}, () => undefined)).toThrow("missing secret DEEPSEEK_SEARCH_API_KEY")
  expect(() => setup({ apiKeySecret: "CUSTOM_SEARCH_KEY" }, () => undefined)).toThrow("missing secret CUSTOM_SEARCH_KEY")
})

function respond(payload: unknown) {
  const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payload))
  vi.stubGlobal("fetch", request)
  return request
}

it("searches with summaries and forwards the query, count, original question and localization", async () => {
  const results = [
    { title: "Sofia", url: "https://example.com/sofia", summary: "Full summary", snippet: "Short snippet" },
    { title: "Documentation", url: "https://example.com/docs", summary: "", snippet: "Fallback snippet" },
  ]
  const request = respond({ results })
  const search = setup({ apiBase: "https://search.example.com/", localization: "192.0.2.1", defaultCount: 7 }).get("web_search")!
  const query = "Sofia documentation"
  const ori_question = "Where can I find the Sofia docs?"
  const result = await search.execute("call", { query, count: 2, ori_question })
  const [url, init] = request.mock.calls[0]!
  expect(url).toBe("https://search.example.com/v1/tools/search")
  expect(init?.method).toBe("POST")
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key")
  expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json")
  expect(JSON.parse(String(init?.body))).toEqual({ query, count: 2, need_content: false, ori_question, localization: "192.0.2.1" })
  expect(result.content).toEqual([{ type: "text", text: "1. Sofia\nhttps://example.com/sofia\nFull summary\n\n2. Documentation\nhttps://example.com/docs\nFallback snippet" }])
  expect(result.details).toEqual({ results })
})

it("reports empty search results and uses the configured or built-in count", async () => {
  const request = respond({ results: [] })
  for (const [config, count] of [[{ defaultCount: 7 }, 7], [{}, 5]] as const) {
    const result = await setup(config).get("web_search")!.execute("call", { query: "Sofia" })
    expect(result.content).toEqual([{ type: "text", text: "没有找到搜索结果。" }])
    expect(result.details).toEqual({ results: [] })
    expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toEqual({ query: "Sofia", count, need_content: false })
  }
})

it("returns an HTTP error without exposing the upstream response body", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private upstream body", { status: 429 })))
  const result = await setup().get("web_search")!.execute("call", { query: "Sofia" })
  expect(result).toMatchObject({ isError: true, details: { status: 429 }, content: [{ text: expect.stringContaining("429") }] })
  expect(JSON.stringify(result)).not.toContain("private upstream body")
})

it.each([null, { results: [null] }, { results: [{ title: "Sofia", url: 5 }] }])("rejects malformed search results (%j)", async (payload) => {
  respond(payload)
  const result = await setup().get("web_search")!.execute("call", { query: "Sofia" })
  expect(result).toMatchObject({ isError: true, details: { error: "invalid_response" } })
})

function waitForAbort() {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const signal = init!.signal!
    signal.throwIfAborted()
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
  }))
}

it("accepts nullable optional fields in search and fetch responses", async () => {
  respond({ results: [{ title: "Sofia", url: "https://example.com/sofia", summary: null, snippet: "Snippet" }] })
  const search = await setup().get("web_search")!.execute("call", { query: "Sofia" })
  expect(search.content).toEqual([{ type: "text", text: "1. Sofia\nhttps://example.com/sofia\nSnippet" }])

  respond({ title: null, content: "# Body" })
  const fetched = await setup().get("web_fetch")!.execute("call", { url: "https://example.com/sofia" })
  expect(fetched).toEqual({
    content: [{ type: "text", text: "# Body" }],
    details: { url: "https://example.com/sofia", title: "", totalChars: 6, truncated: false },
  })
})

it("times out a slow search", async () => {
  waitForAbort()
  const result = await setup({ timeoutMs: 20 }).get("web_search")!.execute("call", { query: "Sofia" })
  expect(result).toMatchObject({ isError: true, details: { error: "timeout" } })
})

it("cancels an in-flight search when the Run is aborted", async () => {
  waitForAbort()
  const controller = new AbortController()
  const result = setup().get("web_search")!.execute("call", { query: "Sofia" }, controller.signal)
  controller.abort()
  await expect(result).resolves.toMatchObject({ isError: true, details: { error: "aborted" } })
})

it.each(["not a URL", "file:///tmp/page", "ftp://example.com/page", "https://user:pass@example.com/page"])(
  "rejects an unsupported URL without sending a fetch request (%s)", async (url) => {
    const request = respond({})
    const result = await setup().get("web_fetch")!.execute("call", { url })
    expect(result).toMatchObject({ isError: true, details: { error: "invalid_url" } })
    expect(request).not.toHaveBeenCalled()
  },
)

it("fetches Markdown and returns its title and metadata", async () => {
  const request = respond({ title: "Sofia docs", content: "# Intro\n\n**Markdown**" })
  const url = "http://example.com/docs"
  const result = await setup().get("web_fetch")!.execute("call", { url })
  expect(request.mock.calls[0]?.[0]).toBe("https://api.deepseek.com/v1/tools/fetch")
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({ url })
  expect(result).toEqual({
    content: [{ type: "text", text: "Sofia docs\n\n# Intro\n\n**Markdown**" }],
    details: { url, title: "Sofia docs", totalChars: 21, truncated: false },
  })
})

it("truncates fetched Markdown to the configured character limit", async () => {
  respond({ content: "a".repeat(1200) })
  const url = "https://example.com/docs"
  const result = await setup({ maxFetchChars: 1000 }).get("web_fetch")!.execute("call", { url })
  expect(result).toEqual({
    content: [{ type: "text", text: "a".repeat(1000) + "\n\n（正文已截断，共 1200 字符。）" }],
    details: { url, title: "", totalChars: 1200, truncated: true },
  })
})

it("reports empty page content and rejects invalid payloads", async () => {
  const url = "https://example.com/docs"
  const fetchPage = setup().get("web_fetch")!
  respond({ title: "Empty page", content: "" })
  expect(await fetchPage.execute("call", { url })).toEqual({
    content: [{ type: "text", text: "Empty page\n\n网页没有可读取的正文。" }],
    details: { url, title: "Empty page", totalChars: 0, truncated: false },
  })
  respond({ title: "Invalid page" })
  expect(await fetchPage.execute("call", { url })).toMatchObject({ isError: true, details: { error: "invalid_response" } })
})

it("registers only search when fetching is disabled", () => {
  expect([...setup({ enableFetch: false }).keys()]).toEqual(["web_search"])
})
