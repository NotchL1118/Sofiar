const { existsSync } = require("node:fs")
const { createRequire } = require("node:module")
const path = require("node:path")

function loadModules(resourcesPath) {
  const entry = resourcesPath && path.join(resourcesPath, "daemon", "entry.cjs")
  const packaged = entry && existsSync(entry)
  const anchor = packaged ? entry : path.resolve(__dirname, "../../packages/daemon/package.json")
  if (packaged) process.env.JITI_FS_CACHE = "false" // Also applies to loadExtensions inside the signed app.
  const jiti = createRequire(anchor)("jiti").createJiti(anchor)
  // The catalog uses Node's require() to read the installed TypeScript extension definitions.
  require.extensions[".ts"] = (mod, filename) => { mod.exports = jiti(filename) }
  return Promise.all([jiti.import("@sofia/daemon"), jiti.import("@sofia/ext-desktop")])
}

function createLocalHost({ home, resourcesPath }) {
  let modules
  const load = () => modules ??= loadModules(resourcesPath)
  const readConfig = async () => {
    const [daemon] = await load()
    return daemon.ensureConfig(home)
  }
  async function configOrEmpty() {
    try {
      return await readConfig()
    } catch (error) {
      if (error.message !== `${path.join(home, "config.json")}: invalid JSON`) throw error
      return {}
    }
  }

  return {
    ensureConfig: readConfig,
    readConfig,
    async writeConfig(config) {
      const [daemon] = await load()
      daemon.writeConfig(home, config)
      return { ok: true }
    },
    async getCatalog() {
      const [, desktop] = await load()
      return desktop.getCatalog()
    },
    async getExtensions() {
      const [daemon] = await load()
      const { loaded, skipped } = await daemon.loadExtensions(await configOrEmpty(), home)
      return [...loaded.map(({ def, use, config }) => ({
        name: def.name, use, status: "loaded",
        ...(config !== undefined ? { config } : {}),
        ...(def.configSchema ? { configSchema: def.configSchema } : {}),
      })), ...skipped]
    },
    async readSecrets() {
      const [, desktop] = await load()
      return desktop.listSecrets(home, await configOrEmpty())
    },
    async writeSecrets(body) {
      const [, desktop] = await load()
      return desktop.updateSecrets(home, body)
    },
  }
}

module.exports = { createLocalHost }
