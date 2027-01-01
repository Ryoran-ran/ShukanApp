import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { X509Certificate, createHash } from 'node:crypto'
import { certificates } from './tls.mjs'
const folder = mkdtempSync(join(tmpdir(), 'life-map-tests-'))
try {
  const { cert } = certificates(folder, '127.0.0.1')
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(spki).digest('base64')
  const r = spawnSync('playwright', ['test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, LIFE_MAP_TEST_DIR: folder, LIFE_MAP_TEST_PIN: pin },
  })
  process.exitCode = r.status ?? 1
} finally {
  rmSync(folder, { recursive: true, force: true })
}
