import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

if (process.platform !== "darwin") throw new Error("Packaging Sofia.app requires macOS (sips, iconutil and codesign).")

const desktop = resolve(import.meta.dirname, "..")
const { name, version, main, type } = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"))
const release = join(desktop, "release")
mkdirSync(release, { recursive: true })
const stage = mkdtempSync(join(release, ".package-"))
const bundle = join(stage, "Sofia.app")
const resources = join(bundle, "Contents", "Resources")
const app = join(resources, "app")
const daemon = join(resources, "daemon")

function run(command, args, options) {
  execFileSync(command, args, { cwd: desktop, stdio: "inherit", ...options })
}

function build(packageName, script, outDir) {
  run("pnpm", ["--filter", packageName, "run", script, "--outDir", outDir, "--emptyOutDir", "--logLevel", "warn"])
}

function stageDaemon() {
  run("pnpm", ["--filter", "@sofia/daemon", "deploy", "--prod", "--legacy", "--offline", daemon])
  // Legacy deploy includes the daemon's workspace-only tests and their config.
  for (const file of ["test", "vitest.config.ts", "tsconfig.json"]) {
    rmSync(join(daemon, file), { recursive: true, force: true })
  }
  // Build Panel assets into the deployed packages, including dist/ that a deploy may omit.
  for (const panel of ["ext-persona", "ext-trace", "ext-usage"]) {
    build(`@sofia/${panel}`, "build:panel", join(daemon, "node_modules", "@sofia", panel, "dist", "panel"))
  }

  writeFileSync(join(daemon, "entry.cjs"), `// Keep transpilation caches out of the signed application.
process.env.JITI_FS_CACHE = "false"
const jiti = require("jiti").createJiti(__filename)
// The desktop catalog also loads installed TypeScript extensions with require().
require.extensions[".ts"] = (mod, filename) => { mod.exports = jiti(filename) }
jiti.import("./src/cli.ts")
`)
}

// Each ICNS chunk starts with a four-character tag and its total size in bytes.
function iconChunk(tag, data) {
  const header = Buffer.alloc(8)
  header.write(tag)
  header.writeUInt32BE(8 + data.length, 4)
  return Buffer.concat([header, data])
}

function makeIcon() {
  const iconset = join(stage, "Sofia.iconset")
  const icon = join(resources, "Sofia.icns")
  const images = []
  mkdirSync(iconset)
  for (const [size, standard, retina] of [
    [16, "icp4", "ic11"], [32, "icp5", "ic12"], [128, "ic07", "ic13"],
    [256, "ic08", "ic14"], [512, "ic09", "ic10"],
  ]) {
    for (const [scale, tag] of [[1, standard], [2, retina]]) {
      const pixels = String(size * scale)
      const file = join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`)
      run("sips", ["-z", pixels, pixels, join(app, "assets", "icon.png"), "--out", file], { stdio: ["ignore", "ignore", "inherit"] })
      images.push({ tag, file })
    }
  }
  try {
    run("iconutil", ["-c", "icns", "-o", icon, iconset])
  } catch (error) {
    if (error.status !== 1) throw error
    // Some sandboxed Macs can decode ICNS but cannot run the system encoder.
    console.warn("Packing the PNG representations directly and validating them with iconutil.")
    const chunks = images.map(({ tag, file }) => iconChunk(tag, readFileSync(file)))
    writeFileSync(icon, iconChunk("icns", Buffer.concat(chunks)))
    run("iconutil", ["-c", "iconset", "-o", join(stage, "check.iconset"), icon])
  }
}

try {
  run(process.execPath, ["scripts/build-glance-helper.mjs"])
  run("ditto", ["--norsrc", "--noextattr", join(desktop, "node_modules/electron/dist/Electron.app"), bundle])
  mkdirSync(app)
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, version, main, type }, null, 2) + "\n")
  for (const file of [main, "preload.cjs", "glance.cjs", "daemon-manager.cjs", "daemon-log.cjs", "local-host.cjs", "asset-protocol.cjs", "overlay-position.cjs", "assets"]) {
    cpSync(join(desktop, file), join(app, file), { recursive: true })
  }
  cpSync(join(desktop, "native", "build", "glance-helper"), join(resources, "glance-helper"))
  build(name, "build", join(app, "dist"))
  // Electron serves the originals from app/assets through sofia-asset.
  rmSync(join(app, "dist", "assets", "avatar"), { recursive: true, force: true })
  stageDaemon()
  makeIcon()

  const plist = join(bundle, "Contents", "Info.plist")
  for (const [key, value] of Object.entries({
    CFBundleName: "Sofia",
    CFBundleDisplayName: "Sofia",
    CFBundleIdentifier: "com.sofia.desktop",
    CFBundleIconFile: "Sofia.icns",
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
  })) {
    run("plutil", ["-replace", key, "-string", value, plist])
  }
  run("codesign", ["--force", "--deep", "--sign", "-", bundle])

  const home = join(stage, "smoke-home")
  mkdirSync(home)
  writeFileSync(join(home, "config.json"), JSON.stringify({
    model: { provider: "openai", id: "gpt-4o" },
    extensions: [{ use: "@sofia/ext-desktop" }],
  }))
  run(join(bundle, "Contents/MacOS/Electron"), [join(daemon, "entry.cjs"), "check"], {
    cwd: resources,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", SOFIA_HOME: home },
  })
  run("codesign", ["--verify", "--deep", "--strict", bundle])

  const output = join(release, "Sofia.app")
  rmSync(output, { recursive: true, force: true })
  renameSync(bundle, output)
  console.log(output)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
