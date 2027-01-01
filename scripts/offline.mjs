import { readdir, writeFile } from 'node:fs/promises'
const pages = process.env.LIFE_MAP_PAGES === '1'
const output = pages ? 'pages-out' : 'out'
const base = pages ? '/ShukanApp/' : '/'
const prefix = pages ? 'life-map-pages-ShukanApp-' : 'life-map-'
const assets = [
  base,
  ...(await readdir(output, { recursive: true }))
    .filter((f) => /\.(html|js|css|woff2|webmanifest|png|svg)$/.test(f) && f !== 'sw.js')
    .map((f) => base + f.replaceAll('\\', '/')),
]
await writeFile(
  output + '/sw.js',
  `
const prefix=${JSON.stringify(prefix)}
const cacheName=prefix+'${Date.now()}'
const assets=${JSON.stringify(assets)}
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(cacheName)
  await cache.addAll(assets.map(path=>new Request(path,{cache:'reload'})))
})()))
self.addEventListener('message',e=>{
  if(e.data==='APPLY_UPDATE')e.waitUntil(self.skipWaiting())
})
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==cacheName)await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url)
  if(u.origin!==location.origin||e.request.method!=='GET'||!assets.includes(u.pathname))return
  e.respondWith(caches.open(cacheName).then(async c=>(await c.match(u.pathname))||fetch(e.request)))
})`,
)
if (!pages) {
  const { build } = await import('esbuild')
  await build({
    entryPoints: ['src/sync/replica.ts'],
    platform: 'node',
    format: 'esm',
    bundle: true,
    outfile: '.server/replica.mjs',
  })
}
