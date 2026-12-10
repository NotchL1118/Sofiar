import { createRequire } from "node:module"
import { expect, it } from "vitest"

const { shouldAutoGlance, isBlockedApp } = createRequire(import.meta.url)("../glance.cjs")
const active = { available: true, connected: true, dnd: false, idleState: "active" }

it("允许屏幕监控已就绪时定时看屏幕", () => {
  expect(shouldAutoGlance(active)).toBe(true)
})

it.each([
  { available: false },
  { connected: false },
  { dnd: true },
  { idleState: "locked" },
  { idleState: "idle" },
])("定时看屏幕跳过 %o", patch => {
  expect(shouldAutoGlance({ ...active, ...patch })).toBe(false)
})

it("按前台应用的 bundleId 匹配屏蔽列表", () => {
  const blockedApps = [{ bundleId: "com.example.private", app: "私密应用" }]
  expect(isBlockedApp(blockedApps, "com.example.private")).toBe(true)
  expect(isBlockedApp(blockedApps, "com.example.other")).toBe(false)
})
