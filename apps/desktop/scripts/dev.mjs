import { spawn } from "node:child_process"
import { once } from "node:events"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import electron from "electron"
import { createServer } from "vite"

const desktop = resolve(import.meta.dirname, "..")
const home = resolve(process.env.SOFIA_HOME || join(homedir(), ".sofia-dev"))
await import("./build-glance-helper.mjs")
const server = await createServer({ root: desktop, server: { host: "127.0.0.1" } })
try {
  await server.listen()
  server.printUrls()
  // Electron's normal boot initializes a missing config in this home.
  const child = spawn(electron, ["."], {
    cwd: desktop,
    stdio: "inherit",
    env: { ...process.env, SOFIA_HOME: home, SOFIA_DESKTOP_DEV_URL: server.resolvedUrls.local[0] },
  })
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill("SIGTERM"))
  const [code, signal] = await once(child, "exit")
  process.exitCode = code ?? (signal === "SIGTERM" || signal === "SIGINT" ? 0 : 1)
} finally {
  await server.close()
}
