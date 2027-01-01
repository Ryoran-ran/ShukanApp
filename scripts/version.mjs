import { readFileSync, writeFileSync } from 'node:fs'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const pkg = read('package.json')
const lock = read('package-lock.json')
const releases = read('src/releases.json')

function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw Error('バージョンは 1.2.3 の形式で指定してください。')
  const numbers = version.split('.').map(Number)
  if (!numbers.every(Number.isSafeInteger)) throw Error('バージョン番号が大きすぎます。')
  return numbers
}

function check() {
  if (
    !Array.isArray(releases) ||
    !releases.length ||
    [lock.version, lock.packages[''].version, releases[0].version].some((v) => v !== pkg.version)
  )
    throw Error('package.json、package-lock.json、更新履歴の最新バージョンが一致しません。')
  let previous
  for (const { version, changes } of releases) {
    const n = parts(version)
    if (previous) {
      const i = n.findIndex((x, i) => x !== previous[i])
      if (i === -1 || n[i] > previous[i]) throw Error('更新履歴は新しい順に並べ、重複を除いてください。')
    }
    if (
      !Array.isArray(changes) ||
      !changes.length ||
      changes.some((x) => typeof x !== 'string' || !x.trim())
    )
      throw Error('更新内容を入力してください。')
    previous = n
  }
}

check()
const [command, level, ...notes] = process.argv.slice(2)
if (command === 'bump') {
  const index = ['major', 'minor', 'patch'].indexOf(level)
  if (index < 0 || !notes.length)
    throw Error('npm run version:bump -- patch "変更内容" の形式で指定してください。')
  const numbers = parts(pkg.version)
  numbers[index]++
  numbers.fill(0, index + 1)
  const version = numbers.join('.')
  pkg.version = lock.version = lock.packages[''].version = version
  releases.unshift({ version, changes: notes.map((note) => note.trim()) })
  check()
  for (const [file, data] of [
    ['package.json', pkg],
    ['package-lock.json', lock],
    ['src/releases.json', releases],
  ])
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
} else if (command !== 'check') throw Error('check または bump を指定してください。')
console.log('v' + pkg.version)
