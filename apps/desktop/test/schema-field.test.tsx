import { secretRefSchema } from "@sofia/core"
import * as panel from "@sofia/panel/react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"
import ExtensionsPage from "../src/config/ExtensionsPage"
import type { Config, Schema, SecretKey } from "../src/config/model"

function renderFields(schema: Schema, settings: Record<string, unknown> = {}, secretKeys: SecretKey[] = []) {
  const onChange = vi.fn<(next: Config) => void>()
  const html = renderToStaticMarkup(<ExtensionsPage config={{ extensions: [{ use: "example", config: settings }] }}
    info={[{ name: "example", use: "example", status: "loaded", configSchema: schema }]}
    catalog={{ officialExtensions: [], builtinProviders: [], supportedApis: [] }}
    secretKeys={secretKeys} secretActions={{ writeSecrets: vi.fn(), refreshSecrets: vi.fn(), onStored: vi.fn(), notify: vi.fn() }}
    running onChange={onChange} reportInvalid={() => {}} goProviders={() => {}} />)
  return { html, onChange }
}

afterEach(() => { vi.restoreAllMocks() })

it("shows the title and example for multiline strings and preserves the saved text", () => {
  const { html } = renderFields({ required: ["prompt"], properties: {
    prompt: { type: "string", title: "唤醒提示词", xSofia: "textarea", examples: ["第一行\n第二行"] },
    notes: { type: "string", title: " ", xSofia: "textarea", examples: [4, "不要用第二个示例"] },
  } }, { prompt: "早安\n{time}" })
  expect(html).toContain("<span>唤醒提示词 *</span>")
  expect(html).toMatch(/<textarea[^>]*placeholder="第一行\n第二行"[^>]*>早安\n\{time\}<\/textarea>/)
  expect(html).toMatch(/<span>notes<\/span><textarea[^>]*><\/textarea>/)
  expect(html.match(/placeholder=/g)).toHaveLength(1)
})

it("selects titled constants, preserves their JSON types and removes the field on reset", () => {
  const select = vi.spyOn(panel, "Select")
  const { html, onChange } = renderFields({ properties: {
    target: { title: "发送目标", default: "", oneOf: [
      { const: "", title: "空字符串" }, { const: false }, { const: { first: 1, last: 2 }, title: "组合" },
    ] },
  } }, { target: { last: 2, first: 1 }, sibling: true })
  expect(html).toContain('aria-label="发送目标"')
  const { value, options, onChange: choose } = select.mock.lastCall![0]
  expect(options.map(option => option.label)).toEqual(["跟随默认（空字符串）", "空字符串", "false", "组合"])
  expect(options.find(option => option.value === value)?.label).toBe("组合")
  for (const [label, expected] of [
    ["空字符串", { sibling: true, target: "" }],
    ["false", { sibling: true, target: false }],
    ["跟随默认（空字符串）", { sibling: true }],
  ] as const) {
    choose(options.find(option => option.label === label)!.value)
    expect(onChange.mock.lastCall![0].extensions![0]!.config).toEqual(expected)
  }
})

it("keeps the string input when a oneOf alternative has no const", () => {
  const { html } = renderFields({ properties: {
    mode: { type: "string", oneOf: [{ const: "manual" }, { title: "可自定义" }] },
  } }, { mode: "custom" })
  expect(html).toMatch(/<span>mode<\/span><input[^>]*value="custom"/)
})

it("keeps enum choices available with their original values", () => {
  const select = vi.spyOn(panel, "Select")
  const { onChange } = renderFields({ properties: { level: { enum: [0, "auto"] } } })
  const { options, value, onChange: choose } = select.mock.lastCall![0]
  expect(options.find(option => option.value === value)?.label).toBe("跟随默认")
  choose(options.find(option => option.label === "0")!.value)
  expect(onChange.mock.lastCall![0].extensions![0]!.config).toEqual({ level: 0 })
})

it("shows inline secret controls for the configured name or schema default", () => {
  const schema = { properties: { token: secretRefSchema("DEFAULT_KEY") } }
  const keys = [
    { name: "DEFAULT_KEY", inFile: false, inEnv: true },
    { name: "CUSTOM_KEY", inFile: true, inEnv: false },
  ]
  const defaults = renderFields(schema, {}, keys).html
  expect(defaults).toContain("密钥名：DEFAULT_KEY")
  expect(defaults).toContain(">修改密钥名</button>")
  expect(defaults).not.toContain('placeholder="DEFAULT_KEY"')
  expect(defaults).toContain('aria-label="DEFAULT_KEY 新值"')
  expect(defaults).toContain("环境变量已设置")
  const custom = renderFields(schema, { token: "CUSTOM_KEY" }, keys).html
  expect(custom).toContain('placeholder="DEFAULT_KEY"')
  expect(custom).toContain('type="password" aria-label="CUSTOM_KEY 新值"')
  expect(custom).toContain("secrets.json 已设置")
  expect(custom).toContain(">移除</button>")
  expect(renderFields(schema).html).toContain(">未设置</span>")
})

it("shows default placeholders on string and numeric fields", () => {
  const { html } = renderFields({ properties: {
    apiBase: { type: "string", default: "https://api.deepseek.com" },
    defaultCount: { type: "integer", default: 5 },
  } })
  expect(html).toContain('placeholder="默认：https://api.deepseek.com"')
  expect(html).toContain('placeholder="默认：5"')
})
