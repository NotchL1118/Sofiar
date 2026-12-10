import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"

if (process.platform === "darwin") {
  const native = resolve(import.meta.dirname, "../native")
  const build = join(native, "build")
  mkdirSync(build, { recursive: true })
  execFileSync("swiftc", [
    "-O", "-module-cache-path", join(build, "module-cache"),
    join(native, "glance-helper.swift"), "-o", join(build, "glance-helper"),
  ], { stdio: "inherit" })
}
