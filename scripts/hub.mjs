import { createHash, randomBytes, randomInt } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { readPacket } from '../.server/replica.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const ticket = () => randomBytes(32).toString('hex')
const token = z.string().regex(/^[0-9a-f]{64}$/)
const identity = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(48) })
const admin = z.object({ workspace: z.uuid(), device: identity })
const max = 50 * 1024 * 1024
function check(ok, status = 403) {
  if (!ok) throw Object.assign(Error('request refused'), { status })
}
async function json(req, limit) {
  let n = 0
  const chunks = []
  for await (const part of req) {
    n += part.length
    check(n <= limit, 413)
    chunks.push(part)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
export function hub(directory, enable, disable) {
  const path = join(directory, 'devices.json')
  let state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
  // Only token digests and trust relationships survive restart. Documents stay in RAM.
  let invite,
    document,
    head = null
  const ack = new Map()
  function persist(next) {
    writeFileSync(path + '.tmp', JSON.stringify(next), { mode: 0o600 })
    renameSync(path + '.tmp', path)
    state = next
  }
  function identify(key) {
    const device = state?.devices.find((d) => d.digest === hash(key))
    check(device)
    return device
  }
  if (state)
    try {
      enable()
    } catch {
      console.error('Life MapのHTTPS設定を確認してください。ローカルのみ起動します。')
    }
  return async function handle(req, res, local) {
    function reply(body, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      check(req.method === 'POST' && req.headers['content-type'] === 'application/json')
      const route = req.url.slice(5)
      const key = token.parse(req.headers.authorization?.replace(/^Bearer /, ''))
      if (route === 'reset-owner') {
        check(local)
        const b = await json(req, 4096)
        check(b.confirmReset === true)
        persist(null)
        head = null
        document = null
        ack.clear()
        invite = null
        disable()
        return reply({})
      }
      if (route === 'open') {
        check(local)
        const { device, workspace } = admin.parse(await json(req, 4096))
        check(!state || state.owner === hash(key))
        const { url, root } = enable()
        if (!state) persist({ workspace, owner: hash(key), devices: [{ ...device, digest: hash(key) }] })
        check(state.workspace === workspace)
        return reply({
          url,
          fingerprint: root.fingerprint256,
          certificate: root.raw.toString('base64'),
          expires: root.validTo,
        })
      }
      if (route === 'join') {
        const b = z
          .object({ device: identity, invite: token, empty: z.boolean(), workspace: z.uuid() })
          .parse(await json(req, 4096))
        check(
          !local &&
            state &&
            invite &&
            invite.expires > Date.now() &&
            invite.ticket === b.invite &&
            !invite.request &&
            document,
          410,
        )
        check(b.empty || state.workspace === b.workspace, 422)
        check(!state.devices.some((d) => d.id === b.device.id || d.digest === hash(key)), 409)
        const code = String(randomInt(100000, 1000000))
        invite.request = { ...b.device, digest: hash(key) }
        invite.code = code
        return reply({ code, workspace: state.workspace, owner: state.devices[0].name })
      }
      if (route === 'admit') {
        check(!local)
        if (invite?.request?.digest === hash(key) && invite.expires > Date.now())
          return reply({ waiting: true })
        identify(key)
        return reply({ workspace: state.workspace })
      }
      const client = identify(key),
        owner = client.digest === state.owner
      check(owner === local)
      const data = await json(req, route === 'push' ? max + 2048 : 4096)
      // A device may have been revoked while the request body was being received.
      check(identify(key) === client && state.workspace === data.workspace)
      if (route === 'leave') {
        if (owner) {
          persist(null)
          head = null
          document = null
          ack.clear()
          invite = null
          disable()
        } else {
          persist({ ...state, devices: state.devices.filter((d) => d !== client) })
          ack.delete(client.id)
        }
        return reply({})
      }
      if (route === 'rename') {
        const name = identity.shape.name.parse(data.name)
        persist({ ...state, devices: state.devices.map((d) => (d === client ? { ...d, name } : d)) })
        return reply({})
      }
      if (route === 'poll') {
        if (invite && invite.expires <= Date.now()) invite = null
        if (head && data.ack === head) ack.set(client.id, head)
        const peers = state.devices
          .filter((d) => d !== client)
          .map((d) => ({ name: d.name, id: d.id, confirmed: !!head && ack.get(d.id) === head }))
        const request =
          owner && invite?.request
            ? { name: invite.request.name, id: invite.request.id, code: invite.code }
            : null
        return reply({
          head,
          peers,
          request,
          packet: head && head !== data.known ? document : undefined,
        })
      }
      if (route === 'push') {
        check(data.base === head, 409)
        const verified = readPacket(data.packet)
        check(verified.workspace === state.workspace)
        const text = JSON.stringify(verified)
        check(Buffer.byteLength(text) <= max, 413)
        const digest = hash(text)
        check(digest === data.digest, 400)
        document = verified
        head = digest
        ack.set(client.id, head)
        return reply({ head })
      }
      check(owner)
      if (route === 'invite') {
        check(!!document, 409)
        invite = { ticket: ticket(), expires: Date.now() + 300000 }
        return reply(invite)
      }
      if (route === 'cancel') {
        invite = null
        return reply({})
      }
      if (route === 'approve') {
        check(
          invite?.request &&
            invite.expires > Date.now() &&
            invite.code === data.code &&
            invite.request.id === data.id,
          410,
        )
        persist({ ...state, devices: [...state.devices, invite.request] })
        invite = null
        return reply({})
      }
      if (route === 'revoke') {
        check(state.devices.some((d) => d.id === data.id && d !== client))
        persist({ ...state, devices: state.devices.filter((d) => d.id !== data.id) })
        ack.delete(data.id)
        return reply({})
      }
      return reply({}, 404)
    } catch (e) {
      reply({}, e.status ?? 400)
    }
  }
}
