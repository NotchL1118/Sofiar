import { defineConfig } from "vitest/config"

export default defineConfig({
  test: { include: ["test/**/*.test.ts", "panel/**/*.test.ts"], env: { TZ: "UTC" } },
})
