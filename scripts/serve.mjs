import { createServer } from 'node:http'
import { createServer as secureServer } from 'node:https'
import { hostname, networkInterfaces, homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { resolve, extname, join } from 'node:path'
import { certificates } from './tls.mjs'
import { hub } from './hub.mjs'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
}
const root = resolve('out')
const testing = process.env.LIFE_MAP_TEST === '1'
const directory = testing
  ? process.env.LIFE_MAP_TEST_DIR
  : join(homedir(), 'Library', 'Application Support', 'Life Map')
const port = Number(process.env.PORT || 3000),
  tlsPort = Number(process.env.LIFE_MAP_HTTPS_PORT || 3443)
const host = testing
  ? '127.0.0.1'
  : hostname()
      .toLowerCase()
      .replace(/(\.local)?$/, '.local')
const url = 'https://' + host + ':' + tlsPort
const sockets = new Map()
function localAddresses() {
  if (testing) return ['127.0.0.1']
  return Object.entries(networkInterfaces()).flatMap(([name, group]) =>
    /^en\d+$/.test(name)
      ? group
          .filter(
            (n) =>
              n.family === 'IPv4' &&
              !n.internal &&
              /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address),
          )
          .map((n) => n.address)
      : [],
  )
}
function subnet(ip, remote) {
  if (testing) return remote === '127.0.0.1'
  const mask = Object.values(networkInterfaces())
    .flat()
    .find((n) => n.address === ip)?.netmask
  return (
    mask &&
    remote.split('.').length === 4 &&
    mask
      .split('.')
      .every(
        (m, i) => (Number(ip.split('.')[i]) & Number(m)) === (Number(remote.split('.')[i]) & Number(m)),
      )
  )
}
function serve(local) {
  return async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const origin = local ? 'http://127.0.0.1:' + port : url
    if (
      req.headers.host !== new URL(origin).host ||
      (!local && !subnet(req.socket.localAddress, req.socket.remoteAddress))
    ) {
      res.writeHead(403)
      res.end()
      return
    }
    if (req.url.startsWith('/api/')) {
      if (req.headers.origin !== origin) {
        res.writeHead(403)
        res.end()
        return
      }
      return handle(req, res, local)
    }
    try {
      const path = decodeURIComponent(new URL(req.url, origin).pathname)
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
      if (!file.startsWith(root + '/') || !['GET', 'HEAD'].includes(req.method)) throw Error()
      const body = await readFile(file)
      res.writeHead(200, {
        'Content-Type': types[extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end()
    }
  }
}
let tls, timer
function enable() {
  tls ??= certificates(directory, host)
  function refresh() {
    const addresses = localAddresses()
    for (const [ip, server] of sockets)
      if (!addresses.includes(ip)) {
        server.close()
        sockets.delete(ip)
      }
    for (const ip of addresses)
      if (!sockets.has(ip)) {
        const server = secureServer(
          { key: tls.key, cert: tls.cert, minVersion: 'TLSv1.2' },
          serve(false),
        )
        sockets.set(ip, server)
        server.on('error', () => {
          sockets.delete(ip)
          console.error('Life Map HTTPS を開始できません。ポート・ネットワークを確認してください。')
        })
        server.listen(tlsPort, ip)
      }
  }
  refresh()
  timer ??= setInterval(refresh, 10000)
  return { url, root: tls.root }
}
function disable() {
  clearInterval(timer)
  timer = undefined
  for (const socket of sockets.values()) {
    socket.close()
    socket.closeAllConnections()
  }
  sockets.clear()
}
const handle = hub(directory, enable, disable)
createServer(serve(true)).listen(port, '127.0.0.1', () =>
  console.log('Life Map http://127.0.0.1:' + port),
)
