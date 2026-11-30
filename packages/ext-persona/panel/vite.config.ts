import { defineConfig } from "vite"
import { browserDirectives } from "@sofia/panel/vite"

export default defineConfig({
  root: import.meta.dirname,
  plugins: [browserDirectives],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "../dist/panel",
    emptyOutDir: true,
    lib: { entry: "index.ts", formats: ["es"], fileName: () => "index.js", cssFileName: "index" },
  },
})
