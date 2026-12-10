import type { IncomingMessage, ServerResponse } from "node:http"
import type { RunInfo, SofiaAPI, SofiaConfig } from "@sofia/core"
import { getCatalog } from "./catalog.ts"
import { listSecrets, updateSecrets } from "./home-files.ts"
import {
  assertSameOriginFetch, binary, HttpError, parseRequestUrl, readBody,
  Router, sendError, sendResult, serveStatic,
} from "./http.ts"
import type { Panels } from "./panels.ts"
import { queryTimelineFromParams, readTimelineImage, timelineMeta } from "./timeline.ts"

async function dispatchPanelRoute(panels: Panels, req: IncomingMessage, url: URL) {
  const method = req.method!
  const route = `${method} ${url.pathname}`
  const handler = panels.routes.get(route)
  if (!handler) throw new HttpError(404, `no route: ${route}`)

  const path = url.pathname.slice(url.pathname.indexOf("/", "/api/ext/".length))
  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req, true)
  return (await handler({ method, path, query: url.searchParams, body })) ?? null
}

export function createHttpHandler(
  sofia: SofiaAPI, panels: Panels, lastStartedRun: () => RunInfo | undefined,
  trusted: (req: IncomingMessage) => boolean,
) {
  const router = new Router()
  router.get("/api/panels", () => panels.list())
  router.get("/api/status", () => ({
    run: sofia.currentRun() ?? null,
    extensions: sofia.host.extensions().map(({ name, status }) => ({ name, status })),
  }))
  router.get("/api/extensions", () => sofia.host.extensions())
  router.get("/api/catalog", getCatalog)

  router.get("/api/secrets", async () => {
    const config = sofia.host.readConfig()
    const extensions = sofia.host.extensions()
    // 新保存的官方扩展在 Daemon 重启前也可以读取密钥状态。
    const pending = config.extensions?.some(({ use }) => !extensions.some((ext) => ext.use === use))
    const official = pending ? (await getCatalog()).officialExtensions : []
    return listSecrets(sofia.home, config, [...extensions, ...official])
  })
  router.put("/api/secrets", async ({ body }) => updateSecrets(sofia.home, await body()))
  router.get("/api/config", () => sofia.host.readConfig())
  router.put("/api/config", async ({ body }) => {
    const config = await body()
    try {
      sofia.host.writeConfig(config as SofiaConfig)
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : String(e))
    }
    return { ok: true }
  })

  router.post("/api/restart", () => {
    setTimeout(() => sofia.host.restart(), 50) // 先把响应发出去
    return { ok: true }
  })
  router.post("/api/stop", () => {
    sofia.abortRun("desktop")
    return { ok: true }
  })
  router.post("/api/compact", () => {
    sofia.compact("desktop")
    return { ok: true }
  })
  router.post("/api/session", () => {
    sofia.newSession("overview")
    return { ok: true }
  })

  router.get("/api/timeline", ({ url }) => queryTimelineFromParams(sofia, url.searchParams))
  router.get("/api/timeline/meta", () => timelineMeta(sofia, lastStartedRun()))
  router.get("/api/timeline/:seq/images/:index", ({ req, url, params }) => {
    const { seq = "", index = "" } = params
    // Router 会解码参数，图片地址仍要求原始路径中使用十进制数字。
    if (url.pathname.includes("%") || !/^[1-9]\d*$/.test(seq) || !/^(0|[1-9]\d*)$/.test(index)) {
      throw new HttpError(404, "image not found")
    }
    if (req.headers.origin === undefined) assertSameOriginFetch(req)
    const image = readTimelineImage(sofia, Number(seq), Number(index))
    if (!image) throw new HttpError(404, "image not found")
    return binary(image.bytes, image.mimeType, "private, max-age=31536000, immutable")
  })

  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!trusted(req)) return void res.writeHead(403, { "content-type": "text/plain" }).end("forbidden")
      const origin = req.headers.origin
      res.setHeader("Vary", "Origin")
      if (origin !== undefined) res.setHeader("Access-Control-Allow-Origin", origin)
      const { url, decoded } = parseRequestUrl(req)
      const asset = url.pathname.startsWith("/panels/")
      if (!asset && !url.pathname.startsWith("/api/")) {
        return void res.writeHead(404, { "content-type": "text/plain" }).end("not found")
      }
      if (req.method === "OPTIONS") {
        return void res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        }).end()
      }
      if (asset) {
        if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end()
        const [, , name, ...file] = decoded.split("/")
        const root = panels.root(name ?? "")
        if (!root) throw new HttpError(404, "not found")
        return serveStatic(res, file.join("/"), root)
      }
      const result = url.pathname.startsWith("/api/ext/")
        ? await dispatchPanelRoute(panels, req, url)
        : await router.dispatch(req, url)
      sendResult(res, result)
    } catch (e) {
      sendError(res, e)
    }
  }
}
