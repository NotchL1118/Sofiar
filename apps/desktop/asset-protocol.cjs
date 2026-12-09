const { constants } = require("node:fs")
const { copyFile, mkdir, readdir, realpath, stat } = require("node:fs/promises")
const path = require("node:path")

const builtIn = { id: "builtin", label: "孔雀蓝星绣礼装（内置）", modelUrl: "sofia-asset://builtin/model.vrm" }
const defaultBuiltin = path.join(__dirname, "assets", "avatar")
// 形象名按中文排序，不随运行环境的语言变化。
const avatarOrder = new Intl.Collator("zh-CN")

async function confinedRoot(directory) {
  const root = path.join(await realpath(path.dirname(directory)), path.basename(directory))
  if (await realpath(root) !== root) throw new Error("形象目录不可用")
  return root
}

async function resolveAvatarAsset(roots, url) {
  if (typeof roots === "string") roots = { home: roots }
  // URL parsing normally removes dot segments before we can check confinement.
  const match = /^sofia-asset:\/\/(avatars|builtin)\/([^?#]+)/i.exec(url)
  if (!match) return null
  try {
    const relative = decodeURIComponent(match[2])
    if (/[\\:\0]/.test(relative) || relative.split("/").some(part => !part || part === "." || part === "..")) return null
    const directory = match[1].toLowerCase() === "builtin" ? roots.builtinDir ?? defaultBuiltin : path.join(roots.home, "avatars")
    const root = await confinedRoot(directory)
    const file = await realpath(path.join(root, relative))
    if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) return null
    return file
  } catch {
    return null
  }
}

async function listAvatars(home) {
  let entries
  try {
    entries = await readdir(await confinedRoot(path.join(home, "avatars")), { withFileTypes: true })
  } catch { return [builtIn] }
  const choices = await Promise.all(entries.map(async entry => {
    const { name } = entry
    let choice
    if (entry.isFile() && /\.vrm$/i.test(name)) {
      choice = { id: "file:" + name, label: name.slice(0, -4), modelUrl: "sofia-asset://avatars/" + encodeURIComponent(name) }
    } else if (entry.isDirectory()) {
      choice = { id: "dir:" + name, label: name, modelUrl: "sofia-asset://avatars/" + encodeURIComponent(name) + "/model.vrm" }
    }
    return choice && await resolveAvatarAsset(home, choice.modelUrl) ? choice : null
  }))
  return [builtIn, ...choices.filter(Boolean).sort((a, b) => avatarOrder.compare(a.label, b.label) || avatarOrder.compare(a.id, b.id))]
}

async function copyAvatar(home, file) {
  const { name, ext } = path.parse(file)
  if (!name || !/^\.vrm$/i.test(ext) || /[\\:\0]/.test(name) || !(await stat(file)).isFile()) {
    throw new Error("请选择 VRM 文件")
  }
  const directory = path.join(home, "avatars")
  await mkdir(directory, { recursive: true })
  const root = await confinedRoot(directory)
  const source = await realpath(file)
  if (path.dirname(source) === root && /\.vrm$/i.test(source)) return "file:" + path.basename(source)
  for (let index = 1; ; index++) {
    const target = (index === 1 ? name : name + " (" + index + ")") + ext
    try {
      await copyFile(source, path.join(root, target), constants.COPYFILE_EXCL)
      return "file:" + target
    } catch (error) {
      if (error.code !== "EEXIST") throw error
    }
  }
}

module.exports = { builtIn, resolveAvatarAsset, listAvatars, copyAvatar }
