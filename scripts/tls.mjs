import { execFileSync } from 'node:child_process'
import { X509Certificate, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'

// A per-installation issuer is used only once. Its private key is never kept.
export function certificates(directory, host) {
  if (!/^[a-z0-9.-]+$/i.test(host)) throw Error('Invalid local hostname')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'tls.json')
  if (!existsSync(file)) {
    const tmp = mkdtempSync(join(directory, 'issue-'))
    try {
      const run = (...args) =>
        execFileSync('openssl', args, { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] })
      const config =
        '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:true,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n[server]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=' +
        (host === '127.0.0.1' ? 'IP:127.0.0.1' : 'DNS:' + host) +
        '\nauthorityKeyIdentifier=keyid\n'
      writeFileSync(join(tmp, 'config'), config)
      run(
        'req',
        '-config',
        'config',
        '-new',
        '-x509',
        '-newkey',
        'rsa:3072',
        '-nodes',
        '-sha256',
        '-days',
        '825',
        '-extensions',
        'ca',
        '-subj',
        '/CN=Life Map Local ' + randomBytes(4).toString('hex'),
        '-keyout',
        'issuer.key',
        '-out',
        'issuer.pem',
      )
      run(
        'req',
        '-config',
        'config',
        '-new',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-sha256',
        '-subj',
        '/CN=Life Map',
        '-keyout',
        'server.key',
        '-out',
        'request',
      )
      run(
        'x509',
        '-req',
        '-in',
        'request',
        '-CA',
        'issuer.pem',
        '-CAkey',
        'issuer.key',
        '-set_serial',
        '0x' + randomBytes(16).toString('hex'),
        '-sha256',
        '-days',
        '800',
        '-extfile',
        'config',
        '-extensions',
        'server',
        '-out',
        'server.pem',
      )
      const text = (f) => readFileSync(join(tmp, f), 'utf8')
      writeFileSync(
        join(tmp, 'bundle'),
        JSON.stringify({
          host,
          key: text('server.key'),
          cert: text('server.pem'),
          issuer: text('issuer.pem'),
        }),
        { mode: 0o600 },
      )
      renameSync(join(tmp, 'bundle'), file)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  const tls = JSON.parse(readFileSync(file, 'utf8'))
  if (tls.host !== host || Date.parse(new X509Certificate(tls.cert).validTo) <= Date.now())
    throw Error('Certificate renewal required')
  return { ...tls, root: new X509Certificate(tls.issuer) }
}
