import { afterAll, expect, it, vi } from "vitest"
import { readStageSide, readStageWidth } from "../src/preferences"

vi.hoisted(() => {
  vi.stubGlobal("location", { search: "" })
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
})
afterAll(() => vi.unstubAllGlobals())

function storedPreference(key: string, value: string | null) {
  vi.stubGlobal("localStorage", { getItem: (name: string) => name === `sofia.desktop.${key}` ? value : null })
}

it.each([
  [null, 300], ["", 300], ["broken", 300], ["100", 220], ["412.5", 412.5], ["600", 520],
])("loads stored stage width %j as %d", (saved, expected) => {
  storedPreference("stageWidth", saved)
  expect(readStageWidth()).toBe(expected)
})

it.each([
  [null, "left"], ["left", "left"], ["right", "right"], ["other", "left"],
])("loads stored stage side %j as %s", (saved, expected) => {
  storedPreference("stageSide", saved)
  expect(readStageSide()).toBe(expected)
})
