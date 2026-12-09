/**
 * ext-persona：把人设文件作为 `persona` Section（docs/architecture.md §10.1）。
 * 每次调用都读文件；内容不变则内核不产生补丁。
 */
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineExtension } from "@sofia/core"
import type { PanelDef } from "@sofia/panel"
import { readPersona, seedPersona, writePersona } from "./persona-file.ts"

export interface PersonaConfig {
  /** 人设文件，相对数据目录；默认 persona.md */
  file?: string
}

export default defineExtension<PersonaConfig>({
  name: "persona",
  configSchema: {
    type: "object",
    properties: { file: { type: "string", description: "人设文件（相对数据目录），默认 persona.md" } },
  },
  setup(sofia) {
    const file = sofia.config?.file ?? "persona.md"
    sofia.contribute("panel", {
      routes: {
        "GET /file": () => readPersona(sofia.home, file),
        "PUT /file": ({ body }) => writePersona(sofia.home, file, body),
      },
      page: {
        entry: fileURLToPath(new URL("../dist/panel/index.js", import.meta.url)),
        title: "人设设定",
        icon: "file-pen-line",
      },
    } satisfies PanelDef)

    try {
      seedPersona(sofia.home, file)
    } catch (error) {
      if (!(error instanceof Error && "status" in error && error.status === 400)) throw error
      sofia.log.warn(error.message)
      return
    }

    let warned = false
    sofia.registerSection("persona", () => {
      const text = readPersona(sofia.home, file).content.trim()
      if (text !== "") {
        warned = false
        return text
      }
      if (!warned) sofia.log.warn(`persona file is missing or empty: ${resolve(sofia.home, file)}`)
      warned = true
      return null
    })
  },
})
