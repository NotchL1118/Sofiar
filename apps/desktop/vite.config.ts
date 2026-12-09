import { randomBytes } from "node:crypto"
import { browserDirectives } from "@sofia/panel/vite"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

// Vite injects hot-updated CSS into style elements on the development server.
const styleNonce = randomBytes(16).toString("base64")

export default defineConfig({
  base: "./",
  plugins: [tailwindcss(), browserDirectives, {
    name: "dev-style-nonce",
    apply: "serve",
    config: () => ({ html: { cspNonce: styleNonce } }),
    transformIndexHtml: html => html.replace("style-src 'self'", `style-src 'self' 'nonce-${styleNonce}'`),
  }],
})
