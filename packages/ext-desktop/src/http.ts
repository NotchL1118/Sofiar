import { readFileSync, realpathSync, statSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { extname, join, sep } from "node:path"

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function readBody(req: IncomingMessage, allowEmpty = false): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 2_000_000) throw new HttpError(413, "body too large")
    chunks.push(chunk as Buffer)
  }
  if (allowEmpty && !size) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new HttpError(400, "invalid JSON body")
  }
}

/** 图片的 base64 不发给页面。 */
export const withoutImages = (_key: string, value: any) =>
  value && value.type === "image" && typeof value.data === "string"
    ? { type: "image", mimeType: value.mimeType, data: "", omitted: value.data.length }
    : value

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".map": "application/json; charset=utf-8",
}

export function serveStatic(res: ServerResponse, decoded: string, root: string): void {
  const file = join(root, decoded)
  if (!file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile() ||
    !(extname(file) in MIME) || file.endsWith("package.json") || !realpathSync(file).startsWith(root + sep)) {
    res.writeHead(404, { "content-type": "text/plain" }).end("not found")
    return
  }
  const content = readFileSync(file)
  res.writeHead(200, { "content-type": MIME[extname(file)]!, "cache-control": "no-cache" }).end(content)
}

const rawResponse = Symbol("RawResponse")

export interface RawResponse {
  [rawResponse]: true
  status: number
  headers: Record<string, string>
  body: Buffer
}

export function binary(body: Buffer, contentType: string, cacheControl = "no-store"): RawResponse {
  return {
    [rawResponse]: true,
    status: 200,
    headers: {
      "content-type": contentType,
      "content-length": String(body.length),
      "cache-control": cacheControl,
    },
    body,
  }
}

function isRawResponse(value: unknown): value is RawResponse {
  return typeof value === "object" && value !== null && rawResponse in value
}

export function sendResult(res: ServerResponse, value: unknown): void {
  if (isRawResponse(value)) {
    res.writeHead(value.status, value.headers).end(value.body)
    return
  }
  const body = JSON.stringify(value, withoutImages)
  res.writeHead(200, { "content-type": MIME[".json"]!, "cache-control": "no-store" }).end(body)
}

export function sendError(res: ServerResponse, error: unknown): void {
  const code = error && typeof error === "object" && "status" in error ? error.status : undefined
  const status = typeof code === "number" && Number.isInteger(code) && code >= 200 && code <= 599 ? code : 500
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error)
  res.writeHead(status, { "content-type": MIME[".json"]! }).end(JSON.stringify({ error: message }))
}

/** HTTP 和 WebSocket 共用本机 Host 与桌面来源校验。 */
export function isTrustedRequest(req: IncomingMessage, allowedOrigins: readonly string[] = []): boolean {
  const host = req.headers.host
  const port = req.socket.localPort
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false
  const origin = req.headers.origin
  return origin === undefined || origin === "file://" || origin === `http://${host}` ||
    (/^https?:\/\//i.test(origin) && allowedOrigins.includes(origin))
}

export function assertSameOriginFetch(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"]
  if (typeof site === "string" && site !== "same-origin" && site !== "none") {
    throw new HttpError(403, "forbidden")
  }
}

export function parseRequestUrl(req: IncomingMessage): { url: URL; decoded: string } {
  const target = req.url ?? "/"
  // URL.parse 会消去 .. 段，须在规范化前检查原始路径。
  const rawPath = target.split(/[?#]/, 1)[0]!
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    throw new HttpError(400, "invalid URL")
  }
  if (decoded.split(/[/\\]/).includes("..")) throw new HttpError(404, "not found")
  const url = URL.parse(target, `http://${req.headers.host}`)
  if (!url) throw new HttpError(400, "invalid URL")
  return { url, decoded }
}

export interface RouteContext {
  req: IncomingMessage
  url: URL
  params: Record<string, string>
  body: () => Promise<unknown>
}

type Handler = (context: RouteContext) => unknown

function matchPath(pattern: string[], path: string[]): Record<string, string> | undefined {
  if (pattern.length !== path.length) return
  const params: Record<string, string> = {}
  for (const [index, segment] of pattern.entries()) {
    const actual = path[index]!
    if (segment.startsWith(":")) params[segment.slice(1)] = decodeURIComponent(actual)
    else if (segment !== actual) return
  }
  return params
}

export class Router {
  private readonly routes: { method: string; segments: string[]; handler: Handler }[] = []

  private add(method: string, pattern: string, handler: Handler): void {
    this.routes.push({ method, segments: pattern.split("/"), handler })
  }

  get(pattern: string, handler: Handler): void { this.add("GET", pattern, handler) }
  put(pattern: string, handler: Handler): void { this.add("PUT", pattern, handler) }
  post(pattern: string, handler: Handler): void { this.add("POST", pattern, handler) }
  delete(pattern: string, handler: Handler): void { this.add("DELETE", pattern, handler) }

  async dispatch(req: IncomingMessage, url: URL): Promise<unknown> {
    const path = url.pathname.split("/")
    let matchedPath = false
    for (const route of this.routes) {
      const params = matchPath(route.segments, path)
      if (!params) continue
      matchedPath = true
      if (route.method === req.method) {
        return route.handler({ req, url, params, body: () => readBody(req) })
      }
    }
    if (matchedPath) throw new HttpError(405, "method not allowed")
    throw new HttpError(404, `no route: ${req.method} ${url.pathname}`)
  }
}
