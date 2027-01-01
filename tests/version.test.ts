import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, expect, it } from 'vitest'

const script = resolve('scripts/version.mjs')
let cwd: string
const write = (path: string, data: unknown) => writeFileSync(join(cwd, path), JSON.stringify(data))
const read = (path: string) => JSON.parse(readFileSync(join(cwd, path), 'utf8'))
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'life-map-version-'))
  mkdirSync(join(cwd, 'src'))
  const version = '1.9.9'
  write('package.json', { version })
  write('package-lock.json', { version, packages: { '': { version } } })
  write('src/releases.json', [{ version, changes: ['初版'] }])
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

it.each([
  ['patch', '1.9.10'],
  ['minor', '1.10.0'],
  ['major', '2.0.0'],
])('%s で版番号と更新履歴を一緒に更新する', (kind, version) => {
  const result = run('bump', kind, '変更1', '変更2')
  expect(result.status).toBe(0)
  expect(read('package.json').version).toBe(version)
  expect(read('package-lock.json')).toEqual({ version, packages: { '': { version } } })
  expect(read('src/releases.json')).toEqual([
    { version, changes: ['変更1', '変更2'] },
    { version: '1.9.9', changes: ['初版'] },
  ])
  expect(run('check').status).toBe(0)
})
it('不正な指定では書き換えず、履歴の重複や版の不一致も検出する', () => {
  expect(run('bump', 'other', '説明').status).toBe(1)
  expect(run('bump', 'minor', '  ').status).toBe(1)
  expect(read('package.json').version).toBe('1.9.9')
  const history = read('src/releases.json')
  write('src/releases.json', [...history, ...history])
  expect(run('check').stderr).toContain('重複')
  write('src/releases.json', history)
  write('package.json', { version: '1.9.10' })
  expect(run('check').stderr).toContain('一致しません')
})
