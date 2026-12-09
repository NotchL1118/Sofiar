const fs = require("node:fs")
const path = require("node:path")

function followDaemonLog(home) {
  const file = path.join(home, "daemon.log")
  const listeners = new Set()
  let history = []
  let fd = null
  let inode
  let offset = 0
  let pending = Buffer.alloc(0)

  function append(lines) {
    history = history.concat(lines).slice(-300)
    for (const listener of listeners) listener(lines)
  }

  function drain() {
    const { size } = fs.fstatSync(fd)
    if (size < offset) {
      offset = 0
      pending = Buffer.alloc(0)
    }
    if (size === offset) return
    const bytes = Buffer.allocUnsafe(size - offset)
    const count = fs.readSync(fd, bytes, 0, bytes.length, offset)
    offset += count
    const data = Buffer.concat([pending, bytes.subarray(0, count)])
    const end = data.lastIndexOf(10) + 1
    pending = data.subarray(end)
    if (end) append(data.toString("utf8", 0, end).split(/\r?\n/).slice(0, -1))
  }

  function refresh() {
    let next
    try {
      next = fs.openSync(file, "r")
    } catch (err) {
      if (err.code !== "ENOENT") throw err
      if (fd !== null) drain()
      return
    }
    const { ino } = fs.fstatSync(next)
    if (ino === inode) {
      fs.closeSync(next)
    } else {
      // A rename and several appends can share one watch notification.
      if (fd !== null) { drain(); fs.closeSync(fd) }
      fd = next
      inode = ino
      offset = 0
      pending = Buffer.alloc(0)
    }
    drain()
  }

  fs.mkdirSync(home, { recursive: true })
  try {
    append(fs.readFileSync(file + ".1", "utf8").split(/\r?\n/).slice(0, -1))
  } catch (err) {
    if (err.code !== "ENOENT") throw err
  }
  const watcher = fs.watch(home, (_event, name) => {
    if (!name || name === "daemon.log") refresh()
  })
  watcher.once("error", err => append([`无法监听 daemon.log（${err.code}）`]))
  refresh()
  return {
    append,
    subscribe(listener) {
      listeners.add(listener)
      listener(history)
      return () => listeners.delete(listener)
    },
    close() {
      watcher.close()
      if (fd !== null) fs.closeSync(fd)
    },
  }
}

module.exports = { followDaemonLog }
