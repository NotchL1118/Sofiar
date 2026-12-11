import modelUrl from "../../assets/avatar/model.vrm?url"

export type MotionLibrary = {
  model: () => Promise<ArrayBuffer>
  motions: { name: string, read: () => Promise<ArrayBuffer> }[]
}

const motionUrls = import.meta.glob<string>("../../assets/avatar/motions/*.[vV][rR][mM][aA]", {
  eager: true, import: "default", query: "?url",
})

async function readUrl(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error("无法读取内置资源。")
  return response.arrayBuffer()
}

function motionName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1, -".vrma".length)
}

export const bundledLibrary: MotionLibrary = {
  model: () => readUrl(modelUrl),
  motions: Object.entries(motionUrls).map(([path, url]) => ({
    name: motionName(path), read: () => readUrl(url),
  })),
}

export function libraryFromFiles(files: File[]): MotionLibrary {
  // A directory picker includes the selected directory's name as the first path component.
  const entries = files.map(file => {
    const relative = file.webkitRelativePath
    return { file, path: relative ? relative.slice(relative.indexOf("/") + 1) : file.name }
  })
  const model = entries.find(({ path }) => path.toLowerCase() === "model.vrm")?.file
  const layout = entries.some(({ path }) => /^motions\/[^/]+\.vrma$/i.test(path))
    ? /^motions\/[^/]+\.vrma$/i
    : /^[^/]+\.vrma$/i
  const motions = entries.filter(({ path }) => layout.test(path)).map(({ file }) => ({
    name: motionName(file.name), read: () => file.arrayBuffer(),
  }))
  if (!motions.length) throw new Error("目录中没有动作。请选择含 .vrma 文件的目录，或包含 motions 子目录的资源目录。")
  return { model: model ? () => model.arrayBuffer() : bundledLibrary.model, motions }
}
