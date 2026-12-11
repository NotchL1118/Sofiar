import { readdir } from "node:fs/promises"
import { expect, it } from "vitest"
import { bundledLibrary, libraryFromFiles } from "../src/motion-preview/library"

it("includes every shipped motion in the offline preview", async () => {
  const assets = await readdir(new URL("../assets/avatar/motions/", import.meta.url))
  const names = assets.filter(name => /\.vrma$/i.test(name)).map(name => name.slice(0, -5)).sort()
  expect(bundledLibrary.motions.map(motion => motion.name).sort()).toEqual(names)
})

function picked(path: string, byte: number) {
  const file = new File([Uint8Array.of(byte)], path.split("/").at(-1)!)
  return Object.assign(file, { webkitRelativePath: path })
}

it("opens unregistered motions with the model from the selected asset folder", async () => {
  const library = libraryFromFiles([
    picked("礼服/model.vrm", 1),
    picked("礼服/motions/新动作.VRMA", 2),
    picked("礼服/预览/历史备份.vrma", 3),
  ])
  expect(library.motions.map(motion => motion.name)).toEqual(["新动作"])
  expect(new Uint8Array(await library.model())).toEqual(Uint8Array.of(1))
  expect(new Uint8Array(await library.motions[0]!.read())).toEqual(Uint8Array.of(2))
})

it("uses the bundled model when only the motions folder is selected", () => {
  const library = libraryFromFiles([picked("motions/新动作.vrma", 4)])
  expect(library.model).toBe(bundledLibrary.model)
  expect(library.motions.map(motion => motion.name)).toEqual(["新动作"])
  expect(() => libraryFromFiles([picked("motions/notes.txt", 5)])).toThrow("目录中没有动作")
})
