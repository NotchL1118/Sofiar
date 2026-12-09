import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { assert, expect, it, onTestFinished } from "vitest"
import { setup } from "../../core/test/harness.ts"
import { DEFAULT_PERSONA } from "../src/default-persona.ts"
import persona, { type PersonaConfig } from "../src/index.ts"

async function openPanel(config?: PersonaConfig, prepare?: (root: string, home: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "sofia-persona-panel-"))
  const home = join(root, "home")
  const { kernel } = setup({ home, extensions: [{ def: persona, config }] })
  onTestFinished(async () => {
    await kernel.stop()
    rmSync(root, { recursive: true, force: true })
  })
  prepare?.(root, home)
  await kernel.start()
  const panel = kernel.contributions("panel").find(({ ext }) => ext === "persona")?.value
  const get = panel?.routes?.["GET /file"]
  const put = panel?.routes?.["PUT /file"]
  assert(panel && get && put, "persona contributes GET /file and PUT /file")
  const req = { path: "/file", query: new URLSearchParams() }
  return {
    home, root, page: panel.page,
    get: async () => get({ ...req, method: "GET", body: undefined }),
    put: async (body: unknown) => put({ ...req, method: "PUT", body }),
  }
}

it("人设 Panel 声明页面，默认读写 persona.md，拒绝缺失或类型错误的内容", async () => {
  const panel = await openPanel()
  expect(panel.page).toEqual({
    entry: fileURLToPath(new URL("../dist/panel/index.js", import.meta.url)), title: "人设设定", icon: "file-pen-line",
  })
  const file = "persona.md"
  for (const body of [undefined, null, {}, { content: 3 }]) {
    await expect(panel.put(body)).rejects.toMatchObject({ status: 400, message: "expected string content" })
  }
  expect(await panel.get()).toEqual({ file, exists: true, content: DEFAULT_PERSONA })
  expect(await panel.put({ content: "默认人设\n" })).toEqual({ ok: true, file })
  expect(await panel.get()).toEqual({ file, exists: true, content: "默认人设\n" })
})

it("Panel 始终编辑启动时生效的文件，可创建父目录、更新和清空内容", async () => {
  const file = "personas/test.md"
  const config = { file }
  const panel = await openPanel(config)
  config.file = "pending.md"
  expect(await panel.get()).toEqual({ file, exists: true, content: DEFAULT_PERSONA })
  for (const content of ["第一版\n", "第二版\n", ""]) {
    expect(await panel.put({ content })).toEqual({ ok: true, file })
    expect(await panel.get()).toEqual({ file, exists: true, content })
    expect(readFileSync(join(panel.home, file), "utf8")).toBe(content)
  }
  expect(existsSync(join(panel.home, config.file))).toBe(false)
})

it.each(["../outside.md", "linked/missing/new.md", "alias.md"])("Panel 拒绝越界路径 %s 的读写", async file => {
  const panel = await openPanel({ file }, (root, home) => {
    writeFileSync(join(root, "outside.md"), "unchanged")
    symlinkSync(root, join(home, "linked"))
    symlinkSync(join(root, "outside.md"), join(home, "alias.md"))
  })
  const error = { status: 400, message: "persona file must be inside SOFIA_HOME" }
  await expect(panel.get()).rejects.toMatchObject(error)
  await expect(panel.put({ content: "test" })).rejects.toMatchObject(error)
  expect(readFileSync(join(panel.root, "outside.md"), "utf8")).toBe("unchanged")
  expect(existsSync(join(panel.root, "missing"))).toBe(false)
})

it.each(["secrets.json", "secrets.json.tmp"])("Panel 拒绝 %s 本身及其符号链接和硬链接", async name => {
  const panel = await openPanel({ file: name })
  const error = { status: 400, message: "persona file cannot be a secrets file" }
  expect(existsSync(join(panel.home, name))).toBe(false)
  await expect(panel.get()).rejects.toMatchObject(error)
  await expect(panel.put({ content: "test" })).rejects.toMatchObject(error)

  const alternateCase = await openPanel({ file: name.toUpperCase() })
  await expect(alternateCase.get()).rejects.toMatchObject(error)
  await expect(alternateCase.put({ content: "test" })).rejects.toMatchObject(error)

  const nested = await openPanel({ file: name + "/new.md" })
  await expect(nested.put({ content: "test" })).rejects.toMatchObject(error)
  expect(existsSync(join(nested.home, name))).toBe(false)

  const alias = await openPanel({ file: "alias.md" })
  const path = join(alias.home, name)
  const link = join(alias.home, "alias.md")
  rmSync(link)
  writeFileSync(path, "unchanged")
  for (const linkFile of [symlinkSync, linkSync]) {
    linkFile(path, link)
    await expect(alias.get()).rejects.toMatchObject(error)
    await expect(alias.put({ content: "test" })).rejects.toMatchObject(error)
    expect(readFileSync(path, "utf8")).toBe("unchanged")
    rmSync(link)
  }
})

it("原子保存会替换残留的临时符号链接", async () => {
  const panel = await openPanel()
  const existing = join(panel.root, "outside.md")
  writeFileSync(existing, "unchanged")
  const tmp = join(panel.home, "persona.md.tmp")
  symlinkSync(existing, tmp)
  expect(await panel.put({ content: "saved" })).toEqual({ ok: true, file: "persona.md" })
  expect(readFileSync(existing, "utf8")).toBe("unchanged")
  expect(existsSync(tmp)).toBe(false)
  expect(await panel.get()).toMatchObject({ content: "saved" })
})
