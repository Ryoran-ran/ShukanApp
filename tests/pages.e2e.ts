import { version } from '../package.json'
import { test, expect } from '@playwright/test'
import { planFile } from './plan-fixture'
test('Pages版で取込・更新・オフライン再起動後も記録を保持する', async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const bad: string[] = []
  page.on('pageerror', (e) => bad.push(e.message))
  context.on('request', (r) => {
    if (!r.url().startsWith(baseURL!) && r.url().startsWith('http')) bad.push(r.url())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) bad.push(r.url())
  })
  await page.goto('./#settings')
  await expect(page.getByRole('heading', { name: 'アプリの更新' })).toBeVisible()
  await expect(page.getByText('端末同期を開く')).toHaveCount(0)
  expect(await page.locator('link[rel=manifest]').getAttribute('href')).toBe(
    '/ShukanApp/manifest.webmanifest',
  )
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.getByRole('button', { name: '人生計画をインポート' }).click()
  await page.locator('dialog input[type=file]').setInputFiles(planFile())
  await page.getByRole('button', { name: '選択した内容を取り込む' }).click()
  await page.getByRole('button', { name: '完了', exact: true }).click()
  await expect(page.getByRole('heading', { name: /取込候補/ })).toBeVisible()
  await request.post('/next')
  await page.getByRole('button', { name: '更新を確認' }).click()
  const updated = page.waitForEvent('load')
  await page.getByRole('button', { name: '更新して再読み込み' }).click()
  await updated
  await expect(page.getByRole('heading', { name: /取込候補/ })).toBeVisible()
  expect(await page.evaluate(() => caches.keys())).toEqual(['life-map-pages-ShukanApp-next'])
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('v' + version, { exact: true }).first()).toBeVisible()
  await page.getByText('更新履歴', { exact: true }).click()
  await expect(page.getByText('使用中', { exact: true })).toBeVisible()
  await expect(page.getByText('v1.0.0', { exact: true })).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: '下書きを確認' }).click()
  await expect(page.getByRole('heading', { name: '窓辺を彩る' })).toBeVisible()
  expect(bad).toEqual([])
})
