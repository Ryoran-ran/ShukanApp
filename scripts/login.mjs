// Optional per-user macOS login item. Never installed by build/start.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
if (process.platform !== 'darwin') throw Error('macOSで実行してください。')
const label = 'local.lifemap.sync'
const folder = join(homedir(), 'Library', 'LaunchAgents')
const file = join(folder, label + '.plist')
const domain = 'gui/' + process.getuid()
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const project = escape(process.cwd())
const node = escape(process.execPath)
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>WorkingDirectory</key><string>${project}</string>
<key>ProgramArguments</key><array><string>${node}</string><string>scripts/serve.mjs</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>`
if (process.argv[2] === 'remove') {
  if (existsSync(file)) {
    if (!readFileSync(file, 'utf8').includes('<string>' + project + '</string>'))
      throw Error('異なるプロジェクトの設定のため変更しません。')
    try {
      execFileSync('/bin/launchctl', ['bootout', domain + '/' + label])
    } catch {
      console.log('このログイン項目は起動していません。')
    }
    unlinkSync(file)
  }
  console.log('自動起動設定を解除しました。')
} else if (process.argv[2] === 'install') {
  mkdirSync(folder, { recursive: true })
  if (!existsSync(file)) writeFileSync(file, xml, { flag: 'wx', mode: 0o600 })
  else if (readFileSync(file, 'utf8') !== xml)
    throw Error('同名のログイン設定があります。既存設定を確認してください。')
  console.log('次回Macログイン時からLife Mapを起動します。')
}
