import { appPath } from '../app/edition'
import { DB, ensure, fresh } from '../domain/model'
import { migrate, validate } from '../domain/backup'
import { monday } from '../domain/dates'
import { sync, todayIn } from '../domain/rules'
import { emptyWorkspace, Packet, stableIds, track, Versions } from '../sync/replica'

export interface Replica {
  id: string
  name: string
  key: string
  workspace: string
  counter: number
  versions: Versions
  mode: 'owner' | 'peer' | null
  lastSync: string | null
}
export interface Snapshot {
  data: DB
  revision: number
  replica: Replica
}
export interface Options {
  reset?: boolean
  incoming?: Packet
  adopt?: boolean
  configure?: Partial<Pick<Replica, 'mode' | 'name' | 'lastSync'>>
}
export interface Repository {
  commit: (
    previous?: Snapshot,
    change?: (draft: DB) => void,
    selected?: string,
    options?: Options,
  ) => Promise<Snapshot>
}
function device(old?: Replica): Replica {
  return {
    id: old?.id ?? crypto.randomUUID(),
    name: old?.name ?? (location.protocol === 'https:' ? 'スマートフォン' : 'Mac'),
    workspace: crypto.randomUUID(),
    counter: old?.counter ?? 0,
    versions: {},
    mode: null,
    lastSync: null,
    key: Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join(''),
  }
}
export function packet(s: Snapshot): Packet {
  return { protocol: 1, workspace: s.replica.workspace, data: s.data, versions: s.replica.versions }
}
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('life-map' + appPath, 4)
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (event.oldVersion < 1) db.createObjectStore('data')
      if (event.oldVersion < 2) db.createObjectStore('revision').put(0, 'current')
      if (event.oldVersion < 3) db.createObjectStore('replica')
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(Error('他のタブを閉じて再読み込みしてください。'))
    request.onsuccess = () => resolve(request.result)
  })
}
export const repository: Repository = {
  async commit(previous, change, selected, options = {}) {
    const connection = await open()
    try {
      return await new Promise<Snapshot>((resolve, reject) => {
        const tx = connection.transaction(['data', 'revision', 'replica'], 'readwrite')
        const data = tx.objectStore('data'),
          revision = tx.objectStore('revision'),
          meta = tx.objectStore('replica')
        const read = data.get('current'),
          local = meta.get('current'),
          token = revision.get('current')
        let output: Snapshot
        tx.oncomplete = () => resolve(output)
        tx.onabort = () => reject(tx.error ?? Error('保存できません。空き容量を確認してください。'))
        token.onsuccess = () => {
          try {
            ensure(
              !previous || token.result === previous.revision,
              'データが更新されました。再読み込みしてからやり直してください。',
            )
            const old: DB | undefined = read.result
            const incoming = options.incoming
            const rep: Replica = options.reset ? device(local.result) : (local.result ?? device())
            if (incoming) {
              if (options.adopt) {
                ensure(!rep.mode && old && emptyWorkspace(old), '記録がある端末には上書きできません。')
                rep.workspace = incoming.workspace
              } else ensure(rep.workspace === incoming.workspace, 'ワークスペースが一致しません。')
              rep.versions = incoming.versions
              for (const v of Object.values(rep.versions))
                rep.counter = Math.max(rep.counter, v.clock[rep.id] ?? 0)
            }
            Object.assign(rep, options.configure)
            const base = incoming?.data ?? (local.result && !options.reset ? old : undefined)
            const d: DB = incoming ? structuredClone(incoming.data) : old ? migrate(old) : fresh()
            const now = monday(todayIn(d))
            sync(d, now, selected)
            if (change) {
              change(d)
              sync(d, monday(todayIn(d)), selected)
            }
            if (!options.reset && base) stableIds(d, base, rep.workspace)
            const clean = validate(d)
            if (!base || JSON.stringify(base) !== JSON.stringify(clean)) {
              rep.versions = track(base, clean, rep.versions, rep.id, ++rep.counter)
            }
            const changed =
              !local.result ||
              !!incoming ||
              !!options.configure ||
              !!options.reset ||
              JSON.stringify(old) !== JSON.stringify(clean)
            output = { data: clean, revision: token.result + Number(changed), replica: rep }
            if (changed) {
              data.put(clean, 'current')
              revision.put(output.revision, 'current')
              meta.put(rep, 'current')
            }
          } catch (error) {
            reject(error)
            tx.abort()
          }
        }
      })
    } finally {
      connection.close()
    }
  },
}
