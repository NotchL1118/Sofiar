import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { restoreDraft, updateDraft } from "./Persona"

const file = { file: "persona.md", content: "原文", exists: true }
let storage: Map<string, string>
beforeEach(() => {
  storage = new Map()
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})
afterEach(() => vi.unstubAllGlobals())

it("按文件恢复草稿，重置只清除当前文件的暂存", () => {
  const other = { ...file, file: "personas/other.md" }
  updateDraft(file, "第一份草稿")
  expect(restoreDraft(other).draft).toBe(other.content)
  updateDraft(other, "另一份草稿")
  expect(restoreDraft(file)).toMatchObject({ file, draft: "第一份草稿", conflict: undefined })
  updateDraft(file, file.content)
  expect(restoreDraft(file)).toEqual({ file, draft: file.content })
  expect(restoreDraft(other).draft).toBe("另一份草稿")
  expect(storage.size).toBe(1)
})

it("保留草稿后以最新磁盘内容作为基准，再次进入无需重复确认", () => {
  updateDraft(file, "草稿")
  const latest = { ...file, content: "磁盘更新" }
  expect(restoreDraft(latest)).toEqual({ file, draft: "草稿", conflict: latest })
  updateDraft(latest, "草稿")
  expect(restoreDraft(latest)).toMatchObject({ file: latest, draft: "草稿", conflict: undefined })

  const saved = { ...latest, content: "草稿" }
  expect(restoreDraft(saved)).toEqual({ file: saved, draft: saved.content })
  expect(storage.size).toBe(0)
})

it("文件在切页期间被删除时也能识别冲突，编辑至与磁盘一致即清除草稿", () => {
  const empty = { ...file, content: "" }
  const missing = { ...empty, exists: false }
  updateDraft(empty, "草稿")
  expect(restoreDraft(missing).conflict).toEqual(missing)
  expect(updateDraft(empty, "", missing)).toEqual({ file: missing, draft: "" })
  expect(storage.size).toBe(0)
})

it("存储不可用时仍可以加载文件和编辑", () => {
  vi.stubGlobal("sessionStorage", undefined)
  expect(restoreDraft(file).draft).toBe(file.content)
  expect(updateDraft(file, "临时草稿").draft).toBe("临时草稿")
})
