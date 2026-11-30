import { browserDirectives } from "@sofia/panel/vite"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  base: "./",
  plugins: [tailwindcss(), browserDirectives],
})
