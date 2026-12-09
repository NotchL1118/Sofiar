import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const { copyAvatar, listAvatars, resolveAvatarAsset } = createRequire(import.meta.url)("../asset-protocol.cjs")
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

  it("serves the bundled model and motions from their own confined root", async () => {
    const builtinDir = join(home, "built-in")
    mkdirSync(join(builtinDir, "motions"), { recursive: true })
    writeFileSync(join(builtinDir, "model.vrm"), "")
    writeFileSync(join(builtinDir, "motions", "think.vrma"), "")
    const roots = { home, builtinDir }
    expect(await resolveAvatarAsset(roots, "sofia-asset://builtin/motions/think.vrma")).toBe(realpathSync(join(builtinDir, "motions", "think.vrma")))
    expect(await resolveAvatarAsset(roots, base + "motions/think.vrma")).toBeNull()
    expect(await resolveAvatarAsset(roots, "sofia-asset://builtin/%2e%2e/avatars/model/my%20avatar.vrm")).toBeNull()
    symlinkSync(root, join(builtinDir, "outside"), "junction")
    expect(await resolveAvatarAsset(roots, "sofia-asset://builtin/outside/model/my%20avatar.vrm")).toBeNull()
    const linkedRoot = join(home, "linked-builtin")
    symlinkSync(builtinDir, linkedRoot, "junction")
    expect(await resolveAvatarAsset({ home, builtinDir: linkedRoot }, "sofia-asset://builtin/model.vrm")).toBeNull()
  })

  it("discovers VRMs and directory models with encoded names and skips incomplete directories and escaping symlinks", async () => {
    writeFileSync(join(root, "白 #.vrm"), "")
    mkdirSync(join(root, "A 夏"))
    writeFileSync(join(root, "A 夏", "model.vrm"), "")
    writeFileSync(join(root, "other.png"), "")
    writeFileSync(join(home, "outside.vrm"), "")
    mkdirSync(join(root, "escaped"))
    symlinkSync(join(home, "outside.vrm"), join(root, "escaped", "model.vrm"))
    expect(await listAvatars(home)).toEqual([
      { id: "builtin", label: "孔雀蓝星绣礼装（内置）", modelUrl: "sofia-asset://builtin/model.vrm" },
      { id: "file:白 #.vrm", label: "白 #", modelUrl: base + encodeURIComponent("白 #.vrm") },
      { id: "dir:A 夏", label: "A 夏", modelUrl: base + encodeURIComponent("A 夏") + "/model.vrm" },
    ])
  })

  it("copies imports without overwriting and refuses an escaping avatars directory", async () => {
    const source = join(home, "new.vrm")
    writeFileSync(source, "new model")
    expect(await copyAvatar(home, source)).toBe("file:new.vrm")
    expect(await copyAvatar(home, source)).toBe("file:new (2).vrm")
    expect(await copyAvatar(home, join(root, "new.vrm"))).toBe("file:new.vrm")
    const outside = join(home, "other")
    mkdirSync(outside)
    rmSync(root, { recursive: true })
    symlinkSync(outside, root, "junction")
    await expect(copyAvatar(home, source)).rejects.toThrow("形象目录不可用")
  })
})
