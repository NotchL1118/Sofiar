import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { DEFAULT_PERSONA } from "./default-persona.ts"

const secretsFiles = ["secrets.json", "secrets.json.tmp"]

function badRequest(message: string) {
  return Object.assign(new Error(message), { status: 400 })
}

// 新文件也要检查已有父目录的真实位置；无法解析的符号链接不能当作缺失文件。
function resolveParent(dir: string) {
  let existing = dir
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing)
  if (!statSync(existing).isDirectory()) throw badRequest("persona file parent must be a directory")
  return resolve(realpathSync(existing), relative(existing, dir))
}

function personaPath(home: string, file: string) {
  const target = resolve(home, file)
  const outside = "persona file must be inside SOFIA_HOME"
  const secrets = "persona file cannot be a secrets file"
  if (!target.startsWith(resolve(home) + sep)) throw badRequest(outside)
  const realHome = realpathSync(home)
  try {
    const parent = resolveParent(dirname(target))
    if (parent !== realHome && !parent.startsWith(realHome + sep)) throw badRequest(outside)
    // 密钥文件缺失时也要保留其名字，避免把它当作新文件的父目录。
    const firstPart = relative(realHome, join(parent, basename(target))).split(sep)[0]!
    if (secretsFiles.includes(firstPart.toLowerCase())) throw badRequest(secrets)
    if (!lstatSync(target, { throwIfNoEntry: false })) return { target, exists: false }

    const realTarget = realpathSync(target)
    if (!realTarget.startsWith(realHome + sep)) throw badRequest(outside)
    if (secretsFiles.includes(relative(realHome, realTarget).toLowerCase())) throw badRequest(secrets)
    const stat = statSync(realTarget)
    for (const name of secretsFiles) {
      const secret = statSync(join(realHome, name), { throwIfNoEntry: false })
      if (secret?.dev === stat.dev && secret.ino === stat.ino) throw badRequest(secrets)
    }
    if (!stat.isFile()) throw badRequest("persona file must be a regular file")
    return { target, exists: true }
  } catch (error) {
    if (error instanceof Error && "code" in error) throw badRequest("persona file path cannot be resolved")
    throw error
  }
}

function writeAtomic(path: string, content: string) {
  const tmp = `${path}.tmp`
  // 清理上次中断留下的临时文件，独占创建可避免沿符号链接写入。
  rmSync(tmp, { force: true })
  const fd = openSync(tmp, "wx")
  try {
    try {
      writeFileSync(fd, content)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, path)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

export function seedPersona(home: string, file: string): void {
  const { target, exists } = personaPath(home, file)
  if (exists) return
  mkdirSync(dirname(target), { recursive: true })
  writeAtomic(target, DEFAULT_PERSONA)
}

export function readPersona(home: string, file: string) {
  const { target, exists } = personaPath(home, file)
  return { file, exists, content: exists ? readFileSync(target, "utf8") : "" }
}

export function writePersona(home: string, file: string, body: unknown) {
  if (!body || typeof body !== "object" || !("content" in body) || typeof body.content !== "string") {
    throw badRequest("expected string content")
  }
  const { target } = personaPath(home, file)
  mkdirSync(dirname(target), { recursive: true })
  writeAtomic(target, body.content)
  return { ok: true, file }
}
