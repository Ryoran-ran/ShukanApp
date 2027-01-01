import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const pages = process.env.LIFE_MAP_PAGES === '1'
const basePath = pages ? '/ShukanApp' : ''
export default {
  output: 'export',
  ...(pages ? { distDir: 'pages-out' } : {}),
  basePath,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_APP_PATH: basePath,
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_APP_BUILD: process.env.GITHUB_SHA?.slice(0, 8) || '',
  },
}
