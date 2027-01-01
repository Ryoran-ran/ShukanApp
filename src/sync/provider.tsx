import { pages } from '../app/edition'
import { createContext, useContext, useEffect, useRef, useState, ReactNode, RefObject } from 'react'
import { Info, apiMessage, call, poll, ApiError } from './api'
import { packet, repository, Snapshot, Options } from '../repositories/local'
import { Choice, Conflict, merge, digest, readPacket } from './replica'
import { ensure } from '../domain/model'

type State = {
  s: Snapshot
  status: string
  info?: Info
  conflicts: Conflict[]
  retry: () => void
  resolve: (c: Choice) => void
  update: (opts: Options) => Promise<void>
}
const Context = createContext<State | null>(null)
export const useReplication = () => useContext(Context)!
function editing() {
  return !!document.querySelector('dialog[open],form[data-edited]')
}
export function Replication({
  s,
  week,
  lock,
  replace,
  children,
}: {
  s: Snapshot
  week: string
  lock: RefObject<boolean>
  replace: (s: Snapshot) => void
  children: ReactNode
}) {
  const [status, message] = useState('接続中…'),
    [info, show] = useState<Info>(),
    [conflicts, setConflicts] = useState<Conflict[]>([])
  const [tick, wake] = useState(0)
  const answer = useRef<{ revision: number; head: string; values: Choice } | null>(null)
  const disputed = useRef('')
  const confirmed = useRef('')
  const r = s.replica
  const inactive = () => lock.current || document.visibilityState === 'hidden'
  async function update(opts: Options) {
    ensure(!lock.current, '保存中です。少し待ってください。')
    lock.current = true
    try {
      replace(await repository.commit(s, undefined, week, opts))
    } finally {
      lock.current = false
    }
  }
  useEffect(() => {
    if (pages || !r.mode) {
      show(undefined)
      setConflicts([])
      confirmed.current = ''
      return
    }
    let active = true,
      running = false
    const own = packet(s)
    let known = ''
    const run = async () => {
      if (running || inactive() || !active) return
      running = true
      try {
        known ||= await digest(own)
        const reply = poll.parse(await call(r, 'poll', { known, ack: known }))
        if (!active || inactive()) return
        const { head, peers, request } = reply
        show({ head, peers, request })
        if (head === known) {
          if (disputed.current) {
            setConflicts([])
            disputed.current = ''
          }
          if (peers.length && peers.every((p) => p.confirmed)) {
            message('同期完了')
            if (confirmed.current !== head && !editing()) {
              await update({ configure: { lastSync: new Date().toISOString() } })
              confirmed.current = head
            }
          } else message(peers.length ? '相手端末の確認待ち' : '端末の登録待ち')
          return
        }
        if (head) {
          if (editing()) {
            message('編集中・受信待ち')
            return
          }
          const remote = readPacket(reply.packet)
          ensure((await digest(remote)) === head, '受信データが一致しません。')
          if (!active || inactive() || editing()) return
          const a = answer.current
          const decision = a?.revision === s.revision && a.head === head ? a.values : {}
          const plan = merge(own, remote, r.id, r.counter + 1, decision)
          if (!plan.packet) {
            disputed.current = head
            setConflicts(plan.conflicts)
            message('競合の確認が必要です')
            return
          }
          const next = await digest(plan.packet)
          if (!active || inactive() || editing()) return
          if (next !== known) {
            message('変更を保存中…')
            await update({ incoming: plan.packet })
            answer.current = null
            setConflicts([])
            disputed.current = ''
            return
          }
        }
        if (!active || inactive()) return
        // Publish only a locally committed version. CAS rejects stale writes.
        await call(r, 'push', { base: head, packet: own, digest: known })
        if (active) {
          message('相手端末の確認待ち')
          setConflicts([])
          disputed.current = ''
        }
      } catch (e) {
        if (active)
          message(e instanceof ApiError && e.status === 409 ? '別の更新を確認中…' : apiMessage(e))
      } finally {
        running = false
      }
    }
    run()
    const timer = setInterval(run, 3000)
    window.addEventListener('online', run)
    window.addEventListener('focus', run)
    document.addEventListener('visibilitychange', run)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('online', run)
      window.removeEventListener('focus', run)
      document.removeEventListener('visibilitychange', run)
    }
  }, [s, week, tick, r])
  function retry() {
    wake((t) => t + 1)
  }
  function resolve(values: Choice) {
    answer.current = { revision: s.revision, head: disputed.current, values }
    retry()
  }
  return (
    <Context.Provider
      value={{ s, status: r.mode ? status : 'この端末に保存', info, conflicts, retry, resolve, update }}
    >
      {children}
    </Context.Provider>
  )
}
export function ConflictNotice() {
  const { conflicts } = useReplication()
  return conflicts.length ? (
    <p className="inset conflictBanner">
      <a href="#sync">両端末で編集した項目が{conflicts.length}件あります。内容を確認する</a>
    </p>
  ) : null
}
export function SyncLink() {
  const { status, conflicts, s } = useReplication()
  return (
    <a className="local" href={pages ? '#settings' : '#sync'}>
      <span className={'signal ' + (conflicts.length ? 'attention' : s.replica.mode ? 'linked' : '')} />
      {status}
    </a>
  )
}
