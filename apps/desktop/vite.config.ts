import { randomBytes } from "node:crypto"
import { glob, readFile } from "node:fs/promises"
import { join, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { browserDirectives } from "@sofia/panel/vite"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

// Vite injects hot-updated CSS into style elements on the development server.
const styleNonce = randomBytes(16).toString("base64")

export default defineConfig({
  base: "./",
  plugins: [tailwindcss(), browserDirectives, {
    // Browser builds fetch the same paths as Vite dev. Electron reads the original files via sofia-asset.
    name: "bundled-avatar",
    apply: "build",
    async generateBundle() {
      const root = fileURLToPath(new URL("./assets/avatar/", import.meta.url))
      for await (const file of glob(["model.vrm", "motions/*.vrma", "motions/LICENSE.txt"], { cwd: root })) {
        this.emitFile({ type: "asset", fileName: "assets/avatar/" + file.split(sep).join("/"), source: await readFile(join(root, file)) })
      }
    },
  }, {
    name: "dev-style-nonce",
    apply: "serve",
    config: () => ({ html: { cspNonce: styleNonce } }),
    transformIndexHtml: html => html.replace("style-src 'self'", `style-src 'self' 'nonce-${styleNonce}'`),
  }],
})
