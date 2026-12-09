import { EventEmitter } from "node:events"
import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const require = createRequire(import.meta.url)
const { followDaemonLog } = require("../daemon-log.cjs")
let home: string
let file: string
let log: ReturnType<typeof followDaemonLog>
let notify: (event: string, file: string) => void
const watcher = Object.assign(new EventEmitter(), { close: vi.fn() })
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "sofia-log-"))
  file = join(home, "daemon.log")
  vi.spyOn(require("node:fs"), "watch").mockImplementation((_, listener) => {
    notify = listener as typeof notify
    return watcher
  })
})
afterEach(() => {
  log.close()
  expect(watcher.close).toHaveBeenCalledOnce()
  watcher.close.mockClear()
  watcher.removeAllListeners()
  vi.restoreAllMocks()
  rmSync(home, { recursive: true, force: true })
})

it("returns the latest 300 lines across both files before streaming new lines", () => {
  const lines = Array.from({ length: 310 }, (_, i) => `line ${i}`)
  writeFileSync(file + ".1", lines.slice(0, 300).join("\n") + "\n")
  writeFileSync(file, lines.slice(300).join("\n") + "\n")
  log = followDaemonLog(home)
  const listener = vi.fn()
  const unsubscribe = log.subscribe(listener)
  expect(listener).toHaveBeenCalledExactlyOnceWith(lines.slice(-300))
  appendFileSync(file, "new\n")
  notify("change", "daemon.log")
  expect(listener).toHaveBeenLastCalledWith(["new"])
  unsubscribe()
  log.append(["startup error"])
  expect(listener).toHaveBeenCalledTimes(2)
  const reopened = vi.fn()
  log.subscribe(reopened)
  expect(reopened).toHaveBeenCalledExactlyOnceWith([...lines, "new", "startup error"].slice(-300))
})

it("reads a lone backup once, then follows only the newly created daemon.log", () => {
  writeFileSync(file + ".1", "backup\nunfinished")
  log = followDaemonLog(home)
  const lines: string[] = []
  log.subscribe((batch: string[]) => lines.push(...batch))
  expect(lines).toEqual(["backup"])
  appendFileSync(file + ".1", " after startup\n")
  writeFileSync(file, "current\n")
  notify("rename", "daemon.log")
  expect(lines).toEqual(["backup", "current"])
  watcher.emit("error", Object.assign(new Error(), { code: "EMFILE" }))
  expect(lines.at(-1)).toBe("无法监听 daemon.log（EMFILE）")
})

it("follows split UTF-8 lines and coalesced directory events across rotation and recreation", () => {
  log = followDaemonLog(home)
  const lines: string[] = []
  log.subscribe((batch: string[]) => lines.push(...batch))
  const next = Buffer.from("正常\r\n")
  writeFileSync(file, Buffer.concat([Buffer.from("first\n"), next.subarray(0, 1)]))
  notify("rename", "daemon.log")
  expect(lines).toEqual(["first"])
  appendFileSync(file, next.subarray(1))
  appendFileSync(file, "unfinished")
  renameSync(file, file + ".1")
  writeFileSync(file, "rotated\n")
  notify("rename", "daemon.log")
  expect(lines).toEqual(["first", "正常", "rotated"])
  rmSync(file)
  writeFileSync(file, "new file\n")
  notify("rename", "daemon.log")
  expect(lines).toEqual(["first", "正常", "rotated", "new file"])
})
