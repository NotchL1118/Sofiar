import { mkdir, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { build } from "vite"

const page = resolve(import.meta.dirname, "../src/motion-preview")
const destination = resolve(import.meta.dirname, "../../../tools/vrm-pipeline/dist/动作预览.html")
const result = await build({
  root: page,
  configFile: false,
  publicDir: false,
  base: "./",
  build: {
    write: false,
    target: "es2022",
    modulePreload: false,
    assetsInlineLimit: () => true,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})

// Embed Vite's generated entry and styles so the page also works under file://.
const html = result.output.find(entry => entry.fileName === "index.html")
let document = html.source
for (const entry of result.output) {
  const url = "./" + entry.fileName
  if (entry === html) continue
  if (entry.type === "chunk") {
    document = document.replace(/<script\b[^>]* src="([^"]+)"[^>]*><\/script>/g, (tag, src) =>
      src === url ? `<script type="module">${entry.code.replace(/<\/script/gi, "<\\/script")}</script>` : tag)
  } else if (entry.fileName.endsWith(".css")) {
    document = document.replace(/<link\b[^>]* href="([^"]+)"[^>]*>/g, (tag, href) =>
      href === url ? `<style>${entry.source}</style>` : tag)
  } else {
    throw new Error("离线页面仍引用独立文件：" + entry.fileName)
  }
}
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, document)
console.log("动作预览已生成：" + destination)
