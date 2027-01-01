const pages = process.env.LIFE_MAP_PAGES === '1'
const basePath = pages ? '/ShukanApp' : ''
export default {
  output: 'export',
  ...(pages ? { distDir: 'pages-out' } : {}),
  basePath,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_APP_PATH: basePath,
    NEXT_PUBLIC_APP_VERSION: pages ? process.env.GITHUB_SHA?.slice(0, 8) || 'preview' : 'local',
  },
}
