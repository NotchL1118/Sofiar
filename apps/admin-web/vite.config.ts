import type { ClientRequest, IncomingMessage } from "node:http"
import { browserDirectives } from "@sofia/panel/vite"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

const target = "http://127.0.0.1:47820"

function forwardLocalOrigin(proxyReq: ClientRequest, req: IncomingMessage) {
  const host = req.headers.host ?? ""
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && req.headers.origin === `http://${host}`) {
    proxyReq.setHeader("origin", target)
  }
}

export default defineConfig({
  plugins: [tailwindcss(), browserDirectives],
  build: {
    rollupOptions: { output: { manualChunks: { "react-dom": ["react-dom/client"] } } },
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/panels": {
        target, changeOrigin: true,
        configure(proxy) { proxy.on("proxyReq", forwardLocalOrigin) },
      },
      "/api": {
        target, changeOrigin: true, ws: true,
        configure(proxy) {
          proxy.on("proxyReq", forwardLocalOrigin)
          proxy.on("proxyReqWs", forwardLocalOrigin)
        },
      },
    },
  },
})
