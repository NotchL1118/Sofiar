import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const { resolveAvatarAsset } = createRequire(import.meta.url)("../asset-protocol.cjs")
const base = "sofia-asset://avatars/"

describe("avatar asset paths", () => {
  let home: string
  let root: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "sofia-assets-"))
    root = join(home, "avatars")
    mkdirSync(join(root, "model"), { recursive: true })
    writeFileSync(join(root, "model", "my avatar.vrm"), "")
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it("resolves nested files with URL-encoded names", async () => {
    expect(await resolveAvatarAsset(home, base + "model/my%20avatar.vrm?v=2"))
      .toBe(realpathSync(join(root, "model", "my avatar.vrm")))
  })

  it.each([
    base + "model/../model/my%20avatar.vrm",
    base + "model/%2e%2e%2fmodel/my%20avatar.vrm",
    base + "model",
    base + "missing.vrm",
    "sofia-asset://other/model/my%20avatar.vrm",
  ])("rejects %s", async url => {
    expect(await resolveAvatarAsset(home, url)).toBeNull()
  })

  it("rejects symlinks escaping the avatars directory, including a linked root", async () => {
    const outside = join(home, "avatars-other")
    mkdirSync(outside)
    writeFileSync(join(outside, "asset.vrm"), "")
    symlinkSync(outside, join(root, "link"), "junction")
    expect(await resolveAvatarAsset(home, base + "link/asset.vrm")).toBeNull()
    rmSync(root, { recursive: true })
    symlinkSync(outside, root, "junction")
    expect(await resolveAvatarAsset(home, base + "asset.vrm")).toBeNull()
  })
})
