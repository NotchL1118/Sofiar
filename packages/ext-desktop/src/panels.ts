import { realpathSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path"
import type { PanelDef, PanelInfo, RouteHandler } from "@sofia/panel"

function within(dir: string, path: string): boolean {
  const rel = relative(dir, path)
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)
}

export class Panels {
  private readonly pages = new Map<string, NonNullable<PanelDef["page"]>>()
  private readonly warned = new Set<string>()
  private readonly home: string
  private readonly warn: (message: string) => void
  readonly routes = new Map<string, RouteHandler>()

  constructor(contributions: { ext: string; value: PanelDef }[], home: string, warn: (message: string) => void) {
    this.home = realpathSync(home)
    this.warn = warn
    for (const { ext, value } of contributions) {
      try {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          warn(`invalid panel contribution from ${ext}`)
          continue
        }
        if (value.routes !== undefined) {
          if (!value.routes || typeof value.routes !== "object" || Array.isArray(value.routes)) {
            warn(`invalid panel routes from ${ext}`)
          } else {
            for (const [key, handler] of Object.entries(value.routes)) {
              const match = /^(GET|POST|PUT|DELETE) (\/[^\s?#\\]*)$/.exec(key)
              if (!match || typeof handler !== "function") {
                warn(`invalid panel route from ${ext}: ${key}`)
                continue
              }
              this.routes.set(`${match[1]} /api/ext/${ext}${match[2]}`, handler)
            }
          }
        }
        if (value.page === undefined) continue
        const page = value.page
        if (!page || typeof page.entry !== "string" || !isAbsolute(page.entry) ||
          typeof page.title !== "string" || !page.title.trim() || (page.icon !== undefined && typeof page.icon !== "string")) {
          warn(`invalid panel page from ${ext}`)
          continue
        }
        this.pages.set(ext, { title: page.title, icon: page.icon, entry: page.entry })
        this.assets(ext)
      } catch (error) {
        warn(`cannot load panel from ${ext}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  list(): PanelInfo[] {
    return [...this.pages.keys()].flatMap(name => {
      const assets = this.assets(name)
      return assets ? [assets.info] : []
    })
  }

  root(name: string): string | undefined {
    return this.assets(name)?.root
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.warn(message)
  }

  // build:panel --watch 会替换入口、添加或移除样式；只缓存 setup 交来的声明。
  private assets(name: string): { info: PanelInfo; root: string } | undefined {
    const page = this.pages.get(name)
    if (!page) return
    try {
      const stat = statSync(page.entry, { throwIfNoEntry: false })
      if (!stat?.isFile()) {
        this.warnOnce(`missing panel entry for ${name}: ${page.entry}`)
        return
      }
      const root = realpathSync(dirname(page.entry))
      if (within(root, this.home) || !within(root, realpathSync(page.entry))) {
        this.warnOnce(`unsafe panel directory or entry for ${name}`)
        return
      }
      const url = (file: string) => `/panels/${name}/${encodeURIComponent(file)}?v=${stat.mtimeMs}`
      const info: PanelInfo = { name, title: page.title, icon: page.icon, entry: url(basename(page.entry)) }
      const css = join(root, "index.css")
      if (statSync(css, { throwIfNoEntry: false })?.isFile()) {
        if (within(root, realpathSync(css))) info.css = url("index.css")
        else this.warnOnce(`unsafe panel stylesheet for ${name}`)
      }
      return { info, root }
    } catch (error) {
      this.warnOnce(`cannot load panel from ${name}: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
  }
}
