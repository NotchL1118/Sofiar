import { Server } from "node:http"
import type { Kernel } from "@sofia/core"
import { vi } from "vitest"

/** 使用 port: 0，只连接本次内核启动的临时服务。 */
export async function startDesktop(kernel: Kernel) {
  const listen = vi.spyOn(Server.prototype, "listen")
  try {
    await kernel.start()
    const server = listen.mock.contexts[0] as Server | undefined
    const address = server?.address()
    if (!server || !address || typeof address === "string") throw new Error("临时桌面服务启动失败")
    return { server, port: address.port }
  } finally {
    listen.mockRestore()
  }
}
