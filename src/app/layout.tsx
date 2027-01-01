import { appPath } from './edition'
import './global.css'
import type { Metadata } from 'next'
export const metadata: Metadata = {
  title: 'Life Map | 週間目標管理',
  description: '理想から日々の行動を考え、週ごとに振り返る。',
  manifest: appPath + '/manifest.webmanifest',
  icons: { icon: appPath + '/logo.svg', apple: appPath + '/icon-192.png' },
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  )
}
