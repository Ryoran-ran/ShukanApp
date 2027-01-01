// Loopback-only fixture for the production Pages export and a second SW version.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
const root = resolve('pages-out')
const base = '/ShukanApp/'
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}
let next = false
createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (req.method === 'POST' && path === '/next') {
      next = true
      res.end('ok')
      return
    }
    if (!path.startsWith(base) || !['GET', 'HEAD'].includes(req.method)) throw Error()
    const file = resolve(root, decodeURIComponent(path.slice(base.length)) || 'index.html')
    if (!file.startsWith(root + '/')) throw Error()
    let data = await readFile(file)
    if (next && path === base + 'sw.js')
      data = data.toString().replace(/const cacheName=.*/, "const cacheName=prefix+'next'")
    res.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(3188, '127.0.0.1')
