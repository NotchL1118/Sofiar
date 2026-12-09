const { realpath, stat } = require("node:fs/promises")
const path = require("node:path")

async function resolveAvatarAsset(home, url) {
  // Read the raw path before URL parsing can normalize away a traversal segment.
  const match = /^sofia-asset:\/\/avatars\/([^?#]+)/i.exec(url)
  if (!match) return null
  try {
    const relative = decodeURIComponent(match[1])
    if (/[\\:\0]/.test(relative) || relative.split("/").some(part => !part || part === "..")) return null
    const root = path.join(await realpath(home), "avatars")
    const file = await realpath(path.join(root, relative))
    if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) return null
    return file
  } catch {
    return null
  }
}

module.exports = { resolveAvatarAsset }
