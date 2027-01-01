import { importPairs, resolveImports } from './imports'
import { z } from 'zod'
import { v5 } from 'uuid'
import { DB, ensure, schema, fresh } from '../domain/model'
import { validate } from '../domain/backup'

export const tables = Object.keys(schema.shape).filter((k) => k !== 'schemaVersion') as Table[]
type Table = Exclude<keyof DB, 'schemaVersion'>
type Row = { id: string; createdAt: string; updatedAt: string }
const version = z.strictObject({
  clock: z.record(z.uuid(), z.int().positive()),
  deletedAt: z.iso.datetime().nullable(),
})
const wire = z.strictObject({
  protocol: z.literal(1),
  workspace: z.uuid(),
  data: z.unknown(),
  versions: z.record(z.uuid(), version),
})
export type Versions = Record<string, z.infer<typeof version>>
export type Packet = { protocol: 1; workspace: string; data: DB; versions: Versions }
export type Conflict = {
  id: string
  table: Table
  here?: Row
  there?: Row
  imports?: { excel: string; json: string; safe: boolean; drafts?: string[] }
}
export type Choice = Record<string, 'here' | 'there' | 'combine' | 'separate' | 'drafts'>
export function rows(d: DB) {
  const result = new Map<string, { table: Table; row: Row }>()
  for (const table of tables) {
    const list: Row[] = table === 'settings' ? [d.settings] : (d[table] ?? [])
    for (const row of list) result.set(row.id, { table, row })
  }
  return result
}
export function readPacket(input: unknown): Packet {
  const { data, ...meta } = wire.parse(input)
  const entries = Object.entries(meta.versions)
  ensure(entries.length <= 100000, '同期可能な件数を超えています。')
  const d = validate(data),
    map = rows(d)
  for (const [id, v] of entries) {
    ensure(Object.keys(v.clock).length && map.has(id) === !v.deletedAt, '版情報が一致しません。')
    map.delete(id)
  }
  ensure(!map.size, '版情報のないレコードがあります。')
  return { protocol: 1, workspace: meta.workspace, data: d, versions: meta.versions }
}
export function stableIds(db: DB, previous: DB | undefined, workspace: string) {
  const known = previous ? rows(previous) : new Map()
  const stable = (record: Row, key: string) => {
    if (!known.has(record.id)) record.id = v5(key, workspace)
  }
  for (const x of db.themes) stable(x, 'theme:' + x.year)
  for (const x of db.weekly) stable(x, 'week:' + x.week)
  for (const x of db.monthly) stable(x, 'month:' + x.month)
  for (const x of db.quarterly) stable(x, 'quarter:' + x.year + '-' + x.quarter)
  for (const x of db.annual) stable(x, 'year:' + x.year)
  for (const x of db.targets) stable(x, 'target:' + x.year)
  for (const x of db.confidence) stable(x, 'score:' + x.period)
  const remap = new Map<string, string>()
  for (const x of db.milestones) {
    const id = x.id
    stable(x, x.visionId + ':' + x.year)
    remap.set(id, x.id)
  }
  for (const l of db.goalLinks) l.milestoneId = remap.get(l.milestoneId) ?? l.milestoneId
  for (const b of db.bindings)
    if (b.entity === 'milestones') b.localId = remap.get(b.localId) ?? b.localId
  for (const g of db.goals) if (g.milestoneId) g.milestoneId = remap.get(g.milestoneId) ?? g.milestoneId
  for (const v of db.versions) {
    const id = v.id
    const existing = previous?.versions.find((x) => x.quotaId === v.quotaId && x.from === v.from)
    if (existing) v.id = existing.id
    else stable(v, 'version:' + v.quotaId + v.from)
    remap.set(id, v.id)
  }
  const checks = new Set<string>()
  for (const p of db.plans) {
    const id = p.id
    stable(p, 'plan:' + p.quotaId + p.week)
    remap.set(id, p.id)
    p.versionId = remap.get(p.versionId) ?? p.versionId
    if (p.type === 'check') checks.add(p.id)
  }
  for (const l of db.logs) {
    l.planId = remap.get(l.planId) ?? l.planId
    if (checks.has(l.planId) && !l.cancelledAt) {
      const cancelled = db.logs
        .filter((a) => a.planId === l.planId && a.cancelledAt)
        .map((a) => a.id)
        .sort()
      stable(l, 'check:' + l.planId + ':' + cancelled.join(','))
    }
  }
}
export function track(
  previous: DB | undefined,
  data: DB,
  versions: Versions,
  device: string,
  counter: number,
) {
  const after = rows(data),
    before = previous ? rows(previous) : new Map()
  const result = { ...versions }
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const record = after.get(id)?.row
    if (JSON.stringify(record) === JSON.stringify(before.get(id)?.row)) continue
    result[id] = {
      clock: { ...versions[id]?.clock, [device]: counter },
      deletedAt: record ? null : new Date().toISOString(),
    }
  }
  return result
}
type Clock = Versions[string]['clock']
export function compare(a: Clock, b: Clock) {
  const greater = Object.keys(a).some((k) => a[k] > (b[k] ?? 0))
  const less = Object.keys(b).some((k) => b[k] > (a[k] ?? 0))
  return greater ? (less ? 'concurrent' : 'here') : less ? 'there' : 'same'
}
function join(a: Clock, b: Clock) {
  const c = { ...a }
  for (const [id, v] of Object.entries(b)) c[id] = Math.max(c[id] ?? 0, v)
  return c
}
function canonical(input: unknown, ignoreTimes = false) {
  return JSON.stringify(input, (key, value) => {
    if (ignoreTimes && ['createdAt', 'updatedAt', 'recordedAt'].includes(key)) return undefined
    if (value && typeof value === 'object' && !Array.isArray(value))
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, value[k]]),
      )
    return value
  })
}
export function merge(
  here: Packet,
  there: Packet,
  device: string,
  counter: number,
  choices: Choice = {},
) {
  ensure(here.workspace === there.workspace, '別のワークスペースを自動で統合できません。')
  const left = rows(here.data),
    right = rows(there.data)
  const versions: Versions = {},
    conflicts: Conflict[] = []
  const data = structuredClone(here.data)
  for (const t of tables) if (t !== 'settings') data[t] = []
  // Use the shared snapshot order first to prevent repeated pushes of reordered arrays.
  const ids = new Set([...Object.keys(there.versions), ...Object.keys(here.versions)])
  for (const id of ids) {
    const a = here.versions[id],
      b = there.versions[id]
    const l = left.get(id),
      r = right.get(id)
    ensure(!l || !r || l.table === r.table, '同じIDが別の種類のデータに割り当てられています。')
    const relation = !a ? 'there' : !b ? 'here' : compare(a.clock, b.clock)
    let useLocal = relation === 'here'
    let clock = useLocal ? a.clock : b.clock
    if (relation === 'same')
      ensure(
        canonical(l) === canonical(r) && a.deletedAt === b.deletedAt,
        '同じ版の内容が異なります。同期を中断しました。',
      )
    if (relation === 'concurrent') {
      clock = join(a.clock, b.clock)
      if (canonical(l?.row, true) !== canonical(r?.row, true)) {
        if (!choices[id]) conflicts.push({ id, table: (l ?? r)!.table, here: l?.row, there: r?.row })
        useLocal = choices[id] === 'here'
        clock[device] = Math.max(counter, (clock[device] ?? 0) + 1)
      } else
        useLocal = String(JSON.stringify(l) ?? a.deletedAt) < String(JSON.stringify(r) ?? b.deletedAt)
    }
    const record = useLocal ? l : r
    versions[id] = { clock, deletedAt: (useLocal ? a : b).deletedAt }
    if (!record) continue
    if (record.table === 'settings') data.settings = structuredClone(record.row as DB['settings'])
    else (data[record.table] as Row[]).push(structuredClone(record.row))
  }
  if (conflicts.length) return { conflicts, packet: null }
  const pairs = importPairs(data, here.versions, there.versions)
  let next = versions
  if (pairs.size) {
    const before = structuredClone(data)
    conflicts.push(...resolveImports(data, pairs, choices))
    if (conflicts.length) return { conflicts, packet: null }
    next = track(
      before,
      data,
      versions,
      device,
      Math.max(counter, ...Object.values(versions).map((v) => (v.clock[device] ?? 0) + 1)),
    )
  }
  const packet = readPacket({ protocol: 1, workspace: here.workspace, data, versions: next })
  return { conflicts, packet }
}
export function emptyWorkspace(d: DB) {
  const defaults = fresh()
  return (
    d.categories.length === 8 &&
    d.categories.every(
      (c, i) => !c.archivedAt && c.updatedAt === c.createdAt && c.name === defaults.categories[i].name,
    ) &&
    d.settings.createdAt === d.settings.updatedAt &&
    d.settings.age === null &&
    !d.settings.pending &&
    d.settings.timezone === defaults.settings.timezone &&
    d.settings.baseYear === defaults.settings.baseYear &&
    rows(d).size === 9
  )
}
export async function digest(packet: Packet) {
  const bytes = new TextEncoder().encode(JSON.stringify(packet))
  ensure(bytes.byteLength <= 50 * 1024 * 1024, '同期データは50MBまでです。')
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(sum), (n) => n.toString(16).padStart(2, '0')).join('')
}
